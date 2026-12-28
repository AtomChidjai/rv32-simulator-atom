"""Tests for native ELF32 loading, symbol/line maps, and structured GCC diagnostics."""

import os
import struct
import pytest

from rv32i import Simulator
from rv32i.builder import (
    LINK_MODE_LINKER,
    RISCV_GCC,
    ToolchainError,
    build,
    compile_c_to_elf,
    get_source_line_map,
    parse_gcc_diagnostics,
)
from rv32i.elf_loader import ELFLoadError, load_elf, parse_elf32_bytes

_HAS_GCC = os.path.isfile(RISCV_GCC)


def test_parse_gcc_diagnostics_extracts_structured_errors() -> None:
    stderr = (
        "/tmp/rv32i-xyz/prog.c:4:12: error: expected ';' before '}' token\n"
        "/tmp/rv32i-xyz/prog.c:2:5: warning: unused variable 'x' [-Wunused-variable]\n"
        "/tmp/rv32i-xyz/prog.s:9: error: unrecognized opcode `foo'\n"
    )
    diags = parse_gcc_diagnostics(stderr)
    assert len(diags) == 3
    assert diags[0] == {
        "file": "prog.c",
        "line": 4,
        "column": 12,
        "severity": "error",
        "message": "expected ';' before '}' token",
    }
    assert diags[1]["severity"] == "warning"
    assert diags[2]["file"] == "prog.s"
    assert diags[2]["line"] == 9
    assert diags[2]["column"] == 1


def test_parse_elf32_bytes_rejects_corrupt_magic() -> None:
    with pytest.raises(ELFLoadError, match="magic"):
        parse_elf32_bytes(b"NOPE" + b"\x00" * 64)


def test_sparse_pt_load_segments_load_into_simulator_without_bin_file() -> None:
    """Two far-apart PT_LOAD segments (0x10000 and 0x20000000) load cleanly without OOM."""
    # Construct a minimal synthetic ELF32 with 2 PT_LOAD segments (no objcopy needed!)
    # Code at 0x10000: lui x5, 0x20000; lw x6, 0(x5); ebreak
    code = b"".join(
        struct.pack("<I", w)
        for w in (0x200002B7, 0x0002A303, 0x00100073)
    )
    data_payload = struct.pack("<I", 0xCAFEBABE)

    phoff = 52
    code_off = 52 + 2 * 32
    data_off = code_off + len(code)
    ehdr = struct.pack(
        "<16sHHIIIIIHHHHHH",
        b"\x7fELF\x01\x01\x01" + b"\x00" * 9,
        2,         # ET_EXEC
        243,       # EM_RISCV
        1,
        0x10000,   # e_entry
        phoff,
        0,         # e_shoff
        0,
        52,
        32,
        2,         # e_phnum
        40,
        0,
        0,
    )
    ph0 = struct.pack("<IIIIIIII", 1, code_off, 0x10000, 0x10000, len(code), len(code), 5, 4)
    ph1 = struct.pack(
        "<IIIIIIII", 1, data_off, 0x20000000, 0x20000000, len(data_payload), len(data_payload), 6, 4
    )
    elf_bytes = ehdr + ph0 + ph1 + code + data_payload

    info = parse_elf32_bytes(elf_bytes)
    assert info["entry_point"] == 0x10000
    assert len(info["segments"]) == 2

    sim = Simulator(max_cycles=20)
    sim.load_program("", info)
    sim.run(delay=0)
    assert sim.proc.halted
    assert sim.proc.registers[6] == 0xCAFEBABE


@pytest.mark.skipif(not _HAS_GCC, reason="riscv64 toolchain required")
def test_native_elf_loader_symbols_and_source_lines_without_binutils_subprocesses(
    tmp_path, monkeypatch
) -> None:
    import rv32i.elf_loader as elf_loader

    src = tmp_path / "sym_test.c"
    src.write_text(
        "volatile int answer = 0;\n"
        "int helper(int x) { return x + 5; }\n"
        "void _start(void) {\n"
        "    answer = helper(37);\n"
        "    __builtin_trap();\n"
        "}\n"
    )
    res = build(str(src), link_mode=LINK_MODE_LINKER)

    # Ensure load_elf does NOT invoke any binutils subprocess for real ELF files.
    monkeypatch.setattr(
        elf_loader,
        "run",
        lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("subprocess should not run")),
    )
    info = load_elf(res["elf_file"])
    assert "_start" in info["symbols"]
    assert "helper" in info["symbols"]
    assert "answer" in info["symbols"]
    assert info["addr_to_symbol"][info["symbols"]["_start"]] == "_start"
    assert len(info["segments"]) >= 1

    line_map = get_source_line_map(res["elf_file"])
    assert line_map
    assert any(loc["file"] == "sym_test.c" for loc in line_map.values())


@pytest.mark.skipif(not _HAS_GCC, reason="riscv64 toolchain required")
def test_compile_syntax_error_populates_toolchain_diagnostics(tmp_path) -> None:
    bad_c = tmp_path / "broken.c"
    bad_c.write_text("void _start(void) {\n    int x = ;\n}\n")
    with pytest.raises(ToolchainError) as exc_info:
        compile_c_to_elf(str(bad_c), str(tmp_path / "broken.elf"))
    assert exc_info.value.diagnostics
    first = exc_info.value.diagnostics[0]
    assert first["file"] == "broken.c"
    assert first["line"] == 2
    assert first["severity"] == "error"
