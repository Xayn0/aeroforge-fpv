"""Catalog loader, schema validation and physics derivation."""

from __future__ import annotations

import copy
import json
import math
import shutil
from pathlib import Path

import pytest

from app.catalog import CatalogError, load_catalog
from app.catalog.derive import G, derive_physics
from app.catalog.loader import DATA_DIR
from app.catalog.schema import DesignInputs, DroneRecord


def _record(drone_id: str = "freestyle_5") -> dict:
    return json.loads((DATA_DIR / "drones" / f"{drone_id}.json").read_text(encoding="utf-8"))


def test_bundled_catalog_loads_in_index_order():
    index = json.loads((DATA_DIR / "index.json").read_text(encoding="utf-8"))
    cat = load_catalog()
    assert list(cat.drones) == index["drone_order"]
    assert set(cat.firmware) == set(cat.drones)


def test_every_data_file_is_listed_in_the_index():
    index = json.loads((DATA_DIR / "index.json").read_text(encoding="utf-8"))
    on_disk = {p.stem for p in (DATA_DIR / "drones").glob("*.json")}
    assert on_disk == set(index["drone_order"])


@pytest.mark.parametrize(
    ("mutate", "message"),
    [
        (lambda r: r.pop("design"), "design"),
        (lambda r: r.update(unexpected_field=1), "unexpected_field"),
        (lambda r: r["wiring_nodes"][0].update(x=900.0), "outside"),
        (lambda r: r["wiring_edges"][0].update(target="nope"), "unknown node"),
        (lambda r: r.update(auw_g=r["auw_g"] + 50), "auw_g"),
        (lambda r: r.update(firmware_language="cpp"), "firmware_language"),
        (lambda r: r["pcb"].update(generator="kicad"), "generator"),
    ],
)
def test_schema_rejects_inconsistent_records(mutate, message):
    rec = copy.deepcopy(_record())
    mutate(rec)
    with pytest.raises(ValueError, match=message):
        DroneRecord.model_validate(rec)


def test_loader_reports_file_and_id_mismatch(tmp_path: Path):
    data = tmp_path / "data"
    shutil.copytree(DATA_DIR, data)
    rec = _record("toothpick_35")
    rec["id"] = "something_else"
    (data / "drones" / "toothpick_35.json").write_text(json.dumps(rec), encoding="utf-8")
    with pytest.raises(CatalogError, match="does not match"):
        load_catalog(data)


def test_loader_reports_missing_file(tmp_path: Path):
    data = tmp_path / "data"
    shutil.copytree(DATA_DIR, data)
    (data / "drones" / "cinewhoop_3.json").unlink()
    with pytest.raises(CatalogError, match="Missing catalog file"):
        load_catalog(data)


def test_derive_physics_closed_form():
    d = DesignInputs.model_validate(_record()["design"])
    p = derive_physics(d)
    # Full-pack static thrust equals the TWR target (omega_max is rounded to 0.01 rad/s).
    assert 4 * p.motor_kt_thrust * p.motor_omega_max**2 == pytest.approx(d.twr * d.mass_kg * G, rel=1e-5)
    # omega_max = KV * 4.2 V * cells * load_factor  (rpm -> rad/s)
    assert p.motor_omega_max == pytest.approx(d.motor_kv * 4.2 * d.cells * d.load_factor * 2 * math.pi / 60, abs=0.01)
    # k_Q / k_T = (C_Q / C_T) * D
    assert p.motor_kq_torque / p.motor_kt_thrust == pytest.approx(d.cq_ct * d.prop_diam_in * 0.0254)
    # Quad-X arms at 45 deg: lx = lz = wheelbase / 2 / sqrt(2)
    assert p.arm_lx_m == pytest.approx(d.wheelbase_mm / 2000 / math.sqrt(2), abs=1e-5)
    # Yaw inertia is the largest (motors far from the yaw axis in both directions).
    ixx, iyy, izz = p.inertia_diag
    assert iyy > ixx and iyy > izz


def test_drag_coefficients_balance_thrust_at_max_speed():
    d = DesignInputs.model_validate(_record()["design"])
    p = derive_physics(d)
    c = p.drag_coeffs[0]
    v = d.max_speed_ms
    drag = c * v + 0.12 * c * v * v
    assert drag == pytest.approx(0.95 * d.twr * d.mass_kg * G, rel=1e-3)
