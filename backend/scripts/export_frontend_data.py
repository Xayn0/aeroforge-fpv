"""Export backend data the frontend needs offline, plus reference results for parity tests.

Usage (from ``backend/``)::

    python -m scripts.export_frontend_data

Writes

* ``frontend/src/data/backendCatalog.json``: drone physics/tunes and environments, used by the
  frontend when the API is unreachable and by its local solver.
* ``frontend/src/sim/__tests__/fixtures/backendReference.json``: battery, ground-effect and
  hover-throttle values plus short closed-loop trajectories from the Python solver. The Vitest
  suite replays the same inputs through the TypeScript solver and compares.

``tests/test_frontend_data.py`` fails if either file is out of date.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from app.catalog import list_drones
from app.environments_data import ENVIRONMENTS
from app.models import ControlInput
from app.physics.propulsion import ground_effect_factor, ocv_per_cell, solve_battery_load
from app.physics.simulator import SimulationSession

FRONTEND_SRC = Path(__file__).resolve().parents[2] / "frontend" / "src"
CATALOG_PATH = FRONTEND_SRC / "data" / "backendCatalog.json"
REFERENCE_PATH = FRONTEND_SRC / "sim" / "__tests__" / "fixtures" / "backendReference.json"

_META_FIELDS = (
    "id",
    "name",
    "tagline",
    "category",
    "difficulty",
    "price_usd",
    "auw_g",
    "wheelbase_mm",
    "prop_size_label",
    "visual_accent",
)

# Control schedule replayed by both solvers: (end time in s, control input).
SCENARIO = [
    (1.0, {"throttle": "hover", "flight_mode": "angle"}),
    (1.6, {"throttle": "hover", "roll": 0.5, "flight_mode": "angle"}),
    (2.2, {"throttle": "hover", "pitch": 0.4, "yaw": 0.5, "flight_mode": "angle"}),
    (2.6, {"throttle": "hover+0.15", "roll": 0.25, "flight_mode": "acro"}),
    (3.0, {"throttle": "hover", "flight_mode": "angle"}),
]
TRAJECTORY_DRONES = ("tinywhoop_65", "freestyle_5", "longrange_7")
FRAME_DT = 1.0 / 60.0
SAMPLE_EVERY = 6  # frames (0.1 s)


def build_catalog() -> dict:
    drones = []
    for d in list_drones():
        entry = {k: getattr(d, k) for k in _META_FIELDS}
        entry["physics"] = d.physics.model_dump()
        entry["default_pid"] = d.default_pid.model_dump()
        entry["default_rates"] = d.default_rates.model_dump()
        drones.append(entry)
    return {
        "_generated_by": "backend/scripts/export_frontend_data.py - do not edit by hand",
        "drones": drones,
        "environments": [env.model_dump() for env in ENVIRONMENTS.values()],
    }


def _round(x, nd: int = 6):
    if isinstance(x, (list, tuple, np.ndarray)):
        return [_round(v, nd) for v in x]
    return round(float(x), nd)


def _control(spec: dict, hover: float) -> ControlInput:
    spec = dict(spec)
    thr = spec.pop("throttle")
    throttle = hover + 0.15 if thr == "hover+0.15" else hover
    return ControlInput(throttle=throttle, arm=True, **spec)


def run_trajectory(drone_id: str) -> dict:
    """Fly SCENARIO with sensor noise and wind switched off, sampling every 0.1 s."""
    drone = next(d for d in list_drones() if d.id == drone_id)
    physics = drone.physics.model_copy(update={"gyro_noise_dps": 0.0, "gyro_bias_dps": 0.0})
    drone = drone.model_copy(update={"physics": physics})
    env = ENVIRONMENTS["bando_park"]
    spawn = [0.0, 25.0, 0.0]
    sim = SimulationSession(drone, env, wind_ms=[0.0, 0.0, 0.0])
    sim.reset(position=spawn, yaw_rad=0.0)
    hover = sim.get_hover_throttle()

    samples = []
    frame = 0
    for end_s, spec in SCENARIO:
        ctrl = _control(spec, hover)
        while (frame + 1) * FRAME_DT <= end_s + 1e-9:
            st = sim.step(ctrl, FRAME_DT)
            frame += 1
            if frame % SAMPLE_EVERY == 0:
                samples.append(
                    {
                        "t": _round(st.sim_time),
                        "position": _round(st.position),
                        "velocity": _round(st.velocity),
                        "euler_deg": _round(st.euler_deg),
                        "angular_velocity": _round(st.angular_velocity),
                        "battery_voltage": _round(st.battery_voltage),
                        "motor_rpm": _round(st.motor_rpm, 2),
                    }
                )
    return {
        "drone_id": drone_id,
        "env_id": env.id,
        "spawn": spawn,
        "hover_throttle": _round(hover),
        "frame_dt": FRAME_DT,
        "sample_every": SAMPLE_EVERY,
        "samples": samples,
    }


def build_reference() -> dict:
    socs = [i / 20 for i in range(21)]
    ge_cases = [
        (z, r, s, ducted)
        for r in (0.0155, 0.0635)
        for z in (0.0, 0.5 * r, r, 2 * r, 3 * r, 3.8 * r, 5 * r)
        for s, ducted in ((1.0, False), (1.35, True))
    ]
    battery_cases = [(4.2, 0.065, 8.0, 1), (25.2, 0.045, 600.0, 6), (16.8, 0.06, 2000.0, 4), (22.0, 0.11, 400.0, 6)]
    hover = {}
    for d in list_drones():
        sim = SimulationSession(d, ENVIRONMENTS["bando_park"])
        hover[d.id] = {"full": _round(sim.get_hover_throttle())}
        sim.update_config(battery_soc=0.4, payload_kg=0.05 * d.physics.mass_kg)
        hover[d.id]["soc40_payload5pct"] = _round(sim.get_hover_throttle())
    return {
        "_generated_by": "backend/scripts/export_frontend_data.py - do not edit by hand",
        "ocv": {chem: [[s, _round(ocv_per_cell(s, chem))] for s in socs] for chem in ("lipo", "liion")},
        "ground_effect": [
            [z, r, s, ducted, _round(ground_effect_factor(z, r, s, ducted))] for z, r, s, ducted in ge_cases
        ],
        "battery_load": [[v, r, p, c, *_round(solve_battery_load(v, r, p, c))] for v, r, p, c in battery_cases],
        "hover_throttle": hover,
        "scenario": [{"until_s": end, **spec} for end, spec in SCENARIO],
        "trajectories": [run_trajectory(i) for i in TRAJECTORY_DRONES],
    }


def _dump(obj: dict, compact: bool = False) -> str:
    if not compact:
        return json.dumps(obj, indent=1, ensure_ascii=False) + "\n"
    # One top-level key per line keeps the large numeric fixture reviewable in diffs.
    body = ",\n".join(f" {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in obj.items())
    return "{\n" + body + "\n}\n"


def main() -> None:
    for path, data, compact in ((CATALOG_PATH, build_catalog(), False), (REFERENCE_PATH, build_reference(), True)):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(_dump(data, compact).encode("utf-8"))
        print(f"wrote {path.relative_to(FRONTEND_SRC.parent.parent)}")


if __name__ == "__main__":
    main()
