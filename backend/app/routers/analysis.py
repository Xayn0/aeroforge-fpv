"""Control-lab analysis endpoints and blackbox session storage."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException

from app import db
from app.analysis.blackbox import analyze_blackbox
from app.analysis.control_lab import compute_bode, compute_envelope, compute_step_response, compute_what_if
from app.models import (
    BlackboxAnalyzeRequest,
    BlackboxFFTResult,
    BlackboxSessionCreate,
    BlackboxSessionDetail,
    BlackboxSessionSummary,
    BodePlotResult,
    BodeRequest,
    EnvelopeRequest,
    EnvelopeResult,
    StepResponseRequest,
    StepResponseResult,
    WhatIfRequest,
    WhatIfResult,
)
from app.routers.drones import require_drone, require_env

router = APIRouter(prefix="/api", tags=["analysis"])


def _run(fn, *args):
    try:
        return fn(*args)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/analysis/step-response", response_model=StepResponseResult)
def step_response(req: StepResponseRequest) -> StepResponseResult:
    return _run(compute_step_response, require_drone(req.drone_id), req)


@router.post("/analysis/bode", response_model=BodePlotResult)
def bode(req: BodeRequest) -> BodePlotResult:
    return _run(compute_bode, require_drone(req.drone_id), req)


@router.post("/analysis/envelope", response_model=EnvelopeResult)
def envelope(req: EnvelopeRequest) -> EnvelopeResult:
    return _run(compute_envelope, require_drone(req.drone_id), req.payload_g)


@router.post("/analysis/what-if", response_model=WhatIfResult)
def what_if(req: WhatIfRequest) -> WhatIfResult:
    return _run(compute_what_if, require_drone(req.drone_id), req)


@router.post("/blackbox/analyze", response_model=BlackboxFFTResult)
def blackbox_analyze(req: BlackboxAnalyzeRequest) -> BlackboxFFTResult:
    if not req.samples:
        raise HTTPException(status_code=422, detail="samples must not be empty")
    return _run(analyze_blackbox, req.samples, req.sample_rate_hz)


@router.get("/blackbox/sessions", response_model=list[BlackboxSessionSummary])
def blackbox_sessions(drone_id: Optional[str] = None) -> list[BlackboxSessionSummary]:
    return db.list_blackbox_sessions(drone_id)


@router.get("/blackbox/sessions/{session_id}", response_model=BlackboxSessionDetail)
def blackbox_session(session_id: str) -> BlackboxSessionDetail:
    detail = db.get_blackbox_session(session_id)
    if detail is None:
        raise HTTPException(status_code=404, detail=f"Unknown blackbox session '{session_id}'")
    return detail


@router.post("/blackbox/sessions", response_model=BlackboxSessionDetail, status_code=201)
def create_blackbox_session(req: BlackboxSessionCreate) -> BlackboxSessionDetail:
    require_drone(req.drone_id)
    require_env(req.env_id)
    if not req.samples:
        raise HTTPException(status_code=422, detail="samples must not be empty")
    return db.create_blackbox_session(req)


@router.delete("/blackbox/sessions/{session_id}")
def delete_blackbox_session(session_id: str) -> dict:
    if not db.delete_blackbox_session(session_id):
        raise HTTPException(status_code=404, detail=f"Unknown blackbox session '{session_id}'")
    return {"deleted": True, "id": session_id}
