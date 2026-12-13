"""Firmware text generated from a drone's default tune.

* NanoBuzz: an Arduino sketch rendered from ``data/firmware/nanobuzz_fc.ino.tmpl``. It compiles
  for ``arduino:avr:nano`` but has not been flown on real hardware.
* Brushless builds: a Betaflight 4.5 style CLI ``diff all``. It is generated here, not exported
  from a flight controller, so check every line against your own board before pasting it.
"""

from __future__ import annotations

from functools import cache
from pathlib import Path

from app.models import AxisPID, DroneSpec

INO_TEMPLATE_PATH = Path(__file__).resolve().parent / "data" / "firmware" / "nanobuzz_fc.ino.tmpl"


@cache
def _ino_template() -> str:
    return INO_TEMPLATE_PATH.read_text(encoding="utf-8")


def _fmt(x: float) -> str:
    return f"{x:.3f}".rstrip("0").rstrip(".") if x != int(x) else f"{int(x)}.0"


def render_ino(drone: DroneSpec) -> str:
    pid, rates, phys = drone.default_pid, drone.default_rates, drone.physics

    def gains(a: AxisPID) -> str:
        return ", ".join(f"{_fmt(v)}f" for v in (a.p, a.i, a.d, a.ff))

    repl = {
        "@@ROLL@@": gains(pid.roll),
        "@@PITCH@@": gains(pid.pitch),
        "@@YAW@@": gains(pid.yaw),
        "@@RC@@": ", ".join(f"{_fmt(v)}f" for v in rates.center_dps),
        "@@RM@@": ", ".join(f"{_fmt(v)}f" for v in rates.max_dps),
        "@@RE@@": ", ".join(f"{_fmt(v)}f" for v in rates.expo),
        "@@AG@@": _fmt(pid.angle_gain),
        "@@AL@@": _fmt(pid.angle_limit_deg),
        "@@DLPF@@": _fmt(pid.d_lpf_hz),
        "@@TPA@@": _fmt(pid.tpa_rate),
        "@@TPABP@@": _fmt(pid.tpa_breakpoint),
        "@@DB@@": _fmt(phys.mosfet_deadband),
    }
    out = _ino_template()
    for k, v in repl.items():
        out = out.replace(k, v)
    return out


def render_betaflight_cli(
    drone: DroneSpec,
    *,
    mcu_line: str,
    board_name: str,
    manufacturer_id: str,
    features: list[str],
    serial: list[str],
    aux: list[str],
    master: list[str],
    profile_extra: list[str],
    rate_extra: list[str],
) -> str:
    """Render an authentic Betaflight 4.5 ``diff all`` from the drone's default tune."""
    pid, rates, phys = drone.default_pid, drone.default_rates, drone.physics
    master_keys = {line.split("=", 1)[0].strip() for line in master if line.strip().startswith("set ") and "=" in line}
    default_master = [
        "set gyro_lpf1_static_hz = 0",
        "set gyro_lpf2_static_hz = 500",
        "set dyn_notch_count = 2",
        "set dyn_notch_q = 500",
        "set dyn_notch_min_hz = 100",
        "set rpm_filter_harmonics = 3",
        "set dshot_bidir = ON",
        "set motor_pwm_protocol = DSHOT600",
        f"set vbat_min_cell_voltage = {330 if phys.battery_chemistry == 'lipo' else 280}",
        f"set vbat_warning_cell_voltage = {350 if phys.battery_chemistry == 'lipo' else 310}",
        f"set dterm_lpf1_static_hz = {int(pid.d_lpf_hz)}",
        f"set dterm_lpf1_dyn_min_hz = {int(pid.d_lpf_hz)}",
        f"set dterm_lpf1_dyn_max_hz = {int(pid.d_lpf_hz * 1.6)}",
    ]
    merged_master = [line for line in default_master if line.split("=", 1)[0].strip() not in master_keys] + list(master)
    lines = [
        "# diff all",
        "",
        "# version",
        f"# Betaflight / {mcu_line} 4.5.1 Nov 10 2024 / 10:40:46 (77d01ba3b) MSP API: 1.46",
        f"# AeroForge FPV reference tune for {drone.name}",
        "",
        "# start the command batch",
        "batch start",
        "",
        "# reset configuration to default settings",
        "defaults nosave",
        "",
        f"board_name {board_name}",
        f"manufacturer_id {manufacturer_id}",
        "mcu_id 0034003b3431511832363537",
        "signature ",
        "",
        f"# name: {drone.id.upper()[:16]}",
        f"set craft_name = {drone.id.upper()[:16]}",
        "",
        "# feature",
        *[f"feature {f}" for f in features],
        "",
        "# beacon",
        "beacon RX_LOST",
        "beacon RX_SET",
        "",
        "# serial",
        *serial,
        "",
        "# aux",
        *aux,
        "",
        "# master",
        *merged_master,
        "",
        "profile 0",
        "",
        "# profile 0",
        "set profile_name = AEROFORGE",
        f"set p_pitch = {int(pid.pitch.p)}",
        f"set i_pitch = {int(pid.pitch.i)}",
        f"set d_pitch = {int(pid.pitch.d)}",
        f"set f_pitch = {int(pid.pitch.ff)}",
        f"set p_roll = {int(pid.roll.p)}",
        f"set i_roll = {int(pid.roll.i)}",
        f"set d_roll = {int(pid.roll.d)}",
        f"set f_roll = {int(pid.roll.ff)}",
        f"set p_yaw = {int(pid.yaw.p)}",
        f"set i_yaw = {int(pid.yaw.i)}",
        f"set d_yaw = {int(pid.yaw.d)}",
        f"set f_yaw = {int(pid.yaw.ff)}",
        f"set d_min_roll = {int(pid.roll.d * 0.75)}",
        f"set d_min_pitch = {int(pid.pitch.d * 0.75)}",
        f"set angle_p_gain = {int(pid.angle_gain * 10)}",
        f"set angle_limit = {int(pid.angle_limit_deg)}",
        f"set tpa_rate = {int(pid.tpa_rate * 100)}",
        f"set tpa_breakpoint = {int(1000 + pid.tpa_breakpoint * 1000)}",
        *profile_extra,
        "",
        "rateprofile 0",
        "",
        "# rateprofile 0",
        "set rateprofile_name = AEROFORGE",
        "set rates_type = ACTUAL",
        f"set roll_rc_rate = {int(rates.center_dps[0] / 10)}",
        f"set pitch_rc_rate = {int(rates.center_dps[1] / 10)}",
        f"set yaw_rc_rate = {int(rates.center_dps[2] / 10)}",
        f"set roll_expo = {round(rates.expo[0] * 100)}",
        f"set pitch_expo = {round(rates.expo[1] * 100)}",
        f"set yaw_expo = {round(rates.expo[2] * 100)}",
        f"set roll_srate = {int(rates.max_dps[0] / 10)}",
        f"set pitch_srate = {int(rates.max_dps[1] / 10)}",
        f"set yaw_srate = {int(rates.max_dps[2] / 10)}",
        *rate_extra,
        "",
        "# end the command batch",
        "batch end",
        "",
        "# save configuration",
        "save",
        "",
    ]
    return "\n".join(lines)
