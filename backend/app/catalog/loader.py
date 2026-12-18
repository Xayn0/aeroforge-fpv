"""Load and validate the drone catalog from ``app/catalog/data``."""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from app.catalog.derive import derive_physics
from app.catalog.firmware import render_betaflight_cli, render_ino
from app.catalog.pcb.betaflight_fc import betaflight_fc_pcb
from app.catalog.pcb.nanobuzz_shield import nanobuzz_shield_pcb
from app.catalog.schema import (
    BetaflightPcbSource,
    CatalogIndex,
    DroneRecord,
    NanobuzzPcbSource,
)
from app.models import DroneSpec, FirmwarePayload, PcbSpec

DATA_DIR = Path(__file__).resolve().parent / "data"


class CatalogError(ValueError):
    """A data file is missing, malformed or inconsistent."""


@dataclass(frozen=True)
class Catalog:
    drones: dict[str, DroneSpec]
    firmware: dict[str, FirmwarePayload]


def _build_pcb(src: NanobuzzPcbSource | BetaflightPcbSource) -> PcbSpec:
    if isinstance(src, NanobuzzPcbSource):
        return nanobuzz_shield_pcb()
    params = src.model_dump(exclude={"generator"})
    return betaflight_fc_pcb(**params)


def build_drone(record: DroneRecord) -> tuple[DroneSpec, FirmwarePayload]:
    """Turn a validated data record into the API models (derived physics, PCB, firmware)."""
    authored = record.model_dump(exclude={"design", "pcb", "firmware"})
    spec = DroneSpec(**authored, physics=derive_physics(record.design), pcb=_build_pcb(record.pcb))

    fw = record.firmware
    if fw.kind == "arduino_ino":
        content = render_ino(spec)
        language = "cpp"
    else:
        content = render_betaflight_cli(spec, **fw.cli.model_dump())
        language = "cli"
    payload = FirmwarePayload(
        drone_id=spec.id,
        filename=spec.firmware_filename,
        language=language,
        title=fw.title,
        content=content,
    )
    return spec, payload


def _read_json(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise CatalogError(f"Missing catalog file: {path}") from exc
    except json.JSONDecodeError as exc:
        raise CatalogError(f"Invalid JSON in {path}: {exc}") from exc


def load_catalog(data_dir: Path = DATA_DIR) -> Catalog:
    """Read ``index.json`` and every drone file it lists, in display order."""
    index = CatalogIndex.model_validate(_read_json(data_dir / "index.json"))
    drones: dict[str, DroneSpec] = {}
    firmware: dict[str, FirmwarePayload] = {}
    for drone_id in index.drone_order:
        path = data_dir / "drones" / f"{drone_id}.json"
        try:
            record = DroneRecord.model_validate(_read_json(path))
        except ValueError as exc:
            raise CatalogError(f"{path.name}: {exc}") from exc
        if record.id != drone_id:
            raise CatalogError(f"{path.name}: id '{record.id}' does not match the file name")
        spec, payload = build_drone(record)
        drones[spec.id] = spec
        firmware[spec.id] = payload
    return Catalog(drones=drones, firmware=firmware)


@cache
def catalog() -> Catalog:
    """The bundled catalog, loaded once per process."""
    return load_catalog()
