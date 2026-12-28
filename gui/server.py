"""FastAPI REST + WebSocket server for the RV32 simulator workbench."""

import asyncio
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from gui.session import (
    SessionManager,
    SimulatorSession,
    list_catalog_payload,
    load_example_source,
)

STATIC_DIR = Path(__file__).resolve().parent / "static"


class CompileRequest(BaseModel):
    source: str
    source_language: str = "c"
    arch: str | None = None
    link_mode: str | None = None
    linker_script: str | None = None
    example_id: str | None = None


class RunRequest(BaseModel):
    max_steps: int = Field(default=500, ge=1, le=5000)


class ConfigRequest(BaseModel):
    mode: str | None = None
    forwarding: bool | None = None
    branch_predict: str | None = None
    icache_miss_stall: int | None = None
    dcache_miss_stall: int | None = None
    icache: dict[str, Any] | None = None
    dcache: dict[str, Any] | None = None


class BreakpointRequest(BaseModel):
    addr: int
    condition: str | None = None
    action: str = "toggle"  # "add" | "remove" | "toggle"


class WatchpointRequest(BaseModel):
    kind: str  # "register" | "memory"
    target: int
    size: int = 4
    action: str = "add"  # "add" | "remove"


class MemoryViewRequest(BaseModel):
    base_addr: int | None = None
    follow_pc: bool | None = None
    rows: int = Field(default=8, ge=1, le=32)


class CacheViewRequest(BaseModel):
    view: str | None = None
    page: int | None = None
    lookup_addr: int | None = None


class TerminalInputRequest(BaseModel):
    text: str


class SwitchesRequest(BaseModel):
    value: int = Field(ge=0, le=255)


class InterruptRequest(BaseModel):
    kind: str  # "external" | "software"


def create_app(static_dir: Path | None = None) -> FastAPI:
    app = FastAPI(title="RV32 Simulator API", version="0.2.0")
    manager = SessionManager()
    app.state.session_manager = manager

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def require_session(sid: str) -> SimulatorSession:
        sess = manager.get(sid)
        if sess is None:
            raise HTTPException(status_code=404, detail="Session not found")
        return sess

    @app.get("/api/health")
    def health() -> dict:
        return {"status": "ok", "active_sessions": len(manager.sessions)}

    @app.get("/api/examples")
    def get_examples() -> dict:
        return list_catalog_payload()

    @app.get("/api/examples/{example_id}")
    def get_example_source(
        example_id: str,
        language: str = Query(default="c", pattern="^(c|assembly)$"),
    ) -> dict:
        payload = load_example_source(example_id, language=language)
        if payload is None:
            raise HTTPException(status_code=404, detail=f"Unknown example: {example_id}")
        return payload

    @app.post("/api/sessions")
    def create_session() -> dict:
        sess = manager.create()
        return sess.state_payload()

    @app.get("/api/sessions/{sid}/state")
    def get_session_state(sid: str) -> dict:
        return require_session(sid).state_payload()

    @app.delete("/api/sessions/{sid}")
    def delete_session(sid: str) -> dict:
        deleted = manager.delete(sid)
        return {"deleted": deleted}

    @app.post("/api/sessions/{sid}/compile")
    async def compile_session(sid: str, req: CompileRequest) -> dict:
        sess = require_session(sid)
        return await sess.compile(
            req.source,
            source_language=req.source_language,
            arch=req.arch,
            link_mode=req.link_mode,
            linker_script=req.linker_script,
            example_id=req.example_id,
        )

    @app.post("/api/sessions/{sid}/step")
    def step_session(sid: str) -> dict:
        return require_session(sid).step_once()

    @app.post("/api/sessions/{sid}/step-back")
    def step_back_session(sid: str) -> dict:
        return require_session(sid).step_back()

    @app.post("/api/sessions/{sid}/run")
    def run_session(sid: str, req: RunRequest | None = None) -> dict:
        max_steps = req.max_steps if req is not None else 500
        return require_session(sid).run_batch(max_steps=max_steps)

    @app.post("/api/sessions/{sid}/reset")
    def reset_session(sid: str) -> dict:
        return require_session(sid).reset_program()

    @app.post("/api/sessions/{sid}/config")
    def config_session(sid: str, req: ConfigRequest) -> dict:
        return require_session(sid).configure(req.model_dump(exclude_none=True))

    @app.post("/api/sessions/{sid}/breakpoints")
    def update_breakpoints(sid: str, req: BreakpointRequest) -> dict:
        sess = require_session(sid)
        try:
            if req.action == "add":
                sess.sim.add_breakpoint(req.addr, condition=req.condition)
            elif req.action == "remove":
                sess.sim.remove_breakpoint(req.addr)
            else:
                sess.sim.toggle_breakpoint(req.addr)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return sess.state_payload()

    @app.post("/api/sessions/{sid}/watchpoints")
    def update_watchpoints(sid: str, req: WatchpointRequest) -> dict:
        sess = require_session(sid)
        try:
            if req.action == "remove":
                sess.sim.remove_watchpoint(req.kind, req.target)
            else:
                sess.sim.add_watchpoint(req.kind, req.target, size=req.size)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return sess.state_payload()

    @app.post("/api/sessions/{sid}/memory")
    def update_memory_view(sid: str, req: MemoryViewRequest) -> dict:
        sess = require_session(sid)
        if req.follow_pc is not None:
            sess.mem_follow_pc = req.follow_pc
        if req.base_addr is not None:
            if not (0 <= req.base_addr <= 0xFFFFFFFF):
                raise HTTPException(status_code=400, detail="Address outside RV32 range")
            sess.mem_base_addr = req.base_addr & ~0xF
            sess.mem_follow_pc = False
        elif sess.mem_follow_pc:
            sess.mem_base_addr = sess.sim.proc.read_pc() & ~0xF
        return sess.state_payload()

    @app.post("/api/sessions/{sid}/cache")
    def update_cache_view(sid: str, req: CacheViewRequest) -> dict:
        sess = require_session(sid)
        if req.view in ("D", "I"):
            sess.cache_view = req.view
        if req.lookup_addr is not None:
            if not (0 <= req.lookup_addr <= 0xFFFFFFFF):
                raise HTTPException(status_code=400, detail="Address outside RV32 range")
            cache = sess.sim.dcache if sess.cache_view == "D" else sess.sim.icache
            set_idx = cache.set_index_of(req.lookup_addr)
            sess.cache_lookup_set = set_idx
            sess.cache_page = (set_idx * cache.ways) // 8
        elif req.page is not None:
            sess.cache_page = max(0, req.page)
        return sess.state_payload()

    @app.post("/api/sessions/{sid}/terminal/input")
    def push_terminal_input(sid: str, req: TerminalInputRequest) -> dict:
        sess = require_session(sid)
        sess.push_console_input(req.text)
        return sess.state_payload()

    @app.post("/api/sessions/{sid}/peripherals/switches")
    def set_switches(sid: str, req: SwitchesRequest) -> dict:
        sess = require_session(sid)
        sess.sim.set_switches(req.value)
        return sess.state_payload()

    @app.post("/api/sessions/{sid}/interrupts")
    def fire_interrupt(sid: str, req: InterruptRequest) -> dict:
        sess = require_session(sid)
        if req.kind == "external":
            sess.sim.raise_external_interrupt()
            sess.status = "External interrupt queued"
        elif req.kind == "software":
            sess.sim.raise_software_interrupt()
            sess.status = "Software interrupt queued"
        else:
            raise HTTPException(status_code=400, detail=f"Unknown interrupt kind: {req.kind}")
        sess.status_tone = "warn"
        return sess.state_payload()

    @app.get("/api/sessions/{sid}/export/trace")
    def export_session_trace(sid: str) -> dict:
        return require_session(sid).sim.export_trace()

    @app.websocket("/ws/sessions/{sid}")
    async def session_ws(websocket: WebSocket, sid: str) -> None:
        sess = manager.get(sid)
        if sess is None:
            await websocket.close(code=4404)
            return
        await websocket.accept()
        try:
            while True:
                msg = await websocket.receive_json()
                action = msg.get("action")
                if action == "step":
                    await websocket.send_json(sess.step_once())
                elif action == "step_back":
                    await websocket.send_json(sess.step_back())
                elif action == "run_tick":
                    batch = int(msg.get("batch", 1))
                    await websocket.send_json(sess.run_batch(max_steps=batch))
                elif action == "ping":
                    await websocket.send_json({"pong": True})
                await asyncio.sleep(0)
        except WebSocketDisconnect:
            return

    resolved_static = static_dir if static_dir is not None else STATIC_DIR
    if resolved_static.is_dir() and (resolved_static / "index.html").is_file():
        next_assets = resolved_static / "_next"
        if next_assets.is_dir():
            app.mount("/_next", StaticFiles(directory=str(next_assets)), name="next-assets")

        @app.get("/")
        def serve_index() -> FileResponse:
            return FileResponse(str(resolved_static / "index.html"))

        @app.get("/{asset_path:path}")
        def serve_static_asset(asset_path: str) -> FileResponse:
            if asset_path == "api" or asset_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not found")
            candidate = (resolved_static / asset_path).resolve()
            root = resolved_static.resolve()
            if root in candidate.parents and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(resolved_static / "index.html"))

    return app


app = create_app()
