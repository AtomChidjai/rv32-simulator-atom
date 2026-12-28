"""FastAPI backend contract, async compile, session, and encapsulation tests."""

import os
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from gui.server import create_app
from rv32i.builder import RISCV_GCC

_HAS_GCC = os.path.isfile(RISCV_GCC)


def test_health_and_example_catalog() -> None:
    client = TestClient(create_app())
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    cat = client.get("/api/examples").json()
    assert cat["default_example_id"] == "instruction-tour"
    assert "2bit" in cat["branch_predictors"]
    assert any(ex["id"] == "led-matrix" for ex in cat["examples"])

    ex = client.get("/api/examples/hello-terminal?language=assembly").json()
    assert ex["language"] == "assembly"
    assert "_start" in ex["source"]


@pytest.mark.skipif(not _HAS_GCC, reason="riscv64 toolchain required")
def test_compile_step_step_back_run_pipeline_and_peripherals() -> None:
    client = TestClient(create_app())
    sid = client.post("/api/sessions").json()["session_id"]

    # 1. Compile error populates structured diagnostics
    bad = client.post(
        f"/api/sessions/{sid}/compile",
        json={"source": "void _start(void) { int a = ; }", "source_language": "c"},
    ).json()
    assert bad["program_ready"] is False
    assert bad["diagnostics"]
    assert bad["diagnostics"][0]["severity"] == "error"

    # 2. Load and run hello-terminal C example
    hello = client.get("/api/examples/hello-terminal?language=c").json()
    compiled = client.post(
        f"/api/sessions/{sid}/compile",
        json={"source": hello["source"], "source_language": "c", "example_id": "hello-terminal"},
    ).json()
    assert compiled["program_ready"] is True
    assert compiled["disassembly"]["rows"]

    stepped = client.post(f"/api/sessions/{sid}/step").json()
    assert stepped["cycle"] == 1
    assert stepped["can_step_back"] is True
    assert stepped["decode"]["state"] == "instruction"
    assert stepped["decode"]["fields"]

    rewound = client.post(f"/api/sessions/{sid}/step-back").json()
    assert rewound["cycle"] == 0

    ran = client.post(f"/api/sessions/{sid}/run", json={"max_steps": 1000}).json()
    assert ran["halted"] is True
    assert "Hello from RISC-V!" in ran["terminal"]["output"]

    # 3. Switch to pipeline mode + 2bit predictor + run LED matrix example
    led = client.get("/api/examples/led-matrix?language=assembly").json()
    client.post(
        f"/api/sessions/{sid}/config",
        json={
            "mode": "pipe",
            "branch_predict": "2bit",
            "forwarding": True,
            "dcache": {"write_policy": "write_back"},
        },
    )
    client.post(
        f"/api/sessions/{sid}/compile",
        json={"source": led["source"], "source_language": "assembly", "example_id": "led-matrix"},
    )
    client.post(f"/api/sessions/{sid}/peripherals/switches", json={"value": 0x3C})
    res = client.post(f"/api/sessions/{sid}/run", json={"max_steps": 500}).json()
    assert res["halted"] is True
    assert res["pipeline"]["predictor_mode"] == "2bit"
    assert res["peripherals"]["led_bar"] == 0xA5
    assert res["peripherals"]["matrix_rgb565"][0] != 0
    assert res["cache"]["dcache_geom"]["write_policy"] == "write_back"

    # 4. Breakpoints, watchpoints, trace export, and WebSocket step
    client.post(f"/api/sessions/{sid}/reset")
    first_pc = next(r["addr"] for r in res["disassembly"]["rows"] if r["kind"] == "inst")
    bp_state = client.post(
        f"/api/sessions/{sid}/breakpoints",
        json={"addr": first_pc, "action": "add"},
    ).json()
    assert any(b["addr"] == first_pc for b in bp_state["breakpoints"])

    wp_state = client.post(
        f"/api/sessions/{sid}/watchpoints",
        json={"kind": "register", "target": 5, "action": "add"},
    ).json()
    assert len(wp_state["watchpoints"]) == 1

    trace = client.get(f"/api/sessions/{sid}/export/trace").json()
    assert "profile" in trace and "pipe_trace" in trace

    with client.websocket_connect(f"/ws/sessions/{sid}") as ws:
        ws.send_json({"action": "ping"})
        assert ws.receive_json() == {"pong": True}

    assert client.delete(f"/api/sessions/{sid}").json()["deleted"] is True


def test_fastapi_backend_does_not_access_private_simulator_state() -> None:
    gui_dir = Path(__file__).parents[1] / "gui"
    source = "\n".join(
        (gui_dir / name).read_text(encoding="utf-8")
        for name in ("session.py", "server.py")
    )
    assert "self.sim._" not in source
    assert "sim._" not in source
    assert ".csr._csr" not in source
    assert ".mem._waiting_for_input" not in source
