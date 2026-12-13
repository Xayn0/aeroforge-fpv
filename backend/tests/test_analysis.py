from __future__ import annotations

import math

import pytest

from app.analysis.blackbox import analyze_blackbox
from app.analysis.control_lab import (
    compute_bode,
    compute_envelope,
    compute_step_response,
    compute_what_if,
)
from app.environments_data import ENVIRONMENTS
from app.models import (
    AxisPID,
    BlackboxSample,
    BodeRequest,
    ControlInput,
    PIDConfig,
    StepResponseRequest,
    WhatIfRequest,
)
from app.physics.simulator import SimulationSession
from tests.test_physics import make_drone_spec


def test_step_response_axes_and_damping_effect():
    drone = make_drone_spec("freestyle_5")

    for axis in ("roll", "pitch", "yaw"):
        res = compute_step_response(
            drone,
            StepResponseRequest(drone_id=drone.id, axis=axis, step_dps=200.0, duration_s=1.2),
        )
        assert res.drone_id == drone.id
        assert res.axis == axis
        assert len(res.time_s) == len(res.response_dps) == len(res.setpoint_dps)
        assert len(res.time_s) > 40
        assert res.rise_time_ms > 0.0
        assert res.rise_time_ms < 600.0
        assert res.steady_state_error_pct < 5.0

    # Higher D-term reduces overshoot compared to zero D-term
    pid_no_d = drone.default_pid.model_copy(deep=True)
    pid_no_d.roll = AxisPID(p=65.0, i=85.0, d=0.0, ff=0.0)
    pid_high_d = drone.default_pid.model_copy(deep=True)
    pid_high_d.roll = AxisPID(p=65.0, i=85.0, d=45.0, ff=0.0)

    r_no_d = compute_step_response(drone, StepResponseRequest(drone_id=drone.id, axis="roll", pid=pid_no_d))
    r_high_d = compute_step_response(drone, StepResponseRequest(drone_id=drone.id, axis="roll", pid=pid_high_d))
    assert r_high_d.overshoot_pct < r_no_d.overshoot_pct

    # Negative and zero steps handled cleanly
    r_neg = compute_step_response(drone, StepResponseRequest(drone_id=drone.id, axis="roll", step_dps=-200.0))
    assert r_neg.response_dps[-1] < -180.0
    r_zero = compute_step_response(drone, StepResponseRequest(drone_id=drone.id, axis="roll", step_dps=0.0))
    assert r_zero.overshoot_pct == 0.0


def test_bode_stability_margins_and_edge_cases():
    drone = make_drone_spec("freestyle_5")

    for axis in ("roll", "pitch", "yaw"):
        res = compute_bode(drone, BodeRequest(drone_id=drone.id, axis=axis))
        assert len(res.freq_hz) == len(res.mag_db) == len(res.phase_deg) == 160
        assert all(math.isfinite(v) for v in res.mag_db)
        assert all(math.isfinite(v) for v in res.phase_deg)
        assert res.crossover_hz is not None and res.crossover_hz > 0.5
        assert res.phase_margin_deg is not None and res.phase_margin_deg > 15.0
        assert res.gain_margin_db is not None and res.gain_margin_db > 1.0
        assert res.bandwidth_hz is not None and res.bandwidth_hz > 1.0

    # Arduino 250Hz loop delay reduces phase margin vs Betaflight on same airframe
    drone_ard = make_drone_spec(
        "freestyle_5",
        controller_arch="arduino_ymfc",
        loop_hz=250.0,
    )
    bode_bf = compute_bode(drone, BodeRequest(drone_id=drone.id, axis="roll"))
    bode_ard = compute_bode(drone_ard, BodeRequest(drone_id=drone_ard.id, axis="roll"))
    assert bode_bf.phase_margin_deg is not None and bode_ard.phase_margin_deg is not None
    assert bode_ard.phase_margin_deg < bode_bf.phase_margin_deg

    # Zero PID gains shouldn't crash or emit inf/nan
    zero_pid = PIDConfig(
        roll=AxisPID(p=0.0, i=0.0, d=0.0, ff=0.0),
        pitch=AxisPID(p=0.0, i=0.0, d=0.0, ff=0.0),
        yaw=AxisPID(p=0.0, i=0.0, d=0.0, ff=0.0),
    )
    bode_zero = compute_bode(drone, BodeRequest(drone_id=drone.id, axis="roll", pid=zero_pid))
    assert bode_zero.crossover_hz is None
    assert all(math.isfinite(v) for v in bode_zero.mag_db)


def test_envelope_sweeps_and_payload_effects():
    drone = make_drone_spec("freestyle_5")
    env_dry = compute_envelope(drone, payload_g=0.0)
    env_heavy = compute_envelope(drone, payload_g=350.0)

    assert env_dry.twr > 5.0
    assert 0.1 < env_dry.hover_throttle < 0.6
    assert env_dry.est_flight_time_min > 3.0
    assert env_dry.disc_loading_g_cm2 > 0.0

    # Adding payload lowers TWR, raises hover throttle/current, shortens flight time
    assert env_heavy.twr < env_dry.twr
    assert env_heavy.hover_throttle > env_dry.hover_throttle
    assert env_heavy.hover_current_a > env_dry.hover_current_a
    assert env_heavy.est_flight_time_min < env_dry.est_flight_time_min

    # Sweeps are physically monotonic
    assert env_dry.thrust_n_sweep[-1] > env_dry.thrust_n_sweep[0]
    assert env_dry.rpm_sweep[-1] > env_dry.rpm_sweep[0]
    assert env_dry.voltage_sag_sweep[0] > env_dry.voltage_sag_sweep[-1]
    assert env_dry.flight_time_min_sweep[0] >= env_dry.flight_time_min_sweep[-1]


def test_what_if_battery_prop_payload_and_warnings():
    # Start with a 4S drone so bumping to 6S triggers voltage rating warning
    drone_4s = make_drone_spec(
        "cinewhoop_3",
        mass_kg=0.28,
        arm_lx_m=0.052,
        arm_lz_m=0.052,
        prop_radius_m=0.0381,  # 3.0"
        motor_kt_thrust=2.8e-7,
        motor_kq_torque=4.2e-9,
        motor_omega_max=3600.0,
        battery_cells=4,
        battery_capacity_mah=850.0,
        battery_internal_r_ohm=0.045,
        ducted=True,
    )

    # 1. Voltage upgrade (4S -> 6S) boosts TWR and warns about 4S rating
    res_6s = compute_what_if(drone_4s, WhatIfRequest(drone_id=drone_4s.id, battery_cells=6))
    assert res_6s.delta_twr > 0.0
    assert res_6s.modified_physics.battery_cells == 6
    assert any("4S" in w or "Voltage" in w for w in res_6s.warnings)

    # 2. Extreme payload lowers TWR < 1.5 and warns
    res_heavy = compute_what_if(drone_4s, WhatIfRequest(drone_id=drone_4s.id, payload_g=950.0))
    assert res_heavy.modified.twr < 1.5
    assert any("TWR <" in w for w in res_heavy.warnings)

    # 3. Larger prop diameter scales thrust & checks frame clearance
    res_big_prop = compute_what_if(drone_4s, WhatIfRequest(drone_id=drone_4s.id, prop_diameter_in=5.0))
    assert res_big_prop.modified_physics.motor_kt_thrust > drone_4s.physics.motor_kt_thrust
    assert any("clearance" in w.lower() or "propeller" in w.lower() for w in res_big_prop.warnings)

    # 4. Li-Ion chemistry swap increases internal resistance and updates endurance
    res_liion = compute_what_if(
        drone_4s,
        WhatIfRequest(drone_id=drone_4s.id, battery_chemistry="liion", battery_capacity_mah=2500.0),
    )
    assert res_liion.modified_physics.battery_chemistry == "liion"
    assert res_liion.modified.est_flight_time_min > res_liion.baseline.est_flight_time_min


def test_blackbox_fft_peak_detection_and_sim_integration():
    # Pure 12 Hz gyro oscillation sampled at 60 Hz -> FFT detects ~12 Hz peak
    fs = 60.0
    n = 240
    samples = []
    for i in range(n):
        t = i / fs
        roll_gyro = 25.0 * math.sin(2.0 * math.pi * 12.0 * t)
        samples.append(
            BlackboxSample(
                t_s=t,
                setpoint_dps=[0.0, 10.0, 0.0],
                gyro_dps=[roll_gyro, 10.0, 0.0],
                pid_p=[0.0, 0.0, 0.0],
                pid_i=[0.0, 0.0, 0.0],
                pid_d=[0.0, 0.0, 0.0],
                motor_norm=[0.35, 0.35, 0.35, 0.35],
                voltage=23.4 - 0.002 * i,
                current_a=12.0 + 0.05 * i,
                throttle=0.35,
                g_force=1.0 + 0.01 * i,
            )
        )

    fft = analyze_blackbox(samples, sample_rate_hz=fs)
    assert fft.sample_count == n
    assert fft.peak_noise_hz == pytest.approx(12.0, abs=0.6)
    assert fft.tracking_rmse_dps[1] == pytest.approx(0.0, abs=1e-6)
    assert fft.tracking_rmse_dps[0] > 15.0
    assert fft.peak_current_a == pytest.approx(12.0 + 0.05 * (n - 1), abs=1e-2)
    assert fft.min_voltage == pytest.approx(23.4 - 0.002 * (n - 1), abs=1e-2)
    assert fft.max_g_force == pytest.approx(1.0 + 0.01 * (n - 1), abs=1e-2)

    # Edge cases: empty and single sample
    empty_fft = analyze_blackbox([])
    assert empty_fft.sample_count == 0
    assert empty_fft.freq_hz == []

    one_fft = analyze_blackbox([samples[0]])
    assert one_fft.sample_count == 1

    # End-to-end integration with SimulationSession
    drone = make_drone_spec("freestyle_5")
    sim = SimulationSession(drone, ENVIRONMENTS["bando_park"])
    sim.start_recording("Integration Test")
    hover_u = sim.get_hover_throttle()
    for i in range(90):
        roll_in = 0.25 if (i // 15) % 2 == 0 else -0.25
        sim.step(ControlInput(throttle=hover_u, roll=roll_in, arm=True, flight_mode="acro"), dt=1.0 / 60.0)
    _, rec_samples = sim.stop_recording()
    sim_fft = analyze_blackbox(rec_samples, sample_rate_hz=240.0)
    assert sim_fft.sample_count == 360
    assert sim_fft.duration_s > 1.0
    assert len(sim_fft.freq_hz) == len(sim_fft.gyro_roll_db)


def test_blackbox_240hz_and_uneven_timestamp_resampling():
    import numpy as np

    # 1. Uniform 240 Hz signal with 45 Hz dominant frequency (above old 30 Hz Nyquist!)
    fs = 240.0
    n = 480
    target_hz = 45.0
    uniform_samples = [
        BlackboxSample(
            t_s=i / fs,
            setpoint_dps=[0.0, 0.0, 0.0],
            gyro_dps=[30.0 * math.sin(2.0 * math.pi * target_hz * (i / fs)), 0.0, 0.0],
            pid_p=[0.0, 0.0, 0.0],
            pid_i=[0.0, 0.0, 0.0],
            pid_d=[0.0, 0.0, 0.0],
            motor_norm=[0.3, 0.3, 0.3, 0.3],
            voltage=23.0,
            current_a=15.0,
            throttle=0.3,
            g_force=1.0,
        )
        for i in range(n)
    ]
    fft_uniform = analyze_blackbox(uniform_samples, sample_rate_hz=fs)
    assert fft_uniform.peak_noise_hz == pytest.approx(target_hz, abs=0.7)

    # 2. Unevenly spaced timestamps (strong jitter) with 22 Hz dominant frequency
    rng = np.random.default_rng(123)
    dts = rng.uniform(0.002, 0.012, size=n - 1)
    times = np.concatenate([[0.0], np.cumsum(dts)])
    uneven_hz = 22.0
    uneven_samples = [
        BlackboxSample(
            t_s=float(t),
            setpoint_dps=[0.0, 0.0, 0.0],
            gyro_dps=[28.0 * math.sin(2.0 * math.pi * uneven_hz * float(t)), 0.0, 0.0],
            pid_p=[0.0, 0.0, 0.0],
            pid_i=[0.0, 0.0, 0.0],
            pid_d=[0.0, 0.0, 0.0],
            motor_norm=[0.3, 0.3, 0.3, 0.3],
            voltage=23.0,
            current_a=15.0,
            throttle=0.3,
            g_force=1.0,
        )
        for t in times
    ]
    fft_uneven = analyze_blackbox(uneven_samples, sample_rate_hz=60.0)
    assert fft_uneven.peak_noise_hz == pytest.approx(uneven_hz, abs=0.8)
