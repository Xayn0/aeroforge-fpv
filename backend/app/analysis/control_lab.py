from __future__ import annotations

import math
from typing import Literal

import numpy as np
from scipy import signal

from app.models import (
    BodePlotResult,
    BodeRequest,
    DroneSpec,
    EnvelopeResult,
    PIDConfig,
    PhysicsParams,
    StepResponseRequest,
    StepResponseResult,
    WhatIfRequest,
    WhatIfResult,
)
from app.physics.flight_controller import pid_gains_si
from app.physics.propulsion import (
    GRAVITY_MS2,
    avionics_power_w,
    ocv_per_cell,
    solve_battery_load,
)


def _axis_plant_params(
    params: PhysicsParams,
    axis: Literal["roll", "pitch", "yaw"],
) -> tuple[int, float, float]:
    """Return (axis_idx, gain_dps2_per_cmd, aero_damping_rad_s) linearized around hover.

    Body inertia mapping (CONTRACT.md):
      roll  -> body Z -> inertia_diag[2], arm_lx_m
      pitch -> body X -> inertia_diag[0], arm_lz_m
      yaw   -> body Y -> inertia_diag[1], k_Q
    """
    omega_h = math.sqrt((params.mass_kg * GRAVITY_MS2) / max(4.0 * params.motor_kt_thrust, 1e-12))
    omega_h = min(omega_h, 0.95 * params.motor_omega_max)
    d_omega_span = max(params.motor_omega_max - params.motor_omega_idle, 1.0)

    if axis == "roll":
        axis_idx = 0
        body_idx = 2
        k_tau = 8.0 * params.arm_lx_m * params.motor_kt_thrust * omega_h * d_omega_span
    elif axis == "pitch":
        axis_idx = 1
        body_idx = 0
        k_tau = 8.0 * params.arm_lz_m * params.motor_kt_thrust * omega_h * d_omega_span
    else:
        axis_idx = 2
        body_idx = 1
        k_tau = 8.0 * params.motor_kq_torque * omega_h * d_omega_span

    j_axis = max(float(params.inertia_diag[body_idx]), 1e-8)
    b_dps2 = math.degrees(k_tau / j_axis)
    c_ang_eff = min(max(float(params.angular_drag_coeffs[body_idx]), 0.0), 1.5 * j_axis)
    d_aero = c_ang_eff / j_axis
    return axis_idx, b_dps2, d_aero


def compute_step_response(drone: DroneSpec, req: StepResponseRequest) -> StepResponseResult:
    """Simulate closed-loop single-axis rate step response with motor lag, PT1 D-LPF, and FF."""
    p = drone.physics
    pid = req.pid or drone.default_pid
    axis_idx, b_dps2, d_aero = _axis_plant_params(p, req.axis)
    kp, ki, kd, kff = pid_gains_si(pid, axis_idx)

    is_arduino = p.controller_arch == "arduino_ymfc"
    duration_s = float(np.clip(req.duration_s, 0.1, 10.0))
    step_dps = float(req.step_dps)

    # High-resolution deterministic simulation
    sim_hz = max(1000.0, float(p.loop_hz) * 2.0)
    dt = 1.0 / sim_hz
    n_steps = max(20, int(round(duration_s * sim_hz)))

    loop_period = (1.0 / max(float(p.loop_hz), 50.0)) if is_arduino else dt
    d_lpf_hz = min(float(pid.d_lpf_hz), 45.0) if is_arduino else float(pid.d_lpf_hz)
    tau_m = max(float(p.motor_tau_s), 1e-4)
    alpha_m = 1.0 - math.exp(-dt / tau_m)

    # State variables
    rate_dps = 0.0
    u_motor = 0.0
    u_cmd = 0.0
    i_state = 0.0
    d_filt = 0.0
    ff_filt = 0.0
    prev_rate = 0.0
    prev_sp = 0.0
    loop_accum = loop_period  # fire on first tick

    p_curr = 0.0
    i_curr = 0.0
    d_curr = 0.0

    # Smooth RC-packet edge (~4ms) for realistic feedforward response
    sp_tau = 0.004

    t_arr = np.zeros(n_steps + 1, dtype=np.float64)
    sp_arr = np.zeros(n_steps + 1, dtype=np.float64)
    resp_arr = np.zeros(n_steps + 1, dtype=np.float64)
    p_arr = np.zeros(n_steps + 1, dtype=np.float64)
    i_arr = np.zeros(n_steps + 1, dtype=np.float64)
    d_arr = np.zeros(n_steps + 1, dtype=np.float64)

    sp_smooth = 0.0
    for k in range(1, n_steps + 1):
        t = k * dt
        sp_target = step_dps
        sp_smooth += (1.0 - math.exp(-dt / sp_tau)) * (sp_target - sp_smooth)

        loop_accum += dt
        if loop_accum >= loop_period - 1e-12:
            eff_dt = loop_accum
            loop_accum = 0.0
            inv_dt = 1.0 / max(eff_dt, 1e-6)

            err = sp_target - rate_dps
            p_curr = kp * err

            sp_deriv = (sp_smooth - prev_sp) * inv_dt
            relax = max(0.0, 1.0 - abs(sp_deriv) / 8000.0)
            i_state = float(np.clip(i_state + ki * err * eff_dt * relax, -0.35, 0.35))
            i_curr = i_state

            rc_d = 1.0 / (2.0 * math.pi * max(d_lpf_hz, 1.0))
            alpha_d = eff_dt / (rc_d + eff_dt)
            d_raw = -(rate_dps - prev_rate) * inv_dt
            d_filt += alpha_d * (d_raw - d_filt)
            d_curr = kd * d_filt

            rc_ff = 1.0 / (2.0 * math.pi * 65.0)
            alpha_ff = eff_dt / (rc_ff + eff_dt)
            ff_filt += alpha_ff * (sp_deriv - ff_filt)
            ff_mult = 0.25 if is_arduino else 1.0
            ff_curr = float(np.clip(kff * ff_filt * ff_mult, -0.35, 0.35))

            cmd_limit = 0.55 if is_arduino else 0.75
            u_cmd = float(np.clip(p_curr + i_curr + d_curr + ff_curr, -cmd_limit, cmd_limit))
            if is_arduino:
                u_cmd = round(u_cmd * 255.0) / 255.0

            prev_rate = rate_dps
            prev_sp = sp_smooth

        # 1st-order motor lag + rigid body angular acceleration
        u_motor += alpha_m * (u_cmd - u_motor)
        rate_dot = b_dps2 * u_motor - d_aero * rate_dps
        rate_dps += rate_dot * dt

        t_arr[k] = t
        sp_arr[k] = sp_target
        resp_arr[k] = rate_dps
        p_arr[k] = p_curr
        i_arr[k] = i_curr
        d_arr[k] = d_curr

    # Compute classical step metrics
    abs_step = abs(step_dps)
    if abs_step < 1e-6:
        rise_time_ms = 0.0
        overshoot_pct = 0.0
        settling_time_ms = 0.0
        ss_err_pct = 0.0
    else:
        sign = 1.0 if step_dps >= 0.0 else -1.0
        norm_resp = (resp_arr * sign) / abs_step

        idx_10 = np.where(norm_resp >= 0.10)[0]
        idx_90 = np.where(norm_resp >= 0.90)[0]
        if len(idx_10) > 0 and len(idx_90) > 0 and idx_90[0] >= idx_10[0]:
            rise_time_ms = float((t_arr[idx_90[0]] - t_arr[idx_10[0]]) * 1000.0)
        else:
            rise_time_ms = float(duration_s * 1000.0)

        peak_val = float(np.max(norm_resp))
        overshoot_pct = max(0.0, (peak_val - 1.0) * 100.0)

        outside = np.where(np.abs(norm_resp - 1.0) > 0.02)[0]
        if len(outside) == 0:
            settling_time_ms = 0.0
        elif outside[-1] >= len(t_arr) - 1:
            settling_time_ms = float(duration_s * 1000.0)
        else:
            settling_time_ms = float(t_arr[outside[-1] + 1] * 1000.0)

        tail_start = max(1, int(0.90 * len(resp_arr)))
        ss_mean = float(np.mean(resp_arr[tail_start:]))
        ss_err_pct = abs(ss_mean - step_dps) / abs_step * 100.0

    # Downsample cleanly to <= 260 points for plotting
    stride = max(1, len(t_arr) // 250)
    idx = np.arange(0, len(t_arr), stride)
    if idx[-1] != len(t_arr) - 1:
        idx = np.append(idx, len(t_arr) - 1)

    return StepResponseResult(
        drone_id=drone.id,
        axis=req.axis,
        time_s=[round(float(x), 5) for x in t_arr[idx]],
        setpoint_dps=[round(float(x), 3) for x in sp_arr[idx]],
        response_dps=[round(float(x), 3) for x in resp_arr[idx]],
        p_term=[round(float(x), 5) for x in p_arr[idx]],
        i_term=[round(float(x), 5) for x in i_arr[idx]],
        d_term=[round(float(x), 5) for x in d_arr[idx]],
        rise_time_ms=round(rise_time_ms, 2),
        overshoot_pct=round(overshoot_pct, 2),
        settling_time_ms=round(settling_time_ms, 2),
        steady_state_error_pct=round(ss_err_pct, 2),
    )


def _first_downward_crossing(x: np.ndarray, y: np.ndarray, level: float) -> tuple[float | None, int]:
    """Find first downward crossing of y across `level`, returning interpolated x and index."""
    diff = y - level
    for i in range(len(diff) - 1):
        if diff[i] >= 0.0 and diff[i + 1] < 0.0:
            denom = diff[i] - diff[i + 1]
            frac = (diff[i] / denom) if abs(denom) > 1e-12 else 0.0
            x_cross = float(x[i] + frac * (x[i + 1] - x[i]))
            return x_cross, i
    return None, -1


def compute_bode(drone: DroneSpec, req: BodeRequest) -> BodePlotResult:
    """Compute open-loop Bode plot and stability margins using scipy.signal.TransferFunction."""
    p = drone.physics
    pid = req.pid or drone.default_pid
    axis_idx, b_dps2, d_aero = _axis_plant_params(p, req.axis)
    kp, ki, kd, _kff = pid_gains_si(pid, axis_idx)

    is_arduino = p.controller_arch == "arduino_ymfc"
    d_lpf_hz = min(float(pid.d_lpf_hz), 45.0) if is_arduino else float(pid.d_lpf_hz)
    w_d = 2.0 * math.pi * max(d_lpf_hz, 1.0)
    tau_m = max(float(p.motor_tau_s), 1e-4)

    # Effective digital loop + gyro filter transport delay (Pade 1,1)
    t_delay = 0.5 / max(float(p.loop_hz), 50.0) + (0.0025 if is_arduino else 0.0010)

    # Controller C(s) = kp + ki/s + kd*s/(s/w_d + 1)
    if ki <= 0.0 and kd <= 0.0:
        num_c = np.array([max(kp, 1e-12)], dtype=np.float64)
        den_c = np.array([1.0], dtype=np.float64)
    else:
        num_c = np.array([kp + kd * w_d, kp * w_d + ki, ki * w_d], dtype=np.float64)
        den_c = np.array([1.0, w_d, 0.0], dtype=np.float64)

    # Plant G(s) = B / ((tau_m * s + 1) * (s + d_aero)) * (1 - 0.5*Td*s)/(1 + 0.5*Td*s)
    num_g = np.polymul(np.array([b_dps2], dtype=np.float64), np.array([-0.5 * t_delay, 1.0], dtype=np.float64))
    den_g = np.polymul(
        np.polymul(np.array([tau_m, 1.0], dtype=np.float64), np.array([1.0, d_aero], dtype=np.float64)),
        np.array([0.5 * t_delay, 1.0], dtype=np.float64),
    )

    num_l = np.polymul(num_c, num_g)
    den_l = np.polymul(den_c, den_g)
    sys_open = signal.TransferFunction(num_l, den_l)

    # Closed-loop T(s) = L(s) / (1 + L(s))
    den_t = np.polyadd(den_l, num_l)
    sys_closed = signal.TransferFunction(num_l, den_t)

    # Plot grid (0.316 Hz -> 316 Hz)
    freq_plot = np.logspace(-0.5, 2.5, 160)
    w_plot = 2.0 * np.pi * freq_plot
    _, mag_plot, phase_plot = signal.bode(sys_open, w=w_plot)

    # Dense grid for accurate margin extraction
    freq_fine = np.logspace(-1.5, 3.0, 2000)
    w_fine = 2.0 * np.pi * freq_fine
    _, mag_fine, phase_fine = signal.bode(sys_open, w=w_fine)
    _, cl_mag_fine, _ = signal.bode(sys_closed, w=w_fine)

    # Gain crossover (|L(jw)| = 0 dB) & Phase margin
    crossover_hz: float | None = None
    phase_margin_deg: float | None = None
    f_gc, idx_gc = _first_downward_crossing(freq_fine, mag_fine, 0.0)
    if f_gc is not None and math.isfinite(f_gc):
        crossover_hz = round(f_gc, 3)
        ph_at_gc = float(np.interp(f_gc, freq_fine[idx_gc : idx_gc + 2], phase_fine[idx_gc : idx_gc + 2]))
        pm = 180.0 + ph_at_gc
        if math.isfinite(pm) and abs(pm) < 1e4:
            phase_margin_deg = round(pm, 2)

    # Phase crossover (angle(L(jw)) = -180 deg) & Gain margin
    gain_margin_db: float | None = None
    f_pc, idx_pc = _first_downward_crossing(freq_fine, phase_fine, -180.0)
    if f_pc is not None and math.isfinite(f_pc):
        mag_at_pc = float(np.interp(f_pc, freq_fine[idx_pc : idx_pc + 2], mag_fine[idx_pc : idx_pc + 2]))
        gm = -mag_at_pc
        if math.isfinite(gm) and abs(gm) < 1e4:
            gain_margin_db = round(gm, 2)

    # Closed-loop -3 dB bandwidth
    bandwidth_hz: float | None = None
    dc_db = float(cl_mag_fine[0]) if math.isfinite(float(cl_mag_fine[0])) else 0.0
    f_bw, _ = _first_downward_crossing(freq_fine, cl_mag_fine, dc_db - 3.0)
    if f_bw is not None and math.isfinite(f_bw):
        bandwidth_hz = round(f_bw, 3)

    # Ensure finite JSON-safe plot arrays
    mag_safe = np.clip(np.nan_to_num(mag_plot, nan=-120.0, posinf=120.0, neginf=-120.0), -120.0, 120.0)
    phase_safe = np.clip(np.nan_to_num(phase_plot, nan=-180.0, posinf=180.0, neginf=-360.0), -540.0, 180.0)

    return BodePlotResult(
        drone_id=drone.id,
        axis=req.axis,
        freq_hz=[round(float(x), 4) for x in freq_plot],
        mag_db=[round(float(x), 3) for x in mag_safe],
        phase_deg=[round(float(x), 3) for x in phase_safe],
        gain_margin_db=gain_margin_db,
        phase_margin_deg=phase_margin_deg,
        crossover_hz=crossover_hz,
        bandwidth_hz=bandwidth_hz,
    )


def _electrical_at_omega(
    params: PhysicsParams,
    omega_per_motor: float,
    soc: float,
) -> tuple[float, float, float]:
    """Return (v_term, current_a, power_w) for 4 motors spinning at omega_per_motor rad/s."""
    w = max(0.0, float(omega_per_motor))
    q_motor = params.motor_kq_torque * w * w
    p_shaft = 4.0 * q_motor * w
    p_elec = (p_shaft / max(params.motor_efficiency, 0.1)) + avionics_power_w(params.battery_cells)
    v_oc = float(params.battery_cells) * ocv_per_cell(soc, params.battery_chemistry)
    return solve_battery_load(
        v_oc=v_oc,
        r_int=params.battery_internal_r_ohm,
        p_elec=p_elec,
        cells=params.battery_cells,
    )


def _hover_metrics(params: PhysicsParams, total_mass_kg: float) -> tuple[float, float, float, float, float]:
    """Compute (twr, hover_throttle, hover_current_a, hover_power_w, est_flight_time_min)."""
    t_max = 4.0 * params.motor_kt_thrust * (params.motor_omega_max ** 2)
    weight_n = max(total_mass_kg, 1e-4) * GRAVITY_MS2
    twr = t_max / weight_n

    omega_h = math.sqrt(weight_n / max(4.0 * params.motor_kt_thrust, 1e-12))
    v_nom = float(params.battery_cells) * ocv_per_cell(0.55, params.battery_chemistry)
    v_full = float(params.battery_cells) * 4.20
    omega_max_nom = params.motor_omega_max * float(np.clip(v_nom / max(v_full, 1.0), 0.55, 1.0))
    omega_idle = min(params.motor_omega_idle, omega_max_nom * 0.4)

    if omega_h >= omega_max_nom:
        hover_throttle = 1.0
    else:
        hover_throttle = float(np.clip((omega_h - omega_idle) / max(omega_max_nom - omega_idle, 1.0), 0.0, 1.0))

    _, hover_current_a, hover_power_w = _electrical_at_omega(params, min(omega_h, params.motor_omega_max), soc=0.55)

    if twr < 1.0:
        est_flight_time_min = 0.0
    else:
        usable_frac = 0.88 if params.battery_chemistry == "liion" else 0.80
        usable_ah = (params.battery_capacity_mah / 1000.0) * usable_frac
        est_flight_time_min = (usable_ah / max(hover_current_a, 0.05)) * 60.0

    return twr, hover_throttle, hover_current_a, hover_power_w, est_flight_time_min


def compute_envelope(drone: DroneSpec, payload_g: float = 0.0) -> EnvelopeResult:
    """Compute hover performance, propulsion sweeps, battery sag curve, and payload-endurance curve."""
    p = drone.physics
    payload_kg = max(0.0, float(payload_g)) / 1000.0
    total_mass_kg = float(p.mass_kg) + payload_kg

    twr, hover_throttle, hover_current_a, hover_power_w, est_flight_time_min = _hover_metrics(p, total_mass_kg)

    # Disc loading (g / cm^2)
    disc_area_cm2 = 4.0 * math.pi * ((p.prop_radius_m * 100.0) ** 2)
    disc_loading_g_cm2 = (total_mass_kg * 1000.0) / max(disc_area_cm2, 1e-4)

    # 1. Throttle sweep (0% -> 100%)
    throttle_sweep = np.linspace(0.0, 1.0, 21)
    thrust_n_sweep: list[float] = []
    current_a_sweep: list[float] = []
    rpm_sweep: list[float] = []

    v_full = float(p.battery_cells) * 4.20
    for u in throttle_sweep:
        # 2-pass fixed-point solve for voltage sag at this throttle point (80% SoC nominal pack)
        v_est = float(p.battery_cells) * ocv_per_cell(0.80, p.battery_chemistry)
        omega = 0.0
        curr = 0.0
        for _ in range(3):
            v_scale = float(np.clip(v_est / max(v_full, 1.0), 0.50, 1.05))
            omega_max_eff = p.motor_omega_max * v_scale
            omega_idle_eff = min(p.motor_omega_idle, omega_max_eff * 0.4)
            omega = omega_idle_eff + float(u) * max(0.0, omega_max_eff - omega_idle_eff)
            v_est, curr, _ = _electrical_at_omega(p, omega, soc=0.80)
        thrust_n = 4.0 * p.motor_kt_thrust * (omega * omega)
        rpm = omega * (60.0 / (2.0 * math.pi))
        thrust_n_sweep.append(round(float(thrust_n), 4))
        current_a_sweep.append(round(float(curr), 3))
        rpm_sweep.append(round(float(rpm), 1))

    # 2. SoC -> Voltage sag curve under hover load (100% -> 0%)
    soc_pct_sweep = np.linspace(100.0, 0.0, 21)
    omega_h = min(
        math.sqrt((total_mass_kg * GRAVITY_MS2) / max(4.0 * p.motor_kt_thrust, 1e-12)),
        p.motor_omega_max,
    )
    voltage_sag_sweep: list[float] = []
    for soc_pct in soc_pct_sweep:
        v_term, _, _ = _electrical_at_omega(p, omega_h, soc=float(soc_pct) / 100.0)
        voltage_sag_sweep.append(round(float(v_term), 3))

    # 3. Payload -> Flight time sweep
    max_sweep_payload_g = max(100.0, round(p.mass_kg * 1000.0 * 1.5, -1))
    payload_g_sweep = np.linspace(0.0, max_sweep_payload_g, 15)
    flight_time_min_sweep: list[float] = []
    for pg in payload_g_sweep:
        _, _, _, _, ft_min = _hover_metrics(p, p.mass_kg + float(pg) / 1000.0)
        flight_time_min_sweep.append(round(float(ft_min), 2))

    return EnvelopeResult(
        drone_id=drone.id,
        total_mass_kg=round(total_mass_kg, 5),
        twr=round(float(twr), 3),
        hover_throttle=round(float(hover_throttle), 4),
        hover_current_a=round(float(hover_current_a), 3),
        hover_power_w=round(float(hover_power_w), 2),
        est_flight_time_min=round(float(est_flight_time_min), 2),
        disc_loading_g_cm2=round(float(disc_loading_g_cm2), 4),
        throttle_sweep=[round(float(x), 3) for x in throttle_sweep],
        thrust_n_sweep=thrust_n_sweep,
        current_a_sweep=current_a_sweep,
        rpm_sweep=rpm_sweep,
        soc_pct_sweep=[round(float(x), 1) for x in soc_pct_sweep],
        voltage_sag_sweep=voltage_sag_sweep,
        payload_g_sweep=[round(float(x), 1) for x in payload_g_sweep],
        flight_time_min_sweep=flight_time_min_sweep,
    )


def _estimate_battery_mass_kg(cells: int, capacity_mah: float, chemistry: str) -> float:
    """Approximate pack mass (kg) from Wh and specific energy (LiPo ~155 Wh/kg, Li-Ion ~210 Wh/kg)."""
    wh = float(cells) * 3.7 * (float(capacity_mah) / 1000.0)
    spec_energy = 210.0 if chemistry == "liion" else 155.0
    return wh / spec_energy


def compute_what_if(drone: DroneSpec, req: WhatIfRequest) -> WhatIfResult:
    """Recompute drone physics & flight envelope under battery, prop, and payload swaps."""
    baseline = compute_envelope(drone, payload_g=0.0)
    old_p = drone.physics
    new_p = old_p.model_copy(deep=True)
    warnings: list[str] = []

    old_cells = old_p.battery_cells
    old_cap = old_p.battery_capacity_mah
    old_chem = old_p.battery_chemistry
    old_diam_in = (old_p.prop_radius_m * 2.0) / 0.0254

    new_cells = req.battery_cells if req.battery_cells is not None else old_cells
    new_cap = req.battery_capacity_mah if req.battery_capacity_mah is not None else old_cap
    new_chem = req.battery_chemistry if req.battery_chemistry is not None else old_chem
    new_diam_in = req.prop_diameter_in if req.prop_diameter_in is not None else old_diam_in

    # Battery mass delta
    old_bat_kg = _estimate_battery_mass_kg(old_cells, old_cap, old_chem)
    new_bat_kg = _estimate_battery_mass_kg(new_cells, new_cap, new_chem)
    delta_bat_kg = new_bat_kg - old_bat_kg

    # Prop diameter scaling (T ~ D^4, Q ~ D^5, loaded motor RPM ~ D^-0.65)
    d_ratio = new_diam_in / max(old_diam_in, 0.1)
    v_ratio = float(new_cells) / max(float(old_cells), 1.0)

    new_p.battery_cells = new_cells
    new_p.battery_capacity_mah = float(new_cap)
    new_p.battery_chemistry = new_chem

    # Internal resistance scaling with cell count, capacity, and chemistry
    chem_r_old = 2.0 if old_chem == "liion" else 1.0
    chem_r_new = 2.0 if new_chem == "liion" else 1.0
    r_scale = (float(new_cells) / float(old_cells)) * (old_cap / max(float(new_cap), 1.0)) * (chem_r_new / chem_r_old)
    new_p.battery_internal_r_ohm = max(0.004, old_p.battery_internal_r_ohm * r_scale)

    # Prop & motor aerodynamic scaling
    new_p.prop_radius_m = (new_diam_in * 0.0254) / 2.0
    new_p.motor_kt_thrust = old_p.motor_kt_thrust * (d_ratio ** 4)
    new_p.motor_kq_torque = old_p.motor_kq_torque * (d_ratio ** 5)
    new_p.motor_omega_max = old_p.motor_omega_max * v_ratio * (d_ratio ** -0.65)
    new_p.motor_omega_idle = min(old_p.motor_omega_idle * v_ratio, new_p.motor_omega_max * 0.3)

    # Tiny prop mass change (~1.5% of dry airframe scaled by D^2.5)
    delta_prop_kg = 0.015 * old_p.mass_kg * ((d_ratio ** 2.5) - 1.0)
    new_mass_kg = max(old_p.mass_kg * 0.55, old_p.mass_kg + delta_bat_kg + delta_prop_kg)
    new_p.mass_kg = round(new_mass_kg, 5)

    # Inertia scaling with total mass (including payload) and prop/frame size
    payload_kg = max(0.0, float(req.payload_g)) / 1000.0
    mass_ratio = (new_mass_kg + payload_kg) / max(old_p.mass_kg, 1e-4)
    size_factor = 0.5 + 0.5 * (d_ratio ** 2)
    new_p.inertia_diag = [round(I * mass_ratio * size_factor, 8) for I in old_p.inertia_diag]

    # Build temporary modified DroneSpec to evaluate envelope
    mod_drone = drone.model_copy(
        update={
            "physics": new_p,
            "default_pid": req.pid if req.pid is not None else drone.default_pid,
        }
    )
    modified = compute_envelope(mod_drone, payload_g=req.payload_g)

    # Update summary estimates on modified_physics
    new_p.twr = modified.twr
    new_p.hover_throttle_est = modified.hover_throttle
    new_p.est_flight_time_min = modified.est_flight_time_min

    # Engineering warnings
    if new_cells > old_cells:
        warnings.append(
            f"Voltage ({new_cells}S / {new_cells * 4.2:.1f}V) exceeds stock {old_cells}S ESC & motor rating — risk of MOSFET or winding burnout."
        )
    if new_cells < old_cells and modified.twr < 1.8:
        warnings.append(
            f"Dropping from {old_cells}S to {new_cells}S reduces motor RPM and peak thrust significantly."
        )
    if modified.twr < 1.0:
        warnings.append("TWR < 1.0: drone cannot lift off under this configuration.")
    elif modified.twr < 1.5:
        warnings.append("TWR < 1.5: unsafe hover margin and insufficient recovery authority.")
    elif modified.twr < 2.0:
        warnings.append("TWR < 2.0: sluggish climb rate and limited agility margin.")

    if modified.hover_throttle > 0.72:
        warnings.append(
            f"Hover throttle ({modified.hover_throttle * 100:.0f}%) exceeds 72%: poor headroom for wind gusts and stabilization."
        )

    arm_half_span = min(old_p.arm_lx_m, old_p.arm_lz_m)
    if req.prop_diameter_in is not None and new_p.prop_radius_m > arm_half_span * 0.98:
        warnings.append(
            f'Propeller diameter ({new_diam_in:.1f}") exceeds frame arm clearance — risk of prop-to-prop or standoff strikes.'
        )

    if new_chem == "liion" and modified.current_a_sweep and max(modified.current_a_sweep) > 35.0:
        warnings.append(
            "Li-Ion chemistry has high internal resistance: expect heavy voltage sag under full-throttle punches."
        )

    if req.payload_g > old_p.mass_kg * 500.0:
        warnings.append(
            f"Payload ({req.payload_g:.0f}g) exceeds 50% of dry airframe mass — expect degraded agility and elevated motor heat."
        )

    return WhatIfResult(
        drone_id=drone.id,
        baseline=baseline,
        modified=modified,
        modified_physics=new_p,
        delta_twr=round(modified.twr - baseline.twr, 3),
        delta_flight_time_min=round(modified.est_flight_time_min - baseline.est_flight_time_min, 2),
        delta_hover_throttle=round(modified.hover_throttle - baseline.hover_throttle, 4),
        warnings=warnings,
    )
