"""Lap leaderboards, challenge completions and controller profiles."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app import db
from app.models import (
    ChallengeCompletion,
    ChallengeCompletionCreate,
    ControllerProfile,
    ControllerProfileCreate,
    LapRecord,
    LapRecordCreate,
)
from app.routers.drones import require_drone, require_env

router = APIRouter(prefix="/api", tags=["gameplay"])


@router.get("/laps", response_model=list[LapRecord])
def laps(
    env_id: Optional[str] = None,
    drone_id: Optional[str] = None,
    limit: int = Query(50, ge=1, le=500),
) -> list[LapRecord]:
    return db.list_laps(env_id, drone_id, limit)


@router.post("/laps", response_model=LapRecord, status_code=201)
def create_lap(req: LapRecordCreate) -> LapRecord:
    require_env(req.env_id)
    require_drone(req.drone_id)
    return db.create_lap(req)


@router.get("/challenges", response_model=list[ChallengeCompletion])
def challenges(drone_id: Optional[str] = None) -> list[ChallengeCompletion]:
    return db.list_challenges(drone_id)


@router.post("/challenges/complete", response_model=ChallengeCompletion, status_code=201)
def complete_challenge(req: ChallengeCompletionCreate) -> ChallengeCompletion:
    require_drone(req.drone_id)
    if not req.challenge_id.strip():
        raise HTTPException(status_code=422, detail="challenge_id must not be empty")
    return db.create_challenge(req)


@router.get("/controller-profiles", response_model=list[ControllerProfile])
def controller_profiles() -> list[ControllerProfile]:
    return db.list_controller_profiles()


@router.post("/controller-profiles", response_model=ControllerProfile, status_code=201)
def save_controller_profile(req: ControllerProfileCreate) -> ControllerProfile:
    """Create a profile; posting an existing name updates that profile in place."""
    if not req.name.strip():
        raise HTTPException(status_code=422, detail="name must not be empty")
    return db.upsert_controller_profile(req)


@router.delete("/controller-profiles/{profile_id}")
def delete_controller_profile(profile_id: str) -> dict:
    if not db.delete_controller_profile(profile_id):
        raise HTTPException(status_code=404, detail=f"Unknown controller profile '{profile_id}'")
    return {"deleted": True, "id": profile_id}
