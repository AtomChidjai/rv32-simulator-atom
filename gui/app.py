"""Uvicorn launcher for the FastAPI + Next.js static-export web UI."""

import os
import sys

# Support direct script execution as well as ``python -m gui.app``.
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

import uvicorn


def resolve_host_and_port() -> tuple[str, int]:
    """Resolve bind address: RV32I_GUI_HOST, then RV32I_GUI_PORT > PORT > 8080."""
    host = os.environ.get("RV32I_GUI_HOST", "127.0.0.1")
    port = int(os.environ.get("RV32I_GUI_PORT") or os.environ.get("PORT") or 8080)
    return host, port


def main() -> None:
    from gui.server import app

    host, port = resolve_host_and_port()
    uvicorn.run(app, host=host, port=port, log_level=os.environ.get("RV32I_GUI_LOG_LEVEL", "info"))


if __name__ == "__main__":
    main()
