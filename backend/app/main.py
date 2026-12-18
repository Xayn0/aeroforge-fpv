"""AeroForge FPV FastAPI application: REST catalog/analysis/gameplay API + live /ws/sim."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app import db
from app.routers import analysis, drones, gameplay, presets, sim_ws

STATIC_DIR = Path(
    os.environ.get("AEROFORGE_STATIC_DIR", str(Path(__file__).resolve().parents[2] / "frontend" / "dist"))
)


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.init_db()
    yield
    db.close_db()


app = FastAPI(
    title="AeroForge FPV API",
    version=drones.API_VERSION,
    description="Drone engineering catalog, 6-DOF FPV physics, control lab and blackbox analysis.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

for module in (drones, analysis, presets, gameplay, sim_ws):
    app.include_router(module.router)


def _spa_index() -> Path | None:
    index_path = STATIC_DIR / "index.html"
    return index_path if index_path.is_file() else None


if (STATIC_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")


@app.get("/", include_in_schema=False)
def root():
    index_path = _spa_index()
    if index_path is not None:
        return FileResponse(index_path)
    return {"service": "aeroforge-fpv", "docs": "/docs", "health": "/api/health", "websocket": "/ws/sim"}


@app.get("/{full_path:path}", include_in_schema=False)
def spa_fallback(full_path: str):
    if full_path.startswith(("api/", "ws/")) or full_path in ("api", "ws"):
        raise HTTPException(status_code=404, detail="Not found")
    index_path = _spa_index()
    if index_path is None:
        raise HTTPException(status_code=404, detail="Not found")
    static_root = STATIC_DIR.resolve()
    candidate = (STATIC_DIR / full_path).resolve()
    if candidate.is_relative_to(static_root) and candidate.is_file():
        return FileResponse(candidate)
    return FileResponse(index_path)
