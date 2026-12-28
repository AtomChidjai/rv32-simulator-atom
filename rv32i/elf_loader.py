"""Read RISC-V ELF32 layout, PT_LOAD segments, and symbols natively in Python."""

import os
import shlex
import shutil
import struct
import subprocess

TOOL_TIMEOUT_SECONDS = 30

_ELF_MAGIC = b"\x7fELF"
_ELFCLASS32 = 1
_ELFDATA2LSB = 1
_PT_LOAD = 1
_SHT_SYMTAB = 2
_SHT_NOBITS = 8
_SHF_WRITE = 0x1
_SHF_ALLOC = 0x2
_SHF_EXECINSTR = 0x4
_STT_FUNC = 2
_STT_FILE = 4


class ELFLoadError(RuntimeError):
    """A failed ELF metadata command or malformed ELF binary/metadata."""


def resolve_tool(name: str) -> str:
    prefix = "riscv64-unknown-elf-"
    executable = prefix + name
    local = os.path.expanduser(f"~/opt/riscv/bin/{executable}")
    return local if os.path.isfile(local) else (shutil.which(executable) or executable)


def run(cmd: list[str]) -> str:
    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=TOOL_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired as exc:
        raise ELFLoadError(
            f"{cmd[0]} timed out after {TOOL_TIMEOUT_SECONDS} seconds"
        ) from exc
    except FileNotFoundError as exc:
        raise ELFLoadError(
            f"RISC-V ELF tool not found: {cmd[0]}. "
            "Install the riscv64-unknown-elf binutils or place them on PATH."
        ) from exc
    except OSError as exc:
        raise ELFLoadError(f"could not start {cmd[0]}: {exc}") from exc
    if result.returncode != 0:
        detail = result.stderr.strip() or result.stdout.strip() or "no diagnostic output"
        command = " ".join(shlex.quote(c) for c in cmd)
        raise ELFLoadError(f"{command} failed:\n{detail}")
    return result.stdout


def parse_hex(value: str, context: str) -> int:
    try:
        return int(value, 16)
    except ValueError as exc:
        raise ELFLoadError(f"invalid {context}: {value!r}") from exc


def read_cstr(table: bytes, offset: int) -> str:
    if offset < 0 or offset >= len(table):
        return ""
    end = table.find(b"\x00", offset)
    if end == -1:
        end = len(table)
    return table[offset:end].decode("utf-8", errors="replace")


def parse_elf32_bytes(data: bytes) -> dict:
    """Parse an ELF32 little-endian binary directly in Python."""
    if len(data) < 52:
        raise ELFLoadError("ELF file is truncated (< 52 bytes)")
    if data[:4] != _ELF_MAGIC:
        raise ELFLoadError("invalid ELF magic header")
    if data[4] != _ELFCLASS32 or data[5] != _ELFDATA2LSB:
        raise ELFLoadError("only little-endian 32-bit ELF (ELF32) is supported")

    (
        _ident,
        _e_type,
        _e_machine,
        _e_version,
        e_entry,
        e_phoff,
        e_shoff,
        _e_flags,
        _e_ehsize,
        e_phentsize,
        e_phnum,
        e_shentsize,
        e_shnum,
        e_shstrndx,
    ) = struct.unpack_from("<16sHHIIIIIHHHHHH", data, 0)

    # Parse PT_LOAD program headers
    segments: list[dict] = []
    if e_phoff and e_phnum:
        if e_phentsize < 32 or e_phoff + e_phnum * e_phentsize > len(data):
            raise ELFLoadError("ELF program header table is out of bounds")
        for idx in range(e_phnum):
            off = e_phoff + idx * e_phentsize
            p_type, p_offset, p_vaddr, p_paddr, p_filesz, p_memsz, p_flags, _p_align = (
                struct.unpack_from("<IIIIIIII", data, off)
            )
            if p_type != _PT_LOAD:
                continue
            if p_offset + p_filesz > len(data):
                raise ELFLoadError(f"PT_LOAD segment {idx} exceeds ELF file size")
            segments.append(
                {
                    "vaddr": p_vaddr,
                    "paddr": p_paddr,
                    "filesz": p_filesz,
                    "memsz": p_memsz,
                    "flags": p_flags,
                    "data": data[p_offset : p_offset + p_filesz],
                }
            )

    # Parse section headers
    raw_sections: list[tuple] = []
    if e_shoff and e_shnum:
        if e_shentsize < 40 or e_shoff + e_shnum * e_shentsize > len(data):
            raise ELFLoadError("ELF section header table is out of bounds")
        for idx in range(e_shnum):
            off = e_shoff + idx * e_shentsize
            raw_sections.append(struct.unpack_from("<IIIIIIIIII", data, off))

    shstrtab = b""
    if 0 <= e_shstrndx < len(raw_sections):
        _, _, _, _, sh_off, sh_size, _, _, _, _ = raw_sections[e_shstrndx]
        shstrtab = data[sh_off : sh_off + sh_size]

    def section_load_addr(vaddr: int) -> int:
        for seg in segments:
            if seg["vaddr"] <= vaddr < seg["vaddr"] + max(seg["memsz"], seg["filesz"], 1):
                return seg["paddr"] + (vaddr - seg["vaddr"])
        return vaddr

    sections: list[dict] = []
    text_addr: int | None = None
    load_addrs: list[int] = []

    for sh in raw_sections:
        sh_name, sh_type, sh_flags, sh_addr, sh_off, sh_size, sh_link, _info, _align, _entsize = sh
        name = read_cstr(shstrtab, sh_name)
        if not (sh_flags & _SHF_ALLOC):
            continue
        flags = ["ALLOC"]
        if sh_type != _SHT_NOBITS and sh_size > 0:
            flags.extend(["CONTENTS", "LOAD"])
        if not (sh_flags & _SHF_WRITE):
            flags.append("READONLY")
        if sh_flags & _SHF_EXECINSTR:
            flags.append("CODE")
        lma = section_load_addr(sh_addr)
        sections.append(
            {
                "name": name,
                "addr": sh_addr,
                "load_addr": lma,
                "size": sh_size,
                "flags": flags,
            }
        )
        if "CONTENTS" in flags and "LOAD" in flags:
            load_addrs.append(lma)
        if name == ".text":
            text_addr = sh_addr

    if text_addr is None:
        if segments:
            text_addr = e_entry
        else:
            raise ELFLoadError("no .text section found in ELF")
    if not load_addrs:
        load_addrs = [seg["paddr"] for seg in segments if seg["filesz"] > 0]
    if not load_addrs:
        raise ELFLoadError("no loadable contents found in ELF")

    # Parse symbol tables (.symtab)
    symbols: dict[str, int] = {}
    addr_to_symbol: dict[int, str] = {}
    addr_priority: dict[int, int] = {}
    global_pointer: int | None = None
    stack_top = 0x7FFFFFF0

    for sh in raw_sections:
        _, sh_type, _, _, sh_off, sh_size, sh_link, _, _, sh_entsize = sh
        if sh_type != _SHT_SYMTAB or sh_entsize < 16 or sh_link >= len(raw_sections):
            continue
        _, _, _, _, str_off, str_size, _, _, _, _ = raw_sections[sh_link]
        strtab = data[str_off : str_off + str_size]
        count = sh_size // sh_entsize
        for idx in range(count):
            ent_off = sh_off + idx * sh_entsize
            if ent_off + 16 > len(data):
                break
            st_name, st_value, _st_size, st_info, _st_other, _st_shndx = struct.unpack_from(
                "<IIIBBH", data, ent_off
            )
            sym_type = st_info & 0xF
            if sym_type == _STT_FILE:
                continue
            sym_name = read_cstr(strtab, st_name)
            if not sym_name:
                continue
            symbols[sym_name] = st_value
            if sym_name == "__global_pointer$":
                global_pointer = st_value
            elif sym_name == "__stack_top":
                stack_top = st_value
            # Skip RISC-V mapping symbols ($x, $d) for display lookup
            if sym_name.startswith("$"):
                continue
            prio = 2 if sym_type == _STT_FUNC else 1
            if prio > addr_priority.get(st_value, 0):
                addr_to_symbol[st_value] = sym_name
                addr_priority[st_value] = prio

    return {
        "entry_point": e_entry,
        "text_addr": text_addr,
        "load_addr": min(load_addrs),
        "sections": sections,
        "segments": segments,
        "symbols": symbols,
        "addr_to_symbol": addr_to_symbol,
        "global_pointer": global_pointer,
        "stack_top": stack_top,
    }


def load_elf_via_binutils(elf_path: str) -> dict:
    """Legacy binutils text-scraping fallback (retained for mocked tests)."""
    readelf = resolve_tool("readelf")
    objdump = resolve_tool("objdump")
    nm = resolve_tool("nm")

    header = run([readelf, "-h", elf_path])
    entry = None
    for line in header.splitlines():
        if "Entry point address:" in line:
            entry = parse_hex(line.split(":")[-1].strip(), "ELF entry point")
            break
    if entry is None:
        raise ELFLoadError("ELF header has no entry point")

    sections = []
    text_addr = None
    load_addrs = []
    sec_out = run([objdump, "-h", elf_path])
    lines = [line for line in sec_out.splitlines() if line.strip()]

    i = 0
    while i < len(lines):
        if lines[i].startswith("Sections:"):
            i += 2
            continue
        parts = lines[i].split()
        if i + 1 >= len(lines) or not parts[0].isdigit():
            i += 1
            continue
        if len(parts) < 5:
            raise ELFLoadError(f"malformed ELF section row: {lines[i]!r}")
        name = parts[1]
        addr = parse_hex(parts[3], f"address for section {name}")
        section_load_addr = parse_hex(parts[4], f"load address for section {name}")
        flags = lines[i + 1].strip().replace(",", " ").split()
        if "ALLOC" not in flags:
            i += 2
            continue
        sections.append(
            {"name": name, "addr": addr, "load_addr": section_load_addr, "flags": flags}
        )
        if "CONTENTS" in flags and "LOAD" in flags:
            load_addrs.append(section_load_addr)
        if name == ".text":
            text_addr = addr
        i += 2

    if text_addr is None:
        raise ELFLoadError("no .text section found in ELF")
    if not load_addrs:
        raise ELFLoadError("no loadable contents found in ELF")

    global_pointer = None
    stack_top = 0x7FFFFFF0
    symbols: dict[str, int] = {}
    addr_to_symbol: dict[int, str] = {}
    sym_out = run([nm, elf_path])
    for line in sym_out.splitlines():
        parts = line.split()
        if len(parts) < 3:
            continue
        symbol = parts[-1]
        val = parse_hex(parts[0], f"{symbol} value")
        symbols[symbol] = val
        if not symbol.startswith("$") and val not in addr_to_symbol:
            addr_to_symbol[val] = symbol
        if symbol == "__global_pointer$":
            global_pointer = val
        elif symbol == "__stack_top":
            stack_top = val

    return {
        "entry_point": entry,
        "text_addr": text_addr,
        "load_addr": min(load_addrs),
        "sections": sections,
        "segments": [],
        "symbols": symbols,
        "addr_to_symbol": addr_to_symbol,
        "global_pointer": global_pointer,
        "stack_top": stack_top,
    }


def load_elf(elf_path: str) -> dict:
    """Read entry point, PT_LOAD segments, sections, and symbols from an ELF file."""
    if os.path.isfile(elf_path):
        with open(elf_path, "rb") as f:
            return parse_elf32_bytes(f.read())
    return load_elf_via_binutils(elf_path)


def print_section_map(info: dict, file=None) -> None:
    items = info.get("sections", [])
    if not items:
        return
    header = f"  {'Name':<14} {'Address':<12}"
    print("=== Section Map ===", file=file)
    print(header, file=file)
    print(f"  {'-' * 14} {'-' * 12}", file=file)
    for sec in items:
        print(f"  {sec['name']:<14} 0x{sec['addr']:08x}", file=file)
