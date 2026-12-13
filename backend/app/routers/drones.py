"""Catalog endpoints: health, drones, firmware payloads and environments."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import PlainTextResponse, Response

from app import db
from app.catalog_data import get_drone, get_firmware, list_drones
from app.environments_data import ENVIRONMENTS
from app.models import DroneSpec, EnvironmentMeta, FirmwarePayload

router = APIRouter(prefix="/api", tags=["catalog"])

API_VERSION = "1.0.0"


def require_drone(drone_id: str) -> DroneSpec:
    drone = get_drone(drone_id)
    if drone is None:
        raise HTTPException(status_code=404, detail=f"Unknown drone_id '{drone_id}'")
    return drone


def require_env(env_id: str) -> EnvironmentMeta:
    env = ENVIRONMENTS.get(env_id)
    if env is None:
        raise HTTPException(status_code=404, detail=f"Unknown env_id '{env_id}'")
    return env


@router.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "service": "aeroforge-fpv",
        "version": API_VERSION,
        "drones": len(list_drones()),
        "environments": len(ENVIRONMENTS),
        "db": {
            "blackbox_sessions": db.row_count("blackbox_sessions"),
            "controller_profiles": db.row_count("controller_profiles"),
            "lap_records": db.row_count("lap_records"),
        },
    }


@router.get("/drones", response_model=list[DroneSpec])
def drones() -> list[DroneSpec]:
    return list_drones()


@router.get("/drones/{drone_id}", response_model=DroneSpec)
def drone(drone_id: str) -> DroneSpec:
    return require_drone(drone_id)


@router.get("/drones/{drone_id}/firmware", response_model=FirmwarePayload)
def firmware(
    drone_id: str,
    download: bool = Query(False, description="Return the raw file as an attachment"),
) -> Response | FirmwarePayload:
    require_drone(drone_id)
    payload = get_firmware(drone_id)
    if payload is None:
        raise HTTPException(status_code=404, detail=f"No firmware for '{drone_id}'")
    if download:
        return PlainTextResponse(
            payload.content,
            media_type="text/x-c++src" if payload.language == "cpp" else "text/plain",
            headers={"Content-Disposition": f'attachment; filename="{payload.filename}"'},
        )
    return payload


@router.get("/environments", response_model=list[EnvironmentMeta])
def environments() -> list[EnvironmentMeta]:
    return list(ENVIRONMENTS.values())


@router.get("/environments/{env_id}", response_model=EnvironmentMeta)
def environment(env_id: str) -> EnvironmentMeta:
    return require_env(env_id)
