"""Custom PID / rates presets saved per drone."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException

from app import db
from app.models import CustomPreset, CustomPresetCreate
from app.routers.drones import require_drone

router = APIRouter(prefix="/api", tags=["presets"])


@router.get("/presets", response_model=list[CustomPreset])
def presets(drone_id: Optional[str] = None) -> list[CustomPreset]:
    return db.list_presets(drone_id)


@router.post("/presets", response_model=CustomPreset, status_code=201)
def create_preset(req: CustomPresetCreate) -> CustomPreset:
    require_drone(req.drone_id)
    if not req.name.strip():
        raise HTTPException(status_code=422, detail="name must not be empty")
    return db.create_preset(req)


@router.delete("/presets/{preset_id}")
def delete_preset(preset_id: str) -> dict:
    if not db.delete_preset(preset_id):
        raise HTTPException(status_code=404, detail=f"Unknown preset '{preset_id}'")
    return {"deleted": True, "id": preset_id}
