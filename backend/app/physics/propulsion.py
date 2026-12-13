from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from app.models import BatteryChemistry, PhysicsParams

GRAVITY_MS2 = 9.80665

# Piecewise OCV curves (SoC 0.0 -> 1.0) per cell
_LIPO_SOC = np.array([0.00, 0.05, 0.10, 0.20, 0.40, 0.60, 0.80, 0.90, 1.00], dtype=np.float64)
_LIPO_OCV = np.array([3.30, 3.48, 3.60, 3.70, 3.78, 3.85, 3.98, 4.08, 4.20], dtype=np.float64)

_LIION_SOC = np.array([0.00, 0.05, 0.10, 0.20, 0.40, 0.60, 0.80, 0.90, 1.00], dtype=np.float64)
_LIION_OCV = np.array([2.75, 2.90, 3.05, 3.25, 3.48, 3.68, 3.90, 4.04, 4.20], dtype=np.float64)


def ocv_per_cell(soc: float, chemistry: BatteryChemistry = "lipo") -> float:
    """Open-circuit voltage per cell (V) for LiPo or Li-Ion chemistry."""
    s = float(np.clip(soc, 0.0, 1.0))
    if chemistry == "liion":
        return float(np.interp(s, _LIION_SOC, _LIION_OCV))
    return float(np.interp(s, _LIPO_SOC, _LIPO_OCV))


def avionics_power_w(cells: int) -> float:
    """Baseline quiescent power draw of FC, RX, and VTX (Watts)."""
    return 1.0 + 0.55 * float(cells)


def solve_battery_load(
    v_oc: float,
    r_int: float,
    p_elec: float,
    cells: int,
) -> tuple[float, float, float]:
    """Solve V_term = V_oc - I * R_int and P_elec = V_term * I with cell floor.

    Returns:
        (v_term, current_a, actual_power_w)
    """
    v_min = float(cells) * 2.6
    v_oc_clamped = max(v_oc, v_min)
    r_eff = max(float(r_int), 1e-4)
    p_req = max(0.0, float(p_elec))

    disc = v_oc_clamped * v_oc_clamped - 4.0 * r_eff * p_req
    if disc >= 0.0:
        current_a = (v_oc_clamped - math.sqrt(disc)) / (2.0 * r_eff)
        v_term = v_oc_clamped - current_a * r_eff
    else:
        # Beyond maximum power transfer point -> clamp at minimum cell floor
        v_term = v_min
        current_a = max((v_oc_clamped - v_min) / r_eff, p_req / max(v_min, 1.0))

    if v_term < v_min:
        v_term = v_min
        # Preserve electrical power demand up to physical short-circuit bound
        i_at_vmin = p_req / max(v_min, 1.0)
        i_short = max((v_oc_clamped - v_min) / r_eff, i_at_vmin)
        current_a = min(i_at_vmin, i_short)

    current_a = max(0.0, float(current_a))
    actual_power_w = float(v_term * current_a)
    return float(v_term), current_a, actual_power_w


def ground_effect_factor(
    z_agl: float,
    prop_radius_m: float,
    strength: float = 1.0,
    ducted: bool = False,
) -> float:
    """Cheeseman-Bennett ground effect thrust multiplier smoothly blending to 1.0 above 4*R."""
    r = max(float(prop_radius_m), 1e-3)
    h = max(0.0, float(z_agl))
    if h >= 4.0 * r or strength <= 0.0:
        return 1.0

    h_eff = max(h, r * 0.6)
    ratio = r / (4.0 * h_eff)
    denom = max(0.58, 1.0 - ratio * ratio)
    raw_boost = (1.0 / denom) - 1.0

    # Smooth C1 fade to 1.0 between 2.5*R and 4.0*R
    if h <= 2.5 * r:
        fade = 1.0
    else:
        u = (h - 2.5 * r) / (1.5 * r)
        fade = 1.0 - (3.0 * u * u - 2.0 * u * u * u)

    duct_mult = 1.25 if ducted else 1.0
    return float(1.0 + raw_boost * float(strength) * duct_mult * fade)


def compute_motor_wrenches(
    omega_rad_s: np.ndarray,
    params: PhysicsParams,
    k_ge: float = 1.0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Compute per-motor thrusts, reaction torques, and total body torque [tau_x, tau_y, tau_z].

    Quad-X Props-In Layout (CONTRACT.md):
      M0 (RR): (+Lx, 0, +Lz), CW  (+Q around +Y)
      M1 (FR): (+Lx, 0, -Lz), CCW (-Q around +Y)
      M2 (RL): (-Lx, 0, +Lz), CCW (-Q around +Y)
      M3 (FL): (-Lx, 0, -Lz), CW  (+Q around +Y)

    Returns:
        (thrust_n[4], torque_q[4], body_torque[3])
    """
    omega_sq = omega_rad_s * omega_rad_s
    thrust_n = (params.motor_kt_thrust * float(k_ge)) * omega_sq
    torque_q = params.motor_kq_torque * omega_sq

    lx = params.arm_lx_m
    lz = params.arm_lz_m

    tau_x = lz * (thrust_n[1] + thrust_n[3] - thrust_n[0] - thrust_n[2])
    tau_y = torque_q[0] + torque_q[3] - torque_q[1] - torque_q[2]
    tau_z = lx * (thrust_n[0] + thrust_n[1] - thrust_n[2] - thrust_n[3])

    return thrust_n, torque_q, np.array([tau_x, tau_y, tau_z], dtype=np.float64)


@dataclass
class PropulsionOutput:
    omega_rad_s: np.ndarray
    motor_rpm: np.ndarray
    motor_norm: np.ndarray
    motor_thrust_n: np.ndarray
    total_thrust_n: float
    body_torque: np.ndarray
    propwash_torque: np.ndarray
    propwash_intensity: float
    ground_effect_factor: float
    battery_voltage: float
    battery_cell_voltage: float
    battery_soc: float
    current_a: float
    mah_used: float
    power_w: float


class PropulsionSystem:
    """Stateful 4-motor propulsion + LiPo/Li-Ion battery + ground-effect + propwash model."""

    def __init__(self, params: PhysicsParams, seed: int = 42) -> None:
        self.params = params
        self._rng = np.random.default_rng(seed)
        self.omega = np.zeros(4, dtype=np.float64)
        self.soc: float = 1.0
        self.mah_used: float = 0.0
        self.v_term: float = params.battery_cells * ocv_per_cell(1.0, params.battery_chemistry)
        self.current_a: float = 0.0
        self.power_w: float = 0.0
        self._propwash_phase: float = 0.0

    def reset(self, fresh_battery: bool = True, soc: float | None = None) -> None:
        self.omega.fill(0.0)
        if soc is not None:
            self.soc = float(np.clip(soc, 0.0, 1.0))
            self.mah_used = (1.0 - self.soc) * self.params.battery_capacity_mah
        elif fresh_battery:
            self.soc = 1.0
            self.mah_used = 0.0
        self.v_term = self.params.battery_cells * ocv_per_cell(self.soc, self.params.battery_chemistry)
        self.current_a = 0.0
        self.power_w = 0.0
        self._propwash_phase = 0.0

    def set_soc(self, soc: float) -> None:
        """Update battery state-of-charge and terminal voltage without resetting motor speeds."""
        self.soc = float(np.clip(soc, 0.0, 1.0))
        self.mah_used = (1.0 - self.soc) * self.params.battery_capacity_mah
        v_oc = self.params.battery_cells * ocv_per_cell(self.soc, self.params.battery_chemistry)
        if self.power_w > 0.0:
            self.v_term, self.current_a, self.power_w = solve_battery_load(
                v_oc=v_oc,
                r_int=self.params.battery_internal_r_ohm,
                p_elec=self.power_w,
                cells=self.params.battery_cells,
            )
        else:
            self.v_term = v_oc

    def set_params(self, params: PhysicsParams, reset_battery: bool = False) -> None:
        self.params = params
        if reset_battery:
            self.reset(fresh_battery=True)
        else:
            self.v_term = self.params.battery_cells * ocv_per_cell(self.soc, self.params.battery_chemistry)

    def max_omega_at_voltage(self, v_term: float | None = None) -> float:
        v = self.v_term if v_term is None else float(v_term)
        v_full = float(self.params.battery_cells) * 4.20
        scale = float(np.clip(v / max(v_full, 1.0), 0.50, 1.05))
        return self.params.motor_omega_max * scale

    def step(
        self,
        motor_cmd: np.ndarray,
        armed: bool,
        dt: float,
        z_agl: float,
        vel_world: np.ndarray,
        mass_kg: float,
    ) -> PropulsionOutput:
        p = self.params
        cmd = np.clip(np.asarray(motor_cmd, dtype=np.float64), 0.0, 1.0)

        # Brushed MOSFET deadband if configured (e.g. NanoBuzz Arduino)
        if p.mosfet_deadband > 0.0:
            db = p.mosfet_deadband
            cmd = np.where(cmd < db, 0.0, (cmd - db) / max(1.0 - db, 1e-4))

        omega_max_eff = self.max_omega_at_voltage(self.v_term)

        if armed and self.soc > 0.0:
            omega_idle_eff = min(p.motor_omega_idle, omega_max_eff * 0.4)
            omega_target = omega_idle_eff + cmd * max(0.0, omega_max_eff - omega_idle_eff)
            # If brushed MOSFET deadband cut a motor to 0 at zero stick, allow low spin-down
            if p.mosfet_deadband > 0.0:
                omega_target = np.where(cmd <= 0.0, omega_idle_eff * 0.4, omega_target)
        else:
            omega_target = np.zeros(4, dtype=np.float64)

        # Exact exponential integration of 1st-order motor lag tau_s
        tau = max(p.motor_tau_s, 1e-4)
        alpha = 1.0 - math.exp(-dt / tau)
        self.omega = self.omega + alpha * (omega_target - self.omega)
        self.omega = np.maximum(0.0, self.omega)

        k_ge = ground_effect_factor(
            z_agl=z_agl,
            prop_radius_m=p.prop_radius_m,
            strength=p.ground_effect_strength,
            ducted=p.ducted,
        )

        thrust_n, torque_q, body_torque = compute_motor_wrenches(self.omega, p, k_ge=k_ge)
        total_thrust = float(np.sum(thrust_n))
        motor_rpm = self.omega * (60.0 / (2.0 * math.pi))
        motor_norm = np.clip(self.omega / max(p.motor_omega_max, 1.0), 0.0, 1.0)

        # Electrical power & battery sag update
        p_shaft = float(np.sum(torque_q * self.omega))
        p_elec = (p_shaft / max(p.motor_efficiency, 0.1)) + avionics_power_w(p.battery_cells)
        v_oc = float(p.battery_cells) * ocv_per_cell(self.soc, p.battery_chemistry)
        self.v_term, self.current_a, self.power_w = solve_battery_load(
            v_oc=v_oc,
            r_int=p.battery_internal_r_ohm,
            p_elec=p_elec,
            cells=p.battery_cells,
        )

        # Update battery capacity & SoC
        d_mah = (self.current_a * dt / 3600.0) * 1000.0
        self.mah_used += d_mah
        self.soc = float(np.clip(self.soc - d_mah / max(p.battery_capacity_mah, 1.0), 0.0, 1.0))

        # Propwash vortex-ring oscillation when descending fast at low horizontal speed
        vel_y = float(vel_world[1])
        v_horiz = math.hypot(float(vel_world[0]), float(vel_world[2]))
        propwash_torque = np.zeros(3, dtype=np.float64)
        propwash_intensity = 0.0
        if armed and vel_y < -1.8:
            descent_fac = float(np.clip((-vel_y - 1.8) / 5.0, 0.0, 1.0))
            horiz_fac = math.exp(-((v_horiz / 4.5) ** 2))
            avg_norm = float(np.mean(motor_norm))
            propwash_intensity = float(np.clip(descent_fac * horiz_fac * (0.35 + 0.65 * avg_norm), 0.0, 1.0))

            if propwash_intensity > 1e-4 and p.propwash_sensitivity > 0.0:
                self._propwash_phase += dt * 2.0 * math.pi * (14.0 + 10.0 * propwash_intensity)
                # Unsteady multi-harmonic roll/pitch buffeting scaled by airframe moment arm
                torque_scale = (
                    0.16
                    * mass_kg
                    * GRAVITY_MS2
                    * max(p.arm_lx_m, p.arm_lz_m)
                    * propwash_intensity
                    * p.propwash_sensitivity
                )
                osc_pitch = math.sin(self._propwash_phase) + 0.45 * math.sin(1.73 * self._propwash_phase + 0.9)
                osc_roll = math.cos(1.27 * self._propwash_phase + 0.4) + 0.45 * math.sin(2.11 * self._propwash_phase)
                noise = self._rng.normal(0.0, 0.35, size=2)
                propwash_torque[0] = torque_scale * (osc_pitch + noise[0])
                propwash_torque[2] = torque_scale * (osc_roll + noise[1])
                propwash_torque[1] = 0.15 * torque_scale * math.sin(0.9 * self._propwash_phase)

        return PropulsionOutput(
            omega_rad_s=self.omega.copy(),
            motor_rpm=motor_rpm,
            motor_norm=motor_norm,
            motor_thrust_n=thrust_n,
            total_thrust_n=total_thrust,
            body_torque=body_torque,
            propwash_torque=propwash_torque,
            propwash_intensity=propwash_intensity,
            ground_effect_factor=k_ge,
            battery_voltage=self.v_term,
            battery_cell_voltage=self.v_term / float(p.battery_cells),
            battery_soc=self.soc,
            current_a=self.current_a,
            mah_used=self.mah_used,
            power_w=self.power_w,
        )
