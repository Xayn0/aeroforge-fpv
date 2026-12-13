"""Physics checks against closed-form results.

Each test isolates one part of the model (rigid body, propulsion, battery, controller) and
compares the numerical result with an analytic solution, so a sign error or a wrong factor in
the equations shows up as a failing number rather than as "the drone feels odd".
"""

from __future__ import annotations

import math

import numpy as np
import pytest

from app.analysis.control_lab import compute_step_response
from app.catalog import catalog
from app.environments_data import ENVIRONMENTS
from app.models import AxisPID, ControlInput, PIDConfig, StepResponseRequest
from app.physics.flight_controller import betaflight_actual_rate
from app.physics.propulsion import (
    GRAVITY_MS2,
    PropulsionSystem,
    compute_motor_wrenches,
    ground_effect_factor,
    solve_battery_load,
)
from app.physics.rigid_body import GRAVITY_WORLD, RigidBodyState, quat_to_rotmat, rk4_step
from app.physics.simulator import SimulationSession

DRONES = catalog().drones
ALL_IDS = list(DRONES)
ZERO3 = np.zeros(3)


def _state(q=(0.0, 0.0, 0.0, 1.0), omega=(0.0, 0.0, 0.0), vel=(0.0, 0.0, 0.0), pos=(0.0, 50.0, 0.0)) -> RigidBodyState:
    return RigidBodyState(
        position=np.array(pos, dtype=float),
        velocity=np.array(vel, dtype=float),
        quaternion=np.array(q, dtype=float),
        angular_velocity=np.array(omega, dtype=float),
        acceleration=np.zeros(3),
        drag_force_world=np.zeros(3),
    )


def _integrate(state, *, thrust=0.0, torque=ZERO3, mass=1.0, inertia=(1.0, 1.0, 1.0), drag=ZERO3, dt=1e-3, t=1.0):
    inertia = np.asarray(inertia, dtype=float)
    for _ in range(round(t / dt)):
        state = rk4_step(
            state, thrust, np.asarray(torque, float), ZERO3, mass, inertia, np.asarray(drag, float), ZERO3, dt
        )
    return state


# ---------------------------------------------------------------------------
# Rigid body
# ---------------------------------------------------------------------------


def test_free_fall_matches_kinematics():
    """No thrust, no drag: y(t) = y0 - g t^2 / 2 and v(t) = -g t (RK4 is exact for this)."""
    s = _integrate(_state(), t=2.0)
    g = -GRAVITY_WORLD[1]
    assert s.position[1] == pytest.approx(50.0 - 0.5 * g * 2.0**2, abs=1e-9)
    assert s.velocity[1] == pytest.approx(-g * 2.0, abs=1e-9)
    assert np.allclose(s.position[[0, 2]], 0.0)


def test_terminal_velocity_matches_drag_balance():
    """Falling level with drag F = -c v - 0.12 c v|v| settles where drag equals weight."""
    m, cy = 0.6, 0.35
    s = _integrate(_state(pos=(0, 1e4, 0)), mass=m, drag=(0.1, cy, 0.1), dt=2e-3, t=30.0)
    # c v + 0.12 c v^2 = m g  ->  v = (-c + sqrt(c^2 + 4 * 0.12 c m g)) / (2 * 0.12 c)
    a, b, c = 0.12 * cy, cy, -m * GRAVITY_MS2
    v_t = (-b + math.sqrt(b * b - 4 * a * c)) / (2 * a)
    assert -s.velocity[1] == pytest.approx(v_t, rel=1e-4)


def test_tilted_hover_thrust_gives_g_tan_theta_horizontal_acceleration():
    """Thrust m g / cos(theta) on a body pitched by theta: no vertical, g tan(theta) horizontal acceleration."""
    theta = math.radians(30.0)
    q = (math.sin(-theta / 2), 0.0, 0.0, math.cos(-theta / 2))  # nose down (rotation about -X_b)
    m = 0.8
    s = _integrate(_state(q=q), thrust=m * GRAVITY_MS2 / math.cos(theta), mass=m, t=0.5)
    acc = s.velocity / 0.5
    assert acc[1] == pytest.approx(0.0, abs=1e-9)
    assert acc[2] == pytest.approx(-GRAVITY_MS2 * math.tan(theta), rel=1e-9)  # forward is -Z


def test_constant_yaw_torque_spins_up_linearly():
    """omega_y(t) = tau / I_yy * t and yaw angle = tau t^2 / (2 I_yy) with no angular drag."""
    i_yy, tau, t = 2.5e-3, 1e-3, 0.8
    s = _integrate(_state(), torque=(0.0, tau, 0.0), inertia=(1e-3, i_yy, 1e-3), t=t)
    assert s.angular_velocity[1] == pytest.approx(tau / i_yy * t, rel=1e-9)
    yaw = 2.0 * math.atan2(s.quaternion[1], s.quaternion[3])
    assert yaw == pytest.approx(tau * t * t / (2 * i_yy), rel=1e-6)


def test_torque_free_tumble_conserves_energy_and_angular_momentum():
    """Euler's equations without torque: rotational KE and |L| (world frame) are invariants."""
    inertia = np.array([1.2e-3, 2.6e-3, 1.5e-3])  # asymmetric body -> omega precesses
    s = _state(omega=(3.0, 0.4, -2.0))

    def invariants(st):
        w = st.angular_velocity
        ke = 0.5 * float(w @ (inertia * w))
        l_world = quat_to_rotmat(st.quaternion) @ (inertia * w)
        return ke, l_world

    ke0, l0 = invariants(s)
    s = _integrate(s, inertia=inertia, dt=5e-4, t=5.0)
    ke1, l1 = invariants(s)
    assert ke1 == pytest.approx(ke0, rel=1e-6)
    assert np.allclose(l1, l0, rtol=1e-5, atol=1e-9)
    assert not np.allclose(s.angular_velocity, (3.0, 0.4, -2.0))  # it did precess


# ---------------------------------------------------------------------------
# Propulsion and battery
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("drone_id", ALL_IDS)
def test_hover_motor_speed_produces_exactly_the_weight(drone_id):
    p = DRONES[drone_id].physics
    omega_h = math.sqrt(p.mass_kg * GRAVITY_MS2 / (4 * p.motor_kt_thrust))
    thrust, _, torque = compute_motor_wrenches(np.full(4, omega_h), p)
    assert thrust.sum() == pytest.approx(p.mass_kg * GRAVITY_MS2, rel=1e-12)
    assert np.allclose(torque, 0.0, atol=1e-12)  # symmetric quad-X: no net roll, pitch or yaw torque


def test_yaw_torque_is_the_prop_drag_imbalance():
    """Speeding up the two CCW props by d_omega yields tau_y = -2 k_Q ((w + dw)^2 - w^2)."""
    p = DRONES["freestyle_5"].physics
    w, dw = 2000.0, 150.0
    omega = np.array([w, w + dw, w + dw, w])  # M1, M2 are the CCW motors
    _, q, torque = compute_motor_wrenches(omega, p)
    assert torque[1] == pytest.approx(-2 * p.motor_kq_torque * ((w + dw) ** 2 - w**2), rel=1e-12)
    assert torque[0] == pytest.approx(0.0, abs=1e-12) and torque[2] == pytest.approx(0.0, abs=1e-12)
    # Pilot yaw rate is -omega_y, so a negative tau_y is a yaw to the right: matches the mixer sign.
    assert q[1] > q[0]


def test_motor_lag_is_first_order():
    """omega(t) = omega_target (1 - exp(-t / tau)) for a step command (stiff battery, so no sag)."""
    base = DRONES["freestyle_5"].physics
    p = base.model_copy(update={"battery_internal_r_ohm": 1e-6})
    prop = PropulsionSystem(p)
    target = prop.max_omega_at_voltage()
    dt, t_end = 1e-3, 0.05
    for _ in range(round(t_end / dt)):
        out = prop.step(np.ones(4), armed=True, dt=dt, z_agl=10.0, vel_world=ZERO3, mass_kg=p.mass_kg)
    assert out.omega_rad_s[0] == pytest.approx(target * (1 - math.exp(-t_end / p.motor_tau_s)), rel=1e-3)


def test_battery_load_solution_satisfies_ohms_law_and_power():
    v_oc, r, p_req = 25.2, 0.045, 600.0
    v, i, p = solve_battery_load(v_oc, r, p_req, cells=6)
    assert v == pytest.approx(v_oc - i * r, rel=1e-12)
    assert p == pytest.approx(p_req, rel=1e-9)


def test_ground_effect_matches_cheeseman_bennett():
    """T_IGE / T_OGE = 1 / (1 - (R / 4z)^2) close to the ground, 1.0 above 4 R."""
    r = 0.065
    for z in (0.7 * r, 1.0 * r, 2.0 * r):
        assert ground_effect_factor(z, r) == pytest.approx(1 / (1 - (r / (4 * z)) ** 2), rel=1e-12)
    assert ground_effect_factor(4.0 * r, r) == 1.0


# ---------------------------------------------------------------------------
# Controller
# ---------------------------------------------------------------------------


def test_actual_rates_hit_center_and_max_rate():
    center, max_rate = 200.0, 670.0
    assert betaflight_actual_rate(1.0, center, max_rate, 0.5) == pytest.approx(max_rate)
    assert betaflight_actual_rate(-1.0, center, max_rate, 0.5) == pytest.approx(-max_rate)
    # Slope at the stick centre equals the centre sensitivity (deg/s per unit stick).
    eps = 1e-4
    assert betaflight_actual_rate(eps, center, max_rate, 0.5) / eps == pytest.approx(center, rel=1e-3)


def test_p_only_rate_loop_matches_first_order_solution():
    """With P only and a negligible motor lag the rate loop is first order:

    r' = b k_p (s - r) - d r  ->  r(t) = r_ss (1 - exp(-t / T)),  r_ss = b k_p s / (b k_p + d),  T = 1 / (b k_p + d)
    """
    from app.analysis.control_lab import _axis_plant_params
    from app.physics.flight_controller import pid_gains_si

    base = DRONES["freestyle_5"]
    drone = base.model_copy(update={"physics": base.physics.model_copy(update={"motor_tau_s": 1e-6})})
    pid = PIDConfig(roll=AxisPID(p=20, i=0, d=0), pitch=AxisPID(p=20, i=0, d=0), yaw=AxisPID(p=20, i=0, d=0))
    step = 200.0
    res = compute_step_response(
        drone, StepResponseRequest(drone_id=drone.id, axis="roll", pid=pid, step_dps=step, duration_s=0.5)
    )

    _, b, d = _axis_plant_params(drone.physics, "roll")
    kp = pid_gains_si(pid, 0)[0]
    lam = b * kp + d
    r_ss, tau = b * kp * step / lam, 1.0 / lam
    t = np.asarray(res.time_s)
    expected = r_ss * (1 - np.exp(-t / tau))
    # Forward-Euler at 1 kHz on a ~10 ms time constant: well under 2 % of the step.
    assert np.max(np.abs(np.asarray(res.response_dps) - expected)) < 0.02 * step


@pytest.mark.parametrize("drone_id", ALL_IDS)
def test_default_tune_rate_step_settles(drone_id):
    drone = DRONES[drone_id]
    res = compute_step_response(
        drone, StepResponseRequest(drone_id=drone_id, axis="roll", step_dps=300.0, duration_s=1.0)
    )
    # Stable and settled: the default tunes overshoot 10-35 % (feedforward kick), then settle within 2 %.
    assert res.overshoot_pct < 40.0
    assert res.settling_time_ms < 600.0
    assert res.steady_state_error_pct < 2.0


@pytest.mark.parametrize("drone_id", [i for i in ALL_IDS if DRONES[i].physics.controller_arch == "betaflight"])
def test_closed_loop_hover_holds_altitude(drone_id):
    """Full 6-DOF sim: armed in ANGLE mode at the computed hover throttle, the quad neither climbs nor sinks."""
    env = ENVIRONMENTS["bando_park"].model_copy(update={"default_wind_ms": [0.0, 0.0, 0.0]})
    sim = SimulationSession(DRONES[drone_id], env, wind_ms=[0.0, 0.0, 0.0])
    sim.reset(position=[0.0, 30.0, 0.0])
    hover = sim.get_hover_throttle()
    ctrl = ControlInput(throttle=hover, arm=True, flight_mode="angle")
    for _ in range(120):  # 2 s at 60 Hz to settle the motors and the I-term
        sim.step(ctrl, 1 / 60)
    y0 = sim.get_state().position[1]
    for _ in range(120):
        state = sim.step(ctrl, 1 / 60)
    assert abs(state.velocity[1]) < 0.25
    assert abs(state.position[1] - y0) < 0.5
    assert abs(state.euler_deg[0]) < 3.0 and abs(state.euler_deg[1]) < 3.0
    # Thrust balances weight (ground effect is 1.0 at 30 m).
    assert state.total_thrust_n == pytest.approx(DRONES[drone_id].physics.mass_kg * GRAVITY_MS2, rel=0.05)


def test_acro_roll_stick_tracks_the_rate_setpoint():
    """Full 6-DOF sim in ACRO: a held roll stick produces the Actual-rates setpoint as body rate."""
    drone = DRONES["freestyle_5"]
    env = ENVIRONMENTS["bando_park"]
    sim = SimulationSession(drone, env, wind_ms=[0.0, 0.0, 0.0])
    sim.reset(position=[0.0, 60.0, 0.0])
    hover = sim.get_hover_throttle()
    for _ in range(60):
        sim.step(ControlInput(throttle=hover, arm=True, flight_mode="acro"), 1 / 120)
    stick = 0.3
    for _ in range(36):  # 0.3 s
        state = sim.step(ControlInput(throttle=hover, roll=stick, arm=True, flight_mode="acro"), 1 / 120)
    r = drone.default_rates
    expected = betaflight_actual_rate(stick, r.center_dps[0], r.max_dps[0], r.expo[0])
    assert state.setpoint_dps[0] == pytest.approx(expected, rel=1e-6)
    # Measured roll rate (gyro includes a little noise) within 10 % of the setpoint.
    assert state.gyro_dps[0] == pytest.approx(expected, rel=0.10)
