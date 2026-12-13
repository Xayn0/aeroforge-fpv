"""Drone catalog: JSON data files plus the code that derives physics, PCB views and firmware."""

from __future__ import annotations

from app.catalog.loader import Catalog, CatalogError, catalog, load_catalog
from app.catalog.schema import CANVAS_H, CANVAS_W
from app.models import DroneSpec, FirmwarePayload


def list_drones() -> list[DroneSpec]:
    return list(catalog().drones.values())


def get_drone(drone_id: str) -> DroneSpec | None:
    return catalog().drones.get(drone_id)


def get_firmware(drone_id: str) -> FirmwarePayload | None:
    return catalog().firmware.get(drone_id)


__all__ = [
    "CANVAS_H",
    "CANVAS_W",
    "Catalog",
    "CatalogError",
    "catalog",
    "get_drone",
    "get_firmware",
    "list_drones",
    "load_catalog",
]
