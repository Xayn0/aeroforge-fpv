"""API, catalog-consistency, SQLite persistence and /ws/sim tests for AeroForge FPV."""

from __future__ import annotations

import itertools
import os
import sys
import tempfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

_TMP_DIR = tempfile.mkdtemp(prefix="aeroforge_test_")
os.environ["AEROFORGE_DB_PATH"] = str(Path(_TMP_DIR) / "test_drones.db")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import db  # noqa: E402
from app.catalog import CANVAS_H, CANVAS_W, catalog  # noqa: E402
from app.main import app  # noqa: E402

G = 9.80665
DRONES = catalog().drones
FIRMWARE = catalog().firmware
DRONE_IDS = ["nanobuzz_arduino", "tinywhoop_65", "cinewhoop_3", "toothpick_35", "freestyle_5", "longrange_7"]
ENV_IDS = ["bando_park", "maker_loft", "alpine_ridge"]


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _sample(t: float, roll: float = 0.0) -> dict:
    return {
        "t_s": t,
        "setpoint_dps": [roll, 0.0, 0.0],
        "gyro_dps": [roll * 0.9, 1.0, -1.0],
        "pid_p": [0.01, 0.0, 0.0],
        "pid_i": [0.0, 0.0, 0.0],
        "pid_d": [0.0, 0.0, 0.0],
        "motor_norm": [0.3, 0.3, 0.3, 0.3],
        "voltage": 24.0,
        "current_a": 12.0,
        "throttle": 0.3,
        "g_force": 1.1,
    }


# ---------------------------------------------------------------------------
# Catalog consistency
# ---------------------------------------------------------------------------


def test_catalog_has_six_drones_in_canonical_order():
    assert list(DRONES.keys()) == DRONE_IDS


@pytest.mark.parametrize("drone_id", DRONE_IDS)
def test_drone_physics_consistent(drone_id):
    d = DRONES[drone_id]
    p = d.physics
    twr = 4.0 * p.motor_kt_thrust * p.motor_omega_max**2 / (p.mass_kg * G)
    assert twr == pytest.approx(p.twr, rel=0.01)
    assert d.auw_g == pytest.approx(p.mass_kg * 1000.0, rel=0.001)
    bom_g = sum(item.qty * item.unit_weight_g for item in d.bom)
    assert bom_g == pytest.approx(d.auw_g, rel=0.02)
    assert 0.05 < p.hover_throttle_est < 0.95
    # Hover estimate must match the idle-offset linear-RPM motor model.
    omega_h = p.motor_omega_max / (p.twr**0.5)
    u = (omega_h - p.motor_omega_idle) / (p.motor_omega_max - p.motor_omega_idle)
    u = p.mosfet_deadband + (1.0 - p.mosfet_deadband) * u
    assert p.hover_throttle_est == pytest.approx(u, abs=0.002)
    assert all(i > 0 for i in p.inertia_diag)
    assert all(c > 0 for c in p.drag_coeffs)


def test_spec_highlights():
    nb = DRONES["nanobuzz_arduino"].physics
    assert (nb.mass_kg, nb.controller_arch, nb.loop_hz, nb.motor_tau_s) == (0.068, "arduino_ymfc", 250.0, 0.055)
    assert (nb.gyro_noise_dps, nb.gyro_bias_dps, nb.mosfet_deadband) == (3.8, 1.4, 0.05)
    assert nb.twr == pytest.approx(1.85)
    tw = DRONES["tinywhoop_65"].physics
    assert tw.ducted and tw.ground_effect_strength == 1.35 and tw.mass_kg == 0.031
    assert DRONES["cinewhoop_3"].physics.propwash_sensitivity == 0.65
    lr = DRONES["longrange_7"].physics
    assert lr.battery_chemistry == "liion" and lr.battery_internal_r_ohm == 0.11
    for d in DRONES.values():
        if d.id != "nanobuzz_arduino":
            assert d.physics.controller_arch == "betaflight"


@pytest.mark.parametrize("drone_id", DRONE_IDS)
def test_wiring_layout_fits_canvas_without_overlap(drone_id):
    d = DRONES[drone_id]
    ids = [n.id for n in d.wiring_nodes]
    assert len(ids) == len(set(ids))
    rects = []
    for n in d.wiring_nodes:
        assert n.x >= 0 and n.y >= 0 and n.x + n.width <= CANVAS_W and n.y + n.height <= CANVAS_H
        rects.append((n.x, n.y, n.x + n.width, n.y + n.height))
    for a, b in itertools.combinations(rects, 2):
        assert a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1], (a, b)
    for e in d.wiring_edges:
        assert e.source in ids and e.target in ids
    assert len({e.id for e in d.wiring_edges}) == len(d.wiring_edges)


@pytest.mark.parametrize("drone_id", DRONE_IDS)
def test_pcb_pads_and_traces_inside_board(drone_id):
    pcb = DRONES[drone_id].pcb
    w, h = pcb.board_dims_mm
    assert len({p.id for p in pcb.pads}) == len(pcb.pads)
    for pad in pcb.pads:
        assert pad.w_mm / 2 <= pad.x_mm <= w - pad.w_mm / 2, pad.id
        assert pad.h_mm / 2 <= pad.y_mm <= h - pad.h_mm / 2, pad.id
    for trace in pcb.traces:
        assert len(trace.points_mm) >= 2
        for x, y in trace.points_mm:
            assert 0 <= x <= w and 0 <= y <= h, trace.id


def test_content_depth():
    for d in DRONES.values():
        assert 5 <= len(d.assembly_steps) <= 7
        assert 3 <= len(d.patterns) <= 4
        assert len(d.resources) >= 3
        assert all(item.url.startswith("http") for item in d.bom)
        assert any(s.safety_warning for s in d.assembly_steps)


def test_nanobuzz_pcb_and_firmware():
    pcb = DRONES["nanobuzz_arduino"].pcb
    assert pcb.board_name == "NanoBuzz MOSFET carrier (concept)"
    assert pcb.board_dims_mm == [45.0, 45.0]
    assert pcb.layers == 2
    refs = {p.ref for p in pcb.pads}
    assert {"Q1", "Q2", "Q3", "Q4", "D1", "D2", "D3", "D4", "C1"} <= refs
    assert {f"R{i}" for i in range(1, 9)} <= refs
    labels = {p.label for p in pcb.pads}
    assert {"A4", "A5", "D3", "D9", "D10", "D11"} <= labels
    ino = FIRMWARE["nanobuzz_arduino"].content
    for token in (
        "#include <Wire.h>",
        "MPU_ADDR",
        "COMP_ALPHA",
        "TCCR1A",
        "TCCR2A",
        "OCR2B",
        "OCR1A",
        "void setup()",
        "void loop()",
        "u[3] = (t + roll_cmd + pitch_cmd - yaw_cmd)",
    ):
        assert token in ino
    assert "@@" not in ino


def test_cli_diffs_match_default_tune():
    for drone_id in DRONE_IDS[1:]:
        d, fw = DRONES[drone_id], FIRMWARE[drone_id]
        assert fw.language == "cli" and fw.filename == d.firmware_filename
        assert "batch start" in fw.content and fw.content.rstrip().endswith("save")
        assert f"set p_roll = {int(d.default_pid.roll.p)}" in fw.content
        assert f"set roll_srate = {int(d.default_rates.max_dps[0] / 10)}" in fw.content


# ---------------------------------------------------------------------------
# REST endpoints
# ---------------------------------------------------------------------------


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["drones"] == 6 and body["environments"] == 3


def test_drones_endpoints(client):
    r = client.get("/api/drones")
    assert r.status_code == 200
    assert [d["id"] for d in r.json()] == DRONE_IDS
    r = client.get("/api/drones/freestyle_5")
    assert r.status_code == 200 and r.json()["physics"]["twr"] == 10.6
    assert client.get("/api/drones/nope").status_code == 404


def test_firmware_endpoint(client):
    r = client.get("/api/drones/nanobuzz_arduino/firmware")
    assert r.status_code == 200
    body = r.json()
    assert body["filename"] == "nanobuzz_fc.ino" and body["language"] == "cpp"
    r = client.get("/api/drones/freestyle_5/firmware", params={"download": True})
    assert r.status_code == 200
    assert (
        "attachment" in r.headers["content-disposition"] and "freestyle_5_bf45.txt" in r.headers["content-disposition"]
    )
    assert r.text.startswith("# diff all")
    assert client.get("/api/drones/nope/firmware").status_code == 404


def test_environments_endpoint(client):
    r = client.get("/api/environments")
    assert r.status_code == 200
    assert [e["id"] for e in r.json()] == ENV_IDS


def test_analysis_endpoints(client):
    r = client.post("/api/analysis/step-response", json={"drone_id": "freestyle_5", "axis": "roll"})
    assert r.status_code == 200
    body = r.json()
    assert len(body["time_s"]) == len(body["response_dps"]) > 10

    r = client.post("/api/analysis/bode", json={"drone_id": "cinewhoop_3", "axis": "pitch"})
    assert r.status_code == 200 and len(r.json()["freq_hz"]) == len(r.json()["mag_db"])

    r = client.post("/api/analysis/envelope", json={"drone_id": "longrange_7", "payload_g": 150})
    assert r.status_code == 200
    env = r.json()
    assert env["total_mass_kg"] == pytest.approx(1.31, abs=0.01)
    assert 0 < env["hover_throttle"] < 1

    r = client.post("/api/analysis/what-if", json={"drone_id": "toothpick_35", "battery_cells": 6, "payload_g": 30})
    assert r.status_code == 200 and "delta_twr" in r.json()

    assert client.post("/api/analysis/step-response", json={"drone_id": "nope"}).status_code == 404


def test_blackbox_analyze(client):
    samples = [_sample(i / 60.0, 100.0 if 20 <= i < 40 else 0.0) for i in range(120)]
    r = client.post("/api/blackbox/analyze", json={"samples": samples, "sample_rate_hz": 60.0})
    assert r.status_code == 200
    body = r.json()
    assert body["sample_count"] == 120 and len(body["freq_hz"]) == len(body["gyro_roll_db"])
    assert client.post("/api/blackbox/analyze", json={"samples": []}).status_code == 422


def test_blackbox_sessions_crud_and_seed(client):
    sessions = client.get("/api/blackbox/sessions").json()
    assert any(s["label"].startswith("Demo") for s in sessions), "seeded demo session missing"
    seeded = next(s for s in sessions if s["label"].startswith("Demo"))
    detail = client.get(f"/api/blackbox/sessions/{seeded['id']}").json()
    assert detail["sample_count"] == len(detail["samples"]) == 600
    assert detail["fft"]["sample_count"] == 600

    payload = {
        "drone_id": "tinywhoop_65",
        "env_id": "maker_loft",
        "label": "unit test",
        "sample_rate_hz": 60.0,
        "samples": [_sample(i / 60.0, 50.0) for i in range(64)],
    }
    r = client.post("/api/blackbox/sessions", json=payload)
    assert r.status_code == 201
    created = r.json()
    assert created["sample_count"] == 64 and created["fft"]["sample_count"] == 64
    assert [s["id"] for s in client.get("/api/blackbox/sessions", params={"drone_id": "tinywhoop_65"}).json()] == [
        created["id"]
    ]
    assert client.delete(f"/api/blackbox/sessions/{created['id']}").status_code == 200
    assert client.get(f"/api/blackbox/sessions/{created['id']}").status_code == 404
    assert client.delete(f"/api/blackbox/sessions/{created['id']}").status_code == 404
    payload["env_id"] = "nope"
    assert client.post("/api/blackbox/sessions", json=payload).status_code == 404


def test_presets_crud(client):
    drone = client.get("/api/drones/freestyle_5").json()
    req = {
        "drone_id": "freestyle_5",
        "name": "Floaty",
        "pid": drone["default_pid"],
        "rates": drone["default_rates"],
        "camera_tilt_deg": 35.0,
        "notes": "less D",
    }
    r = client.post("/api/presets", json=req)
    assert r.status_code == 201
    preset = r.json()
    assert preset["id"] and preset["camera_tilt_deg"] == 35.0
    assert preset["pid"] == drone["default_pid"]
    listed = client.get("/api/presets", params={"drone_id": "freestyle_5"}).json()
    assert [p["id"] for p in listed] == [preset["id"]]
    assert client.get("/api/presets", params={"drone_id": "cinewhoop_3"}).json() == []
    assert client.delete(f"/api/presets/{preset['id']}").status_code == 200
    assert client.delete(f"/api/presets/{preset['id']}").status_code == 404
    req["drone_id"] = "nope"
    assert client.post("/api/presets", json=req).status_code == 404


def test_laps_sorted_leaderboard(client):
    for t in (31.5, 24.2, 28.0):
        r = client.post(
            "/api/laps",
            json={
                "env_id": "bando_park",
                "drone_id": "freestyle_5",
                "lap_time_s": t,
                "medal": "gold",
                "input_device": "dualsense",
            },
        )
        assert r.status_code == 201
    client.post("/api/laps", json={"env_id": "maker_loft", "drone_id": "tinywhoop_65", "lap_time_s": 20.0})
    laps = client.get("/api/laps", params={"env_id": "bando_park"}).json()
    assert [lap["lap_time_s"] for lap in laps] == [24.2, 28.0, 31.5]
    assert len(client.get("/api/laps", params={"env_id": "bando_park", "limit": 1}).json()) == 1
    assert (
        client.post("/api/laps", json={"env_id": "bando_park", "drone_id": "freestyle_5", "lap_time_s": 0}).status_code
        == 422
    )
    assert (
        client.post("/api/laps", json={"env_id": "moon", "drone_id": "freestyle_5", "lap_time_s": 5}).status_code == 404
    )


def test_challenges(client):
    r = client.post(
        "/api/challenges/complete",
        json={"challenge_id": "hover_10s", "drone_id": "nanobuzz_arduino", "score": 92.5, "elapsed_s": 10.4},
    )
    assert r.status_code == 201
    rec = r.json()
    assert rec["completed_at"] and rec["score"] == 92.5
    assert any(c["id"] == rec["id"] for c in client.get("/api/challenges").json())


def test_controller_profiles(client):
    profiles = client.get("/api/controller-profiles").json()
    names = [p["name"] for p in profiles]
    assert "PS5 DualSense — Smart Hover" in names and "Xbox One — Smart Hover" in names
    req = {
        "name": "Keyboard Racer",
        "device_type": "keyboard",
        "throttle_mode": "raw_mode2",
        "stick_mode": 2,
        "deadzone": 0.0,
        "rumble_enabled": False,
        "rumble_strength": 0.0,
        "rates": {"center_dps": [200, 200, 180], "max_dps": [700, 700, 500], "expo": [0.5, 0.5, 0.4]},
    }
    r = client.post("/api/controller-profiles", json=req)
    assert r.status_code == 201
    created = r.json()
    req["deadzone"] = 0.1
    updated = client.post("/api/controller-profiles", json=req).json()
    assert updated["id"] == created["id"] and updated["deadzone"] == 0.1
    assert client.delete(f"/api/controller-profiles/{created['id']}").status_code == 200
    assert client.delete(f"/api/controller-profiles/{created['id']}").status_code == 404


def test_sqlite_persists_across_reconnect(client):
    r = client.post(
        "/api/laps",
        json={"env_id": "alpine_ridge", "drone_id": "longrange_7", "lap_time_s": 44.4, "pilot_name": "Persist"},
    )
    lap_id = r.json()["id"]
    db.close_db()
    db.init_db()
    assert any(lap.id == lap_id for lap in db.list_laps("alpine_ridge"))
    assert len(db.list_controller_profiles()) >= 2
    assert Path(os.environ["AEROFORGE_DB_PATH"]).exists()


# ---------------------------------------------------------------------------
# WebSocket /ws/sim
# ---------------------------------------------------------------------------


def _recv_until(ws, predicate, limit: int = 400) -> dict:
    for _ in range(limit):
        msg = ws.receive_json()
        if predicate(msg):
            return msg
    raise AssertionError("expected websocket message not received")


def test_ws_sim_flow(client):
    with client.websocket_connect("/ws/sim?drone_id=tinywhoop_65&env_id=maker_loft") as ws:
        ack = ws.receive_json()
        assert ack["type"] == "config_ack" and ack["drone_id"] == "tinywhoop_65" and ack["env_id"] == "maker_loft"
        assert 0.0 < ack["hover_throttle"] < 1.0
        first = _recv_until(ws, lambda m: m["type"] == "state")
        assert len(first["state"]["position"]) == 3 and first["recording"]["active"] is False

        # Input echoes seq + timestamp for RTT measurement.
        ws.send_json(
            {
                "type": "input",
                "seq": 7,
                "timestamp_ms": 1234.5,
                "control": {"throttle": 0.6, "arm": True, "flight_mode": "angle"},
            }
        )
        st = _recv_until(ws, lambda m: m["type"] == "state" and m["seq"] == 7)
        assert st["echo_ts_ms"] == 1234.5 and st["state"]["armed"] is True

        # Background loop keeps stepping without new input.
        t0 = st["state"]["sim_time"]
        later = _recv_until(ws, lambda m: m["type"] == "state" and m["state"]["sim_time"] > t0 + 0.05)
        assert later["seq"] == 7

        # Config: switch drone + env.
        ws.send_json({"type": "config", "drone_id": "freestyle_5", "env_id": "bando_park", "flight_mode": "acro"})
        ack = _recv_until(ws, lambda m: m["type"] == "config_ack")
        assert ack["drone_id"] == "freestyle_5" and ack["env_id"] == "bando_park"
        assert ack["pid"]["roll"]["p"] == DRONES["freestyle_5"].default_pid.roll.p

        # Reset to a custom spawn point.
        ws.send_json({"type": "reset", "position": [1.0, 3.0, 5.0], "yaw_rad": 0.0})
        st = _recv_until(ws, lambda m: m["type"] == "state" and abs(m["state"]["position"][0] - 1.0) < 0.05)
        assert st["state"]["position"][2] == pytest.approx(5.0, abs=0.05)

        # Record a short flight -> auto-analysed + saved to SQLite.
        ws.send_json({"type": "record", "action": "start", "label": "ws test flight"})
        _recv_until(ws, lambda m: m["type"] == "state" and m["recording"]["active"])
        for seq in range(100, 130):
            ws.send_json(
                {
                    "type": "input",
                    "seq": seq,
                    "timestamp_ms": float(seq),
                    "control": {"throttle": 0.35, "roll": 0.2, "arm": True},
                }
            )
        _recv_until(ws, lambda m: m["type"] == "state" and m["seq"] == 129)
        _recv_until(ws, lambda m: m["type"] == "state" and m["recording"]["sample_count"] >= 30)
        ws.send_json({"type": "record", "action": "stop"})
        saved = _recv_until(ws, lambda m: m["type"] in ("record_saved", "error"))
        assert saved["type"] == "record_saved", saved
        session = saved["session"]
        assert session["label"] == "ws test flight" and session["drone_id"] == "freestyle_5"
        assert session["sample_count"] >= 30
        st = _recv_until(ws, lambda m: m["type"] == "state")
        assert st["recording"]["session_id"] == session["id"]

        # Bad messages produce errors but keep the socket alive.
        ws.send_text("not json")
        assert _recv_until(ws, lambda m: m["type"] == "error")["detail"]
        ws.send_json({"type": "config", "drone_id": "nope"})
        assert "nope" in _recv_until(ws, lambda m: m["type"] == "error")["detail"]
        ws.send_json({"type": "input", "seq": 999, "control": {"throttle": 0.2}})
        assert _recv_until(ws, lambda m: m["type"] == "state" and m["seq"] == 999)

    detail = client.get(f"/api/blackbox/sessions/{session['id']}").json()
    assert detail["sample_count"] == len(detail["samples"]) == session["sample_count"]


def test_ws_sim_defaults_without_query(client):
    with client.websocket_connect("/ws/sim") as ws:
        ack = ws.receive_json()
        assert ack["type"] == "config_ack" and ack["drone_id"] == "freestyle_5" and ack["env_id"] == "bando_park"


def test_firmware_and_pcb_engineering_fixes():
    # H2 & Firmware Low: NanoBuzz yaw-coupling signs, FTERM_SCALE, sequential Wire.read()
    ino = FIRMWARE["nanobuzz_arduino"].content
    assert "angle_deg[0] += angle_deg[1] * sin(yaw_rad);" in ino
    assert "angle_deg[1] -= r0 * sin(yaw_rad);" in ino
    assert "#define FTERM_SCALE       0.00013754f" in ino
    assert "(Wire.read() << 8) | Wire.read()" not in ino
    assert "uint8_t hi = Wire.read();" in ino and "uint8_t lo = Wire.read();" in ino

    # M11 & PCB Low: exact 15.24 mm Nano header row spacing + XT30/BT2.0 & SS14/SS34 notes
    pcb = DRONES["nanobuzz_arduino"].pcb
    j1_left = next(p for p in pcb.pads if p.ref == "J1.1")
    j1_right = next(p for p in pcb.pads if p.ref == "J1.30")
    assert j1_right.x_mm - j1_left.x_mm == pytest.approx(15.24, abs=1e-4)
    bat_pad = next(p for p in pcb.pads if p.id == "bat_p")
    assert "XT30" in bat_pad.tooltip and "BT2.0" in bat_pad.tooltip
    d1_pad = next(p for p in pcb.pads if p.id == "d1")
    assert "SS14" in d1_pad.tooltip and "SS34" in d1_pad.tooltip

    # M14: TinyWhoop motor_poles = 14 and no duplicate motor_pwm_protocol across all Betaflight CLI diffs
    tw_cli = FIRMWARE["tinywhoop_65"].content
    assert "set motor_poles = 14" in tw_cli
    for drone_id in DRONE_IDS[1:]:
        cli_lines = FIRMWARE[drone_id].content.splitlines()
        proto_lines = [ln for ln in cli_lines if ln.strip().startswith("set motor_pwm_protocol")]
        assert len(proto_lines) == 1, f"{drone_id} has {len(proto_lines)} motor_pwm_protocol lines"


def test_blackbox_api_validation_limits(client):
    valid_samples = [_sample(i / 60.0) for i in range(16)]
    # Out-of-range sample_rate_hz -> 422
    assert (
        client.post("/api/blackbox/analyze", json={"samples": valid_samples, "sample_rate_hz": 5.0}).status_code == 422
    )
    assert (
        client.post("/api/blackbox/analyze", json={"samples": valid_samples, "sample_rate_hz": 2500.0}).status_code
        == 422
    )
    assert (
        client.post(
            "/api/blackbox/sessions",
            json={
                "drone_id": "freestyle_5",
                "env_id": "bando_park",
                "label": "bad rate",
                "sample_rate_hz": 9.0,
                "samples": valid_samples,
            },
        ).status_code
        == 422
    )
    # Exceeding 36000 samples -> 422 (fast Pydantic model check)
    from pydantic import ValidationError

    from app.models import BlackboxAnalyzeRequest, BlackboxSample, BlackboxSessionCreate

    one = BlackboxSample(**_sample(0.0))
    with pytest.raises(ValidationError):
        BlackboxAnalyzeRequest(samples=[one] * 36001, sample_rate_hz=240.0)
    with pytest.raises(ValidationError):
        BlackboxSessionCreate(
            drone_id="freestyle_5", env_id="bando_park", label="too big", sample_rate_hz=240.0, samples=[one] * 36001
        )


def test_ws_midflight_config_preserves_state_and_hover_throttle(client):
    import time

    with client.websocket_connect("/ws/sim?drone_id=freestyle_5&env_id=bando_park") as ws:
        ack = ws.receive_json()
        assert ack["type"] == "config_ack"
        st0 = _recv_until(ws, lambda m: m["type"] == "state")
        assert "hover_throttle" in st0 and 0.0 < st0["hover_throttle"] < 1.0

        # Lift off & climb so position, armed, and battery_soc clearly differ from spawn defaults
        ws.send_json({"type": "reset", "position": [2.0, 5.0, 3.0], "yaw_rad": 0.0})
        _recv_until(ws, lambda m: m["type"] == "state" and abs(m["state"]["position"][1] - 5.0) < 0.1)

        for seq in range(1, 10):
            ws.send_json(
                {
                    "type": "input",
                    "seq": seq,
                    "timestamp_ms": float(seq),
                    "control": {"throttle": 0.45, "arm": True, "flight_mode": "angle"},
                }
            )
            time.sleep(0.012)
        before = _recv_until(ws, lambda m: m["type"] == "state" and m["seq"] == 9)
        assert before["state"]["armed"] is True
        pos_before = before["state"]["position"]
        soc_before = before["state"]["battery_soc"]
        assert pos_before[1] > 4.0

        # Send mid-flight config INCLUDING same drone_id & env_id + updated wind/PID/flight_mode/camera_tilt
        new_pid = DRONES["freestyle_5"].default_pid.model_dump()
        new_pid["roll"]["p"] = 52.0
        ws.send_json(
            {
                "type": "config",
                "drone_id": "freestyle_5",
                "env_id": "bando_park",
                "pid": new_pid,
                "wind_ms": [2.0, 0.0, -1.0],
                "flight_mode": "horizon",
                "camera_tilt_deg": 35.0,
            }
        )
        ack2 = _recv_until(ws, lambda m: m["type"] == "config_ack")
        assert ack2["pid"]["roll"]["p"] == 52.0 and ack2["flight_mode"] == "horizon"
        after = _recv_until(ws, lambda m: m["type"] == "state")
        assert "hover_throttle" in after and 0.0 < after["hover_throttle"] < 1.0
        assert after["state"]["armed"] is True
        assert after["state"]["flight_mode"] == "horizon"
        assert after["state"]["position"][0] == pytest.approx(pos_before[0], abs=0.5)
        assert after["state"]["position"][1] == pytest.approx(pos_before[1], abs=0.5)
        assert after["state"]["position"][2] == pytest.approx(pos_before[2], abs=0.5)
        assert after["state"]["battery_soc"] == pytest.approx(soc_before, abs=0.01)


def test_ws_pause_and_rx_loss_failsafe(client):
    import time

    with client.websocket_connect("/ws/sim?drone_id=freestyle_5&env_id=maker_loft") as ws:
        ws.receive_json()  # config_ack
        _recv_until(ws, lambda m: m["type"] == "state")

        # 1. Pause freezes sim_time and position
        ws.send_json({"type": "reset", "position": [0.0, 4.0, 0.0], "yaw_rad": 0.0})
        _recv_until(ws, lambda m: m["type"] == "state" and abs(m["state"]["position"][1] - 4.0) < 0.1)
        ws.send_json(
            {
                "type": "input",
                "seq": 1,
                "timestamp_ms": 1.0,
                "control": {"throttle": 0.4, "arm": True, "flight_mode": "angle"},
            }
        )
        _recv_until(ws, lambda m: m["type"] == "state" and m["seq"] == 1)

        ws.send_json({"type": "pause", "paused": True})
        paused_state = _recv_until(ws, lambda m: m["type"] == "state")
        t_paused = paused_state["state"]["sim_time"]
        pos_paused = paused_state["state"]["position"]

        time.sleep(0.12)
        # Re-send pause=True to elicit current snapshot while still paused
        ws.send_json({"type": "pause", "paused": True})
        still_paused = _recv_until(ws, lambda m: m["type"] == "state")
        assert still_paused["state"]["sim_time"] == pytest.approx(t_paused, abs=1e-6)
        assert still_paused["state"]["position"] == pytest.approx(pos_paused, abs=1e-6)

        # Unpause resumes stepping
        ws.send_json({"type": "pause", "paused": False})
        resumed = _recv_until(ws, lambda m: m["type"] == "state" and m["state"]["sim_time"] > t_paused + 0.03)
        assert resumed["state"]["sim_time"] > t_paused

        # 2. RX-loss failsafe disarms automatically after > 0.35s without input
        ws.send_json(
            {
                "type": "input",
                "seq": 2,
                "timestamp_ms": 2.0,
                "control": {"throttle": 0.4, "arm": True, "flight_mode": "angle"},
            }
        )
        armed_st = _recv_until(ws, lambda m: m["type"] == "state" and m["seq"] == 2)
        assert armed_st["state"]["armed"] is True

        # Wait for automatic RX-loss disarm without sending any further inputs
        disarmed_st = _recv_until(ws, lambda m: m["type"] == "state" and m["state"]["armed"] is False, limit=200)
        assert disarmed_st["state"]["armed"] is False


def test_ws_validation_rejects_nan_and_invalid_flight_mode(client):
    with client.websocket_connect("/ws/sim?drone_id=freestyle_5&env_id=bando_park") as ws:
        ws.receive_json()  # config_ack
        _recv_until(ws, lambda m: m["type"] == "state")

        # NaN in wind_ms -> error
        ws.send_text('{"type": "config", "wind_ms": [NaN, 0.0, 0.0]}')
        err1 = _recv_until(ws, lambda m: m["type"] == "error")
        assert err1["detail"]

        # Invalid flight_mode -> error
        ws.send_json({"type": "config", "flight_mode": "super_acro"})
        err2 = _recv_until(ws, lambda m: m["type"] == "error")
        assert err2["detail"]

        # NaN in reset position -> error
        ws.send_text('{"type": "reset", "position": [0.0, NaN, 0.0]}')
        err3 = _recv_until(ws, lambda m: m["type"] == "error")
        assert err3["detail"]

        # Session remains usable after validation errors
        ws.send_json(
            {
                "type": "input",
                "seq": 42,
                "timestamp_ms": 42.0,
                "control": {"throttle": 0.25, "arm": True, "flight_mode": "acro"},
            }
        )
        ok = _recv_until(ws, lambda m: m["type"] == "state" and m["seq"] == 42)
        assert ok["state"]["armed"] is True
