"""Thread-safe SQLite persistence for AeroForge FPV.

One shared connection (``check_same_thread=False``) guarded by a re-entrant lock, WAL
journaling, JSON columns for nested Pydantic models. The database path defaults to
``backend/drones.db`` and can be overridden with ``AEROFORGE_DB_PATH`` (used by pytest
to get an isolated database per run).
"""

from __future__ import annotations

import json
import math
import os
import sqlite3
import threading
import uuid
from datetime import UTC, datetime
from pathlib import Path

from app.analysis.blackbox import analyze_blackbox
from app.models import (
    BlackboxFFTResult,
    BlackboxSample,
    BlackboxSessionCreate,
    BlackboxSessionDetail,
    BlackboxSessionSummary,
    ChallengeCompletion,
    ChallengeCompletionCreate,
    ControllerProfile,
    ControllerProfileCreate,
    CustomPreset,
    CustomPresetCreate,
    LapRecord,
    LapRecordCreate,
    PIDConfig,
    RatesConfig,
)

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "drones.db"

_lock = threading.RLock()
_conn: sqlite3.Connection | None = None
_conn_path: str | None = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS custom_presets (
    id TEXT PRIMARY KEY,
    drone_id TEXT NOT NULL,
    name TEXT NOT NULL,
    pid_json TEXT NOT NULL,
    rates_json TEXT NOT NULL,
    camera_tilt_deg REAL NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_presets_drone ON custom_presets(drone_id, created_at);
CREATE TABLE IF NOT EXISTS lap_records (
    id TEXT PRIMARY KEY,
    env_id TEXT NOT NULL,
    drone_id TEXT NOT NULL,
    pilot_name TEXT NOT NULL,
    lap_time_s REAL NOT NULL,
    medal TEXT NOT NULL,
    input_device TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_laps_env_time ON lap_records(env_id, lap_time_s);
CREATE TABLE IF NOT EXISTS challenge_completions (
    id TEXT PRIMARY KEY,
    challenge_id TEXT NOT NULL,
    drone_id TEXT NOT NULL,
    score REAL NOT NULL,
    elapsed_s REAL NOT NULL,
    completed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_challenges_id ON challenge_completions(challenge_id);
CREATE TABLE IF NOT EXISTS controller_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    device_type TEXT NOT NULL,
    throttle_mode TEXT NOT NULL,
    stick_mode INTEGER NOT NULL,
    deadzone REAL NOT NULL,
    rumble_enabled INTEGER NOT NULL,
    rumble_strength REAL NOT NULL,
    invert_pitch INTEGER NOT NULL,
    invert_roll INTEGER NOT NULL,
    invert_yaw INTEGER NOT NULL,
    rates_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blackbox_sessions (
    id TEXT PRIMARY KEY,
    drone_id TEXT NOT NULL,
    env_id TEXT NOT NULL,
    label TEXT NOT NULL,
    sample_rate_hz REAL NOT NULL,
    sample_count INTEGER NOT NULL,
    duration_s REAL NOT NULL,
    peak_noise_hz REAL NOT NULL,
    max_g_force REAL NOT NULL,
    samples_json TEXT NOT NULL,
    fft_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_blackbox_created ON blackbox_sessions(created_at);
"""


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds")


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def get_db_path() -> str:
    return os.environ.get("AEROFORGE_DB_PATH") or str(DEFAULT_DB_PATH)


def init_db(path: str | None = None) -> str:
    """Open (or re-open) the database, create tables and seed defaults once. Idempotent."""
    global _conn, _conn_path
    target = str(path or get_db_path())
    with _lock:
        if _conn is not None and _conn_path == target:
            return target
        if _conn is not None:
            _conn.close()
        Path(target).parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(target, check_same_thread=False, timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA busy_timeout=5000")
        conn.executescript(SCHEMA)
        conn.commit()
        _conn, _conn_path = conn, target
        _seed_if_needed()
        return target


def close_db() -> None:
    global _conn, _conn_path
    with _lock:
        if _conn is not None:
            _conn.close()
        _conn, _conn_path = None, None


def _db() -> sqlite3.Connection:
    if _conn is None:
        init_db()
    assert _conn is not None
    return _conn


def _execute(sql: str, params: tuple = ()) -> sqlite3.Cursor:
    with _lock:
        conn = _db()
        cur = conn.execute(sql, params)
        conn.commit()
        return cur


def _query(sql: str, params: tuple = ()) -> list[sqlite3.Row]:
    with _lock:
        return _db().execute(sql, params).fetchall()


# ---------------------------------------------------------------------------
# Custom presets
# ---------------------------------------------------------------------------


def _preset_from_row(r: sqlite3.Row) -> CustomPreset:
    return CustomPreset(
        id=r["id"],
        drone_id=r["drone_id"],
        name=r["name"],
        pid=PIDConfig.model_validate_json(r["pid_json"]),
        rates=RatesConfig.model_validate_json(r["rates_json"]),
        camera_tilt_deg=r["camera_tilt_deg"],
        notes=r["notes"],
        created_at=r["created_at"],
    )


def list_presets(drone_id: str | None = None) -> list[CustomPreset]:
    if drone_id:
        rows = _query("SELECT * FROM custom_presets WHERE drone_id = ? ORDER BY created_at DESC", (drone_id,))
    else:
        rows = _query("SELECT * FROM custom_presets ORDER BY created_at DESC")
    return [_preset_from_row(r) for r in rows]


def create_preset(data: CustomPresetCreate) -> CustomPreset:
    preset = CustomPreset(id=_new_id("preset"), created_at=_now(), **data.model_dump())
    _execute(
        "INSERT INTO custom_presets (id, drone_id, name, pid_json, rates_json, camera_tilt_deg, notes, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            preset.id,
            preset.drone_id,
            preset.name,
            preset.pid.model_dump_json(),
            preset.rates.model_dump_json(),
            preset.camera_tilt_deg,
            preset.notes,
            preset.created_at,
        ),
    )
    return preset


def delete_preset(preset_id: str) -> bool:
    return _execute("DELETE FROM custom_presets WHERE id = ?", (preset_id,)).rowcount > 0


# ---------------------------------------------------------------------------
# Lap records
# ---------------------------------------------------------------------------


def _row_dict(r: sqlite3.Row) -> dict:
    """Column name -> value. ``sqlite3.Row`` iterates over values, so use its keys explicitly."""
    return {k: r[k] for k in r.keys()}  # noqa: SIM118


def _lap_from_row(r: sqlite3.Row) -> LapRecord:
    return LapRecord(**_row_dict(r))


def list_laps(env_id: str | None = None, drone_id: str | None = None, limit: int = 50) -> list[LapRecord]:
    clauses, params = [], []
    if env_id:
        clauses.append("env_id = ?")
        params.append(env_id)
    if drone_id:
        clauses.append("drone_id = ?")
        params.append(drone_id)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = _query(
        f"SELECT * FROM lap_records {where} ORDER BY lap_time_s ASC, created_at ASC LIMIT ?",
        (*params, int(limit)),
    )
    return [_lap_from_row(r) for r in rows]


def create_lap(data: LapRecordCreate) -> LapRecord:
    lap = LapRecord(id=_new_id("lap"), created_at=_now(), **data.model_dump())
    _execute(
        "INSERT INTO lap_records (id, env_id, drone_id, pilot_name, lap_time_s, medal, input_device, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (lap.id, lap.env_id, lap.drone_id, lap.pilot_name, lap.lap_time_s, lap.medal, lap.input_device, lap.created_at),
    )
    return lap


# ---------------------------------------------------------------------------
# Challenge completions
# ---------------------------------------------------------------------------


def list_challenges(drone_id: str | None = None) -> list[ChallengeCompletion]:
    if drone_id:
        rows = _query("SELECT * FROM challenge_completions WHERE drone_id = ? ORDER BY completed_at DESC", (drone_id,))
    else:
        rows = _query("SELECT * FROM challenge_completions ORDER BY completed_at DESC")
    return [ChallengeCompletion(**_row_dict(r)) for r in rows]


def create_challenge(data: ChallengeCompletionCreate) -> ChallengeCompletion:
    rec = ChallengeCompletion(id=_new_id("chal"), completed_at=_now(), **data.model_dump())
    _execute(
        "INSERT INTO challenge_completions (id, challenge_id, drone_id, score, elapsed_s, completed_at) VALUES (?, ?, ?, ?, ?, ?)",
        (rec.id, rec.challenge_id, rec.drone_id, rec.score, rec.elapsed_s, rec.completed_at),
    )
    return rec


# ---------------------------------------------------------------------------
# Controller profiles
# ---------------------------------------------------------------------------


def _profile_from_row(r: sqlite3.Row) -> ControllerProfile:
    return ControllerProfile(
        id=r["id"],
        name=r["name"],
        device_type=r["device_type"],
        throttle_mode=r["throttle_mode"],
        stick_mode=r["stick_mode"],
        deadzone=r["deadzone"],
        rumble_enabled=bool(r["rumble_enabled"]),
        rumble_strength=r["rumble_strength"],
        invert_pitch=bool(r["invert_pitch"]),
        invert_roll=bool(r["invert_roll"]),
        invert_yaw=bool(r["invert_yaw"]),
        rates=RatesConfig.model_validate_json(r["rates_json"]),
        updated_at=r["updated_at"],
    )


def list_controller_profiles() -> list[ControllerProfile]:
    rows = _query("SELECT * FROM controller_profiles ORDER BY updated_at ASC")
    return [_profile_from_row(r) for r in rows]


def upsert_controller_profile(data: ControllerProfileCreate) -> ControllerProfile:
    """Create a profile, or update the existing one with the same name (keeps its id)."""
    with _lock:
        existing = _query("SELECT id FROM controller_profiles WHERE name = ?", (data.name,))
        profile = ControllerProfile(
            id=existing[0]["id"] if existing else _new_id("ctrl"),
            updated_at=_now(),
            **data.model_dump(),
        )
        _execute(
            "INSERT INTO controller_profiles (id, name, device_type, throttle_mode, stick_mode, deadzone, rumble_enabled, "
            "rumble_strength, invert_pitch, invert_roll, invert_yaw, rates_json, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET name=excluded.name, device_type=excluded.device_type, "
            "throttle_mode=excluded.throttle_mode, stick_mode=excluded.stick_mode, deadzone=excluded.deadzone, "
            "rumble_enabled=excluded.rumble_enabled, rumble_strength=excluded.rumble_strength, "
            "invert_pitch=excluded.invert_pitch, invert_roll=excluded.invert_roll, invert_yaw=excluded.invert_yaw, "
            "rates_json=excluded.rates_json, updated_at=excluded.updated_at",
            (
                profile.id,
                profile.name,
                profile.device_type,
                profile.throttle_mode,
                profile.stick_mode,
                profile.deadzone,
                int(profile.rumble_enabled),
                profile.rumble_strength,
                int(profile.invert_pitch),
                int(profile.invert_roll),
                int(profile.invert_yaw),
                profile.rates.model_dump_json(),
                profile.updated_at,
            ),
        )
        return profile


def delete_controller_profile(profile_id: str) -> bool:
    return _execute("DELETE FROM controller_profiles WHERE id = ?", (profile_id,)).rowcount > 0


# ---------------------------------------------------------------------------
# Blackbox sessions
# ---------------------------------------------------------------------------

SUMMARY_COLUMNS = (
    "id, drone_id, env_id, label, sample_rate_hz, sample_count, duration_s, peak_noise_hz, max_g_force, created_at"
)


def _summary_from_row(r: sqlite3.Row) -> BlackboxSessionSummary:
    return BlackboxSessionSummary(**{k: r[k] for k in SUMMARY_COLUMNS.split(", ")})


def list_blackbox_sessions(drone_id: str | None = None) -> list[BlackboxSessionSummary]:
    if drone_id:
        rows = _query(
            f"SELECT {SUMMARY_COLUMNS} FROM blackbox_sessions WHERE drone_id = ? ORDER BY created_at DESC", (drone_id,)
        )
    else:
        rows = _query(f"SELECT {SUMMARY_COLUMNS} FROM blackbox_sessions ORDER BY created_at DESC")
    return [_summary_from_row(r) for r in rows]


def get_blackbox_session(session_id: str) -> BlackboxSessionDetail | None:
    rows = _query("SELECT * FROM blackbox_sessions WHERE id = ?", (session_id,))
    if not rows:
        return None
    r = rows[0]
    summary = _summary_from_row(r)
    samples = [BlackboxSample.model_validate(s) for s in json.loads(r["samples_json"])]
    fft = BlackboxFFTResult.model_validate_json(r["fft_json"])
    return BlackboxSessionDetail(**summary.model_dump(), samples=samples, fft=fft)


def create_blackbox_session(data: BlackboxSessionCreate) -> BlackboxSessionDetail:
    """Analyse (Hann-windowed FFT + tracking KPIs) and persist a recorded flight."""
    fft = analyze_blackbox(data.samples, data.sample_rate_hz)
    detail = BlackboxSessionDetail(
        id=_new_id("bb"),
        drone_id=data.drone_id,
        env_id=data.env_id,
        label=data.label,
        sample_rate_hz=data.sample_rate_hz,
        sample_count=len(data.samples),
        duration_s=fft.duration_s,
        peak_noise_hz=fft.peak_noise_hz,
        max_g_force=fft.max_g_force,
        created_at=_now(),
        samples=data.samples,
        fft=fft,
    )
    samples_json = json.dumps([s.model_dump() for s in data.samples], separators=(",", ":"))
    _execute(
        f"INSERT INTO blackbox_sessions ({SUMMARY_COLUMNS}, samples_json, fft_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            detail.id,
            detail.drone_id,
            detail.env_id,
            detail.label,
            detail.sample_rate_hz,
            detail.sample_count,
            detail.duration_s,
            detail.peak_noise_hz,
            detail.max_g_force,
            detail.created_at,
            samples_json,
            fft.model_dump_json(),
        ),
    )
    return detail


def delete_blackbox_session(session_id: str) -> bool:
    return _execute("DELETE FROM blackbox_sessions WHERE id = ?", (session_id,)).rowcount > 0


# ---------------------------------------------------------------------------
# Seed data (runs once per database file)
# ---------------------------------------------------------------------------


def _seed_if_needed() -> None:
    with _lock:
        if _query("SELECT value FROM meta WHERE key = 'seeded'"):
            return
        if not _query("SELECT id FROM controller_profiles LIMIT 1"):
            for profile in default_controller_profiles():
                upsert_controller_profile(profile)
        if not _query("SELECT id FROM blackbox_sessions LIMIT 1"):
            create_blackbox_session(sample_blackbox_session())
        _execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', ?)", (_now(),))


def default_controller_profiles() -> list[ControllerProfileCreate]:
    return [
        ControllerProfileCreate(
            name="PS5 DualSense — Smart Hover",
            device_type="dualsense",
            throttle_mode="smart_hover",
            stick_mode=2,
            deadzone=0.06,
            rumble_enabled=True,
            rumble_strength=0.7,
            rates=RatesConfig(center_dps=[180.0, 180.0, 160.0], max_dps=[640.0, 640.0, 500.0], expo=[0.55, 0.55, 0.45]),
        ),
        ControllerProfileCreate(
            name="Xbox One — Smart Hover",
            device_type="xbox",
            throttle_mode="smart_hover",
            stick_mode=2,
            deadzone=0.08,
            rumble_enabled=True,
            rumble_strength=0.6,
            rates=RatesConfig(center_dps=[170.0, 170.0, 150.0], max_dps=[620.0, 620.0, 480.0], expo=[0.58, 0.58, 0.48]),
        ),
    ]


def _smoothstep(t: float, t0: float, t1: float) -> float:
    if t <= t0:
        return 0.0
    if t >= t1:
        return 1.0
    x = (t - t0) / (t1 - t0)
    return x * x * (3.0 - 2.0 * x)


def _pulse(t: float, t0: float, t1: float, ramp: float = 0.08) -> float:
    return _smoothstep(t, t0, t0 + ramp) * (1.0 - _smoothstep(t, t1 - ramp, t1))


def sample_blackbox_session() -> BlackboxSessionCreate:
    """Deterministic 10 s, 60 Hz demo log of a 5" pack: roll flip, punch-out, power loop and a
    throttle-chop dive with propwash oscillation (~18 Hz) so the FFT has a clear story."""
    import numpy as np

    fs = 60.0
    n = 600
    dt = 1.0 / fs
    rng = np.random.default_rng(2024)
    alpha = 1.0 - math.exp(-dt / 0.022)  # 22 ms closed-loop lag
    gyro = np.zeros(3)
    iterm = np.zeros(3)
    prev_gyro = np.zeros(3)
    soc_drop = 0.0
    samples: list[BlackboxSample] = []
    for i in range(n):
        t = i * dt
        throttle = 0.22 + 0.66 * _pulse(t, 3.6, 4.5) + 0.30 * _pulse(t, 5.0, 6.3) - 0.17 * _pulse(t, 6.5, 7.4, 0.05)
        sp = np.array(
            [
                720.0 * _pulse(t, 2.0, 2.55, 0.06) - 180.0 * _pulse(t, 8.2, 8.8),
                -420.0 * _pulse(t, 5.0, 6.2, 0.1) + 90.0 * _pulse(t, 7.6, 8.0),
                60.0 * math.sin(0.7 * t) + 220.0 * _pulse(t, 8.9, 9.6),
            ]
        )
        propwash = 30.0 * _pulse(t, 6.6, 7.6, 0.05) * math.sin(2.0 * math.pi * 18.0 * t)
        noise = rng.normal(0.0, 3.0, 3)
        gyro = gyro + alpha * (sp - gyro)
        measured = gyro + noise + np.array([propwash, 0.8 * propwash, 0.2 * propwash])
        err = sp - measured
        p_term = 0.0014 * err
        iterm = np.clip(iterm + 0.00025 * err, -0.25, 0.25)
        d_term = -0.00002 * (measured - prev_gyro) / dt
        prev_gyro = measured
        mix = np.array([-1.0, -1.0, 1.0, 1.0]) * float(p_term[0]) + np.array([-1.0, 1.0, -1.0, 1.0]) * float(p_term[1])
        motors = np.clip(throttle + mix, 0.05, 1.0)
        current = 2.5 + 118.0 * float(np.mean(motors)) ** 1.6
        soc_drop += current * dt / 3600.0 / 1.3
        voltage = 6 * (4.15 - 0.55 * soc_drop) - 0.045 * current
        g_force = max(0.0, 1.0 + (throttle - 0.22) * 9.5 + 0.2 * rng.normal())
        samples.append(
            BlackboxSample(
                t_s=round(t, 4),
                setpoint_dps=[round(float(v), 2) for v in sp],
                gyro_dps=[round(float(v), 2) for v in measured],
                pid_p=[round(float(v), 5) for v in p_term],
                pid_i=[round(float(v), 5) for v in iterm],
                pid_d=[round(float(v), 5) for v in d_term],
                motor_norm=[round(float(v), 4) for v in motors],
                voltage=round(voltage, 3),
                current_a=round(current, 2),
                throttle=round(float(throttle), 4),
                g_force=round(g_force, 3),
            )
        )
    return BlackboxSessionCreate(
        drone_id="freestyle_5",
        env_id="bando_park",
        label="Demo — Bando Park freestyle pack (roll flip, punch-out, dive)",
        sample_rate_hz=fs,
        samples=samples,
    )


def row_count(table: str) -> int:
    """Small helper used by /api/health and tests."""
    if table not in {
        "custom_presets",
        "lap_records",
        "challenge_completions",
        "controller_profiles",
        "blackbox_sessions",
    }:
        raise ValueError(f"unknown table {table}")
    return int(_query(f"SELECT COUNT(*) AS n FROM {table}")[0]["n"])
