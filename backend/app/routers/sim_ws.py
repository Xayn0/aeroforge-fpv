"""Live physics WebSocket ``/ws/sim``.

The server owns the authoritative ``SimulationSession``. A background loop steps the physics
at ~90 Hz with wall-clock ``dt`` (clamped to 50 ms); every client ``input`` message also steps
immediately so the reply carries that message's ``seq`` / ``echo_ts_ms`` for live RTT
measurement. The background loop only steps when no input-driven step happened within the
last tick, so the effective rate is ``max(input rate, 90 Hz)`` without double-stepping.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import time
from typing import Any, Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from app import db
from app.catalog_data import get_drone
from app.environments_data import ENVIRONMENTS
from app.models import (
    BlackboxSessionCreate,
    BlackboxSessionSummary,
    ControlInput,
    SimConfigMessage,
    SimPauseMessage,
    SimResetMessage,
    SimState,
)
from app.physics.simulator import BLACKBOX_SAMPLE_HZ, SimulationSession

logger = logging.getLogger(__name__)

router = APIRouter(tags=["simulation"])

SIM_HZ = 90.0
MAX_DT_S = 0.05
MIN_RECORD_SAMPLES = 8
RX_FAILSAFE_TIMEOUT_S = 0.35
DEFAULT_DRONE_ID = "freestyle_5"
DEFAULT_ENV_ID = "bando_park"
CONFIG_KEYS = ("wind_ms", "flight_mode", "battery_soc", "payload_kg", "camera_tilt_deg")


class SimConnection:
    def __init__(self, ws: WebSocket, drone_id: str, env_id: str) -> None:
        self.ws = ws
        self.drone = get_drone(drone_id) or get_drone(DEFAULT_DRONE_ID)
        self.env = ENVIRONMENTS.get(env_id) or ENVIRONMENTS[DEFAULT_ENV_ID]
        self.session = SimulationSession(self.drone, self.env)
        self.control = ControlInput()
        self.seq = 0
        self.echo_ts_ms = 0.0
        self.last_step = time.perf_counter()
        self.last_input_time = time.monotonic()
        self.paused = False
        self.last_saved_session_id: Optional[str] = None
        self._send_lock = asyncio.Lock()
        self._closed = False

    # ------------------------------------------------------------------ I/O --
    async def send(self, payload: dict[str, Any]) -> None:
        if self._closed:
            return
        async with self._send_lock:
            if self._closed:
                return
            try:
                await self.ws.send_json(payload)
            except (WebSocketDisconnect, RuntimeError):
                self._closed = True
                raise

    async def send_error(self, detail: str) -> None:
        try:
            await self.send({"type": "error", "detail": detail})
        except (WebSocketDisconnect, RuntimeError):
            self._closed = True

    def _recording(self) -> dict[str, Any]:
        status = self.session.recording_status()
        rec: dict[str, Any] = {
            "active": bool(status.get("active")),
            "sample_count": int(status.get("sample_count", 0)),
        }
        if self.last_saved_session_id:
            rec["session_id"] = self.last_saved_session_id
        return rec

    async def send_state(self, state: SimState) -> None:
        await self.send(
            {
                "type": "state",
                "seq": self.seq,
                "echo_ts_ms": self.echo_ts_ms,
                "hover_throttle": round(float(self.session.get_hover_throttle()), 4),
                "state": state.model_dump(),
                "recording": self._recording(),
            }
        )

    async def send_config_ack(self) -> None:
        await self.send(
            {
                "type": "config_ack",
                "drone_id": self.drone.id,
                "env_id": self.env.id,
                "pid": self.session.pid.model_dump(),
                "rates": self.session.rates.model_dump(),
                "flight_mode": self.session.flight_mode,
                "hover_throttle": round(float(self.session.get_hover_throttle()), 4),
            }
        )

    # -------------------------------------------------------------- physics --
    def step(self) -> SimState:
        now = time.perf_counter()
        if self.paused:
            self.last_step = now
            return self.session.get_state()
        dt = min(max(now - self.last_step, 0.0), MAX_DT_S)
        self.last_step = now
        if dt < 1e-4:
            return self.session.get_state()
        return self.session.step(self.control, dt)

    def _apply_rx_failsafe_if_needed(self) -> None:
        if (
            self.control.arm
            and not self.paused
            and (time.monotonic() - self.last_input_time) > RX_FAILSAFE_TIMEOUT_S
        ):
            self.control = self.control.model_copy(
                update={
                    "arm": False,
                    "throttle": 0.0,
                    "roll": 0.0,
                    "pitch": 0.0,
                    "yaw": 0.0,
                }
            )

    async def physics_loop(self) -> None:
        period = 1.0 / SIM_HZ
        while not self._closed:
            try:
                if self.paused:
                    await asyncio.sleep(period)
                    self.last_step = time.perf_counter()
                    continue
                wait = period - (time.perf_counter() - self.last_step)
                await asyncio.sleep(max(wait, 0.001))
                if self._closed:
                    break
                if self.paused:
                    self.last_step = time.perf_counter()
                    continue
                self._apply_rx_failsafe_if_needed()
                if time.perf_counter() - self.last_step >= period * 0.95:
                    await self.send_state(self.step())
            except asyncio.CancelledError:
                raise
            except (WebSocketDisconnect, RuntimeError):
                self._closed = True
                break
            except Exception as exc:
                logger.exception("Unhandled error in physics_loop")
                await self.send_error(f"Physics loop error: {exc}")
                await asyncio.sleep(period)

    # ------------------------------------------------------------- handlers --
    async def handle(self, msg: dict[str, Any]) -> None:
        kind = msg.get("type")
        if kind == "input":
            await self.on_input(msg)
        elif kind == "config":
            await self.on_config(msg)
        elif kind == "reset":
            await self.on_reset(msg)
        elif kind == "pause":
            await self.on_pause(msg)
        elif kind == "record":
            await self.on_record(msg)
        else:
            await self.send_error(f"Unknown message type '{kind}'")

    async def on_input(self, msg: dict[str, Any]) -> None:
        self.control = ControlInput.model_validate(msg.get("control") or {})
        self.seq = int(msg.get("seq", self.seq))
        ts_ms = float(msg.get("timestamp_ms", 0.0))
        if not math.isfinite(ts_ms):
            raise ValueError("timestamp_ms must be finite")
        self.echo_ts_ms = ts_ms
        self.last_input_time = time.monotonic()
        await self.send_state(self.step())

    async def on_pause(self, msg: dict[str, Any]) -> None:
        req = SimPauseMessage.model_validate(msg)
        self.paused = req.paused
        self.last_step = time.perf_counter()
        if not self.paused:
            self.last_input_time = time.monotonic()
        await self.send_state(self.session.get_state())

    async def on_config(self, msg: dict[str, Any]) -> None:
        cfg = SimConfigMessage.model_validate(msg)
        drone = None
        if cfg.drone_id is not None:
            drone = get_drone(cfg.drone_id)
            if drone is None:
                await self.send_error(f"Unknown drone_id '{cfg.drone_id}'")
                return
        if cfg.env_id is not None and cfg.env_id not in ENVIRONMENTS:
            await self.send_error(f"Unknown env_id '{cfg.env_id}'")
            return

        drone_switched = cfg.drone_id is not None and cfg.drone_id != self.session.drone.id
        env_switched = cfg.env_id is not None and cfg.env_id != self.session.env.id

        updates: dict[str, Any] = {}
        for k in CONFIG_KEYS:
            val = getattr(cfg, k)
            if val is not None:
                updates[k] = val

        if drone_switched:
            assert drone is not None
            self.drone = drone
            self.session.switch_drone(drone, pid=cfg.pid, rates=cfg.rates)
        else:
            if cfg.pid is not None:
                updates["pid"] = cfg.pid
            if cfg.rates is not None:
                updates["rates"] = cfg.rates

        if env_switched:
            assert cfg.env_id is not None
            self.env = ENVIRONMENTS[cfg.env_id]
            self.session.switch_environment(self.env, wind_ms=updates.pop("wind_ms", None))

        if updates:
            self.session.update_config(**updates)
        if "flight_mode" in updates:
            self.control = self.control.model_copy(update={"flight_mode": updates["flight_mode"]})
        if drone_switched or env_switched:
            self.control = self.control.model_copy(update={"arm": False, "throttle": 0.0})
            self.last_step = time.perf_counter()

        await self.send_config_ack()
        await self.send_state(self.session.get_state())

    async def on_reset(self, msg: dict[str, Any]) -> None:
        req = SimResetMessage.model_validate(msg)
        state = self.session.reset(
            position=req.position,
            yaw_rad=req.yaw_rad,
            fresh_battery=req.fresh_battery,
        )
        self.control = self.control.model_copy(update={"arm": False, "throttle": 0.0})
        self.last_step = time.perf_counter()
        await self.send_state(state)

    async def on_record(self, msg: dict[str, Any]) -> None:
        action = msg.get("action")
        if action == "start":
            self.last_saved_session_id = None
            self.session.start_recording(msg.get("label") or f"{self.drone.name} @ {self.env.name}")
            await self.send_state(self.session.get_state())
        elif action == "stop":
            label, samples = self.session.stop_recording()
            if len(samples) < MIN_RECORD_SAMPLES:
                await self.send_error(f"Recording too short ({len(samples)} samples); fly a little longer before stopping")
                return
            span = samples[-1].t_s - samples[0].t_s
            rate = (len(samples) - 1) / span if span > 0 else BLACKBOX_SAMPLE_HZ
            rate = max(10.0, min(2000.0, rate))
            try:
                create = BlackboxSessionCreate(
                    drone_id=self.drone.id,
                    env_id=self.env.id,
                    label=msg.get("label") or label,
                    sample_rate_hz=round(rate, 3),
                    samples=samples,
                )
                detail = await asyncio.to_thread(db.create_blackbox_session, create)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("Failed to save blackbox recording")
                await self.send_error(f"Failed to save recording: {exc}")
                return
            self.last_saved_session_id = detail.id
            summary = BlackboxSessionSummary(**detail.model_dump(exclude={"samples", "fft"}))
            await self.send({"type": "record_saved", "session": summary.model_dump()})
        else:
            await self.send_error(f"record.action must be 'start' or 'stop', got '{action}'")


@router.websocket("/ws/sim")
async def sim_ws(ws: WebSocket, drone_id: str = DEFAULT_DRONE_ID, env_id: str = DEFAULT_ENV_ID) -> None:
    await ws.accept()
    conn = SimConnection(ws, drone_id, env_id)
    try:
        if get_drone(drone_id) is None:
            await conn.send_error(f"Unknown drone_id '{drone_id}', using '{conn.drone.id}'")
        if env_id not in ENVIRONMENTS:
            await conn.send_error(f"Unknown env_id '{env_id}', using '{conn.env.id}'")
        await conn.send_config_ack()
        await conn.send_state(conn.session.get_state())
    except (WebSocketDisconnect, RuntimeError):
        conn._closed = True
        return

    loop_task = asyncio.create_task(conn.physics_loop())
    try:
        while not conn._closed:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
                if not isinstance(msg, dict):
                    raise ValueError("message must be a JSON object")
                await conn.handle(msg)
            except (WebSocketDisconnect, RuntimeError):
                conn._closed = True
                break
            except (ValueError, ValidationError, TypeError, KeyError) as exc:
                await conn.send_error(str(exc))
    except (WebSocketDisconnect, RuntimeError):
        conn._closed = True
    finally:
        conn._closed = True
        loop_task.cancel()
        try:
            await loop_task
        except (asyncio.CancelledError, WebSocketDisconnect, RuntimeError):
            pass
