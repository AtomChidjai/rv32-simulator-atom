"""Regression tests for the FastAPI + Next.js GUI backend and design tokens."""

import asyncio
from pathlib import Path

from fastapi.testclient import TestClient

from gui import app as gui_app
from gui.server import create_app
from gui.session import SimulatorSession, parse_disassembly_structured

PROJECT_ROOT = Path(__file__).parents[1]


def test_gui_main_uses_platform_port(monkeypatch) -> None:
    options: dict = {}
    monkeypatch.delenv("RV32I_GUI_PORT", raising=False)
    monkeypatch.delenv("RV32I_GUI_HOST", raising=False)
    monkeypatch.setenv("PORT", "10000")
    monkeypatch.setattr(gui_app.uvicorn, "run", lambda app, **kwargs: options.update(kwargs))

    gui_app.main()

    assert options["port"] == 10000
    assert options["host"] == "127.0.0.1"


def test_gui_main_prefers_project_port(monkeypatch) -> None:
    options: dict = {}
    monkeypatch.setenv("RV32I_GUI_PORT", "9090")
    monkeypatch.setenv("PORT", "10000")
    monkeypatch.setattr(gui_app.uvicorn, "run", lambda app, **kwargs: options.update(kwargs))

    gui_app.main()

    assert options["port"] == 9090


def test_disassembly_parser_drops_section_heading_and_preserves_pc_mapping() -> None:
    text = """\
demo.elf: file format elf32-littleriscv

Disassembly of section .text:

00010000 <_start>:
   10000:\tlui\tt0,0x1
   10004:\tret
"""

    rows, pc_to_row = parse_disassembly_structured(text)

    assert [row["kind"] for row in rows] == ["symbol", "inst", "inst"]
    assert rows[0]["label"] == "_start"
    assert rows[1]["mnemonic"] == "lui"
    assert rows[1]["operands"] == "t0,0x1"
    assert rows[2]["mnemonic"] == "ret"
    assert pc_to_row == {0x10000: 1, 0x10004: 2}
    assert not any("Disassembly of section" in str(row["label"]) for row in rows)


def test_memory_snapshot_does_not_read_mmio() -> None:
    session = SimulatorSession("mmio")
    reads = 0

    def on_read(addr: int, width: int) -> int:
        nonlocal reads
        reads += 1
        return ord("X")

    session.sim.mem.register_device("probe", 0x1000, 16, on_read, lambda *_: None)

    payload = session.build_memory_state(base_addr=0x1000, rows=1)

    assert reads == 0
    assert payload["base_addr"] == 0x1000
    assert len(payload["rows"][0]["bytes"]) == 16


def test_memory_snapshot_escapes_nothing_unsafe_in_ascii() -> None:
    session = SimulatorSession("ascii")
    session.sim.mem.load_bytes(0, b"<b>&")

    payload = session.build_memory_state(base_addr=0, rows=1)

    assert payload["rows"][0]["ascii"].startswith("<b>&")


def test_memory_view_rejects_addresses_outside_rv32() -> None:
    client = TestClient(create_app())
    sid = client.post("/api/sessions").json()["session_id"]

    for bad in (-1, 0x100000000):
        resp = client.post(f"/api/sessions/{sid}/memory", json={"base_addr": bad})
        assert resp.status_code == 400


def test_compile_failure_blocks_execution_of_previous_program(monkeypatch) -> None:
    session = SimulatorSession("compile-fail")
    session.program_ready = True

    def fail(*args, **kwargs):
        raise RuntimeError("bad source")

    monkeypatch.setattr("gui.session.compile_source_blocking", fail)

    asyncio.run(session.compile("this is not valid C"))
    cycles = session.sim.proc.cycles
    session.step_once()

    assert not session.program_ready
    assert session.status == "Compile a program before stepping"
    assert session.sim.proc.cycles == cycles


def test_static_root_serves_next_export() -> None:
    client = TestClient(create_app())

    root = client.get("/")
    assert root.status_code == 200
    assert "text/html" in root.headers["content-type"]

    assert client.get("/api/nonexistent").status_code == 404


def test_gui_does_not_access_private_simulator_state() -> None:
    gui_dir = PROJECT_ROOT / "gui"
    source = "\n".join(
        (gui_dir / name).read_text(encoding="utf-8")
        for name in ("app.py", "server.py", "session.py", "pipeline_control.py")
    )

    assert "sim._" not in source
    assert ".csr._csr" not in source
    assert ".mem._waiting_for_input" not in source


def test_frontend_tokens_follow_unslop_design_system() -> None:
    frontend = PROJECT_ROOT / "frontend" / "src"
    tokens = (frontend / "styles" / "tokens.css").read_text(encoding="utf-8")
    globals_css = (frontend / "styles" / "globals.css").read_text(encoding="utf-8")
    layout = (frontend / "app" / "layout.tsx").read_text(encoding="utf-8")
    page = (frontend / "app" / "page.tsx").read_text(encoding="utf-8")
    combined = "\n".join((tokens, globals_css, layout, page))

    # arXiv-style high-contrast RISC-V Navy + Gold on stark academic white (no AI indigo/purple).
    assert "#1e2d5a" in tokens
    assert "#e6a817" in tokens
    for legacy_hex in ("#5145E5", "#818CF8"):
        assert legacy_hex.lower() not in combined.lower()
    assert "IBM Plex Sans" in combined
    assert "JetBrains Mono" in combined
    assert "tabular-nums" in combined

    # Quiet copy: no exclamation labels or ASCII splash.
    assert "[!] External" not in combined
    assert "[!] Software" not in combined
    assert "██████╗" not in combined
