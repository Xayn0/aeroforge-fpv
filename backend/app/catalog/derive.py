"""Derive a self-consistent rigid-body + motor model from a drone's design targets.

The catalog does not contain measured motor/prop data. Instead each drone lists a few
top-level design targets (mass, thrust-to-weight ratio, KV, cell count, ...) and this module
solves for the simulator constants so that, by construction:

* ``4 * k_T * omega_max**2 == twr * m * g``  (full-pack static thrust matches the TWR target)
* ``hover_throttle_est`` follows the same idle-offset, linear-RPM motor model the simulator uses
* the drag coefficients let the drone reach ``max_speed_ms`` at roughly 75 deg of tilt

The inertia tensor uses a point-mass model for the motors plus a uniform plate for the body.
"""

from __future__ import annotations

import math

from app.catalog.schema import DesignInputs
from app.models import PhysicsParams

G = 9.80665
RPM_TO_RAD_S = 2.0 * math.pi / 60.0
FULL_CELL_V = 4.2

_PASSTHROUGH = (
    "controller_arch",
    "loop_hz",
    "gyro_noise_dps",
    "gyro_bias_dps",
    "mosfet_deadband",
    "ducted",
    "ground_effect_strength",
    "propwash_sensitivity",
    "camera_tilt_deg",
    "motor_efficiency",
    "angular_drag_coeffs",
)


def drag_coeffs(mass_kg: float, twr: float, max_speed_ms: float) -> list[float]:
    """Body-frame drag coefficients ``[cx, cy, cz]`` for ``F = -c v - 0.12 c v |v|``.

    Sized so that 95 % of full thrust balances drag at ``max_speed_ms``. Vertical (cy) drag is
    larger because the prop discs and frame plate face the flow when climbing or descending.
    """
    t_max = twr * mass_kg * G
    c_h = 0.95 * t_max / (max_speed_ms + 0.12 * max_speed_ms**2)
    return [round(c_h, 5), round(c_h * 1.9, 5), round(c_h * 0.85, 5)]


def hover_throttle(omega_max: float, omega_idle: float, twr: float, deadband: float = 0.0) -> float:
    """Throttle that produces ``m g`` with the simulator's linear-RPM motor map."""
    omega_hover = omega_max / math.sqrt(twr)
    u = (omega_hover - omega_idle) / (omega_max - omega_idle)
    return deadband + (1.0 - deadband) * u


def inertia_diag(mass_kg: float, motor_mass_frac: float, lx: float, lz: float, body_scale: float, half_diag: float):
    """``[Ixx, Iyy, Izz]`` in the body frame (X right, Y up, Z back)."""
    m_rot = motor_mass_frac * mass_kg
    m_body = mass_kg - m_rot
    b = body_scale * half_diag
    body_i = m_body * (b**2 + (0.35 * b) ** 2) / 12.0
    ixx = m_rot * lz**2 + body_i  # pitch axis
    izz = m_rot * lx**2 + body_i  # roll axis
    iyy = m_rot * (lx**2 + lz**2) + m_body * (2.0 * b**2) / 12.0  # yaw axis
    return [round(ixx, 7), round(iyy, 7), round(izz, 7)]


def derive_physics(d: DesignInputs) -> PhysicsParams:
    """Solve the simulator constants for one drone.

    ``motor_omega_max`` is the loaded prop speed on a full pack: ``KV * 4.2 V * cells * load_factor``.
    ``k_T`` is solved so the full-pack thrust-to-weight ratio equals ``twr``; ``k_Q = k_T * (C_Q/C_T) * D``
    (from the standard propeller coefficients ``T = C_T rho n^2 D^4`` and ``Q = C_Q rho n^2 D^5``).
    """
    rpm_max = d.motor_kv * FULL_CELL_V * d.cells * d.load_factor
    omega_max = rpm_max * RPM_TO_RAD_S
    kt = d.twr * d.mass_kg * G / (4.0 * omega_max**2)
    prop_d_m = d.prop_diam_in * 0.0254
    kq = kt * d.cq_ct * prop_d_m
    omega_idle = d.idle_frac * omega_max

    half_diag = d.wheelbase_mm / 2000.0
    lx = half_diag * math.cos(math.radians(d.arm_angle_deg))
    lz = half_diag * math.sin(math.radians(d.arm_angle_deg))

    return PhysicsParams(
        mass_kg=d.mass_kg,
        inertia_diag=inertia_diag(d.mass_kg, d.motor_mass_frac, lx, lz, d.body_scale, half_diag),
        arm_lx_m=round(lx, 5),
        arm_lz_m=round(lz, 5),
        prop_radius_m=round(prop_d_m / 2.0, 5),
        prop_pitch_in=d.prop_pitch_in,
        motor_kv=d.motor_kv,
        motor_kt_thrust=kt,
        motor_kq_torque=kq,
        motor_omega_idle=round(omega_idle, 2),
        motor_omega_max=round(omega_max, 2),
        motor_tau_s=d.motor_tau_s,
        drag_coeffs=drag_coeffs(d.mass_kg, d.twr, d.max_speed_ms),
        battery_cells=d.cells,
        battery_capacity_mah=d.capacity_mah,
        battery_internal_r_ohm=d.internal_r_ohm,
        battery_chemistry=d.chemistry,
        hover_throttle_est=round(hover_throttle(omega_max, omega_idle, d.twr, d.mosfet_deadband), 4),
        twr=d.twr,
        est_flight_time_min=d.flight_time_min,
        max_speed_ms=d.max_speed_ms,
        **{k: getattr(d, k) for k in _PASSTHROUGH},
    )
