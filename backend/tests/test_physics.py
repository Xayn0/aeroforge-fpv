from __future__ import annotations

import math

import numpy as np
import pytest

from app.environments_data import ENVIRONMENTS, ground_height_at
from app.models import (
    AxisPID,
    ControlInput,
    DroneSpec,
    PcbSpec,
    PhysicsParams,
    PIDConfig,
    RatesConfig,
)
from app.physics.flight_controller import (
    FlightController,
    betaflight_actual_rate,
    body_omega_to_pilot_dps,
    mix_quad_x,
)
from app.physics.propulsion import (
    PropulsionSystem,
    compute_motor_wrenches,
    ground_effect_factor,
    ocv_per_cell,
)
from app.physics.rigid_body import (
    RigidBodyState,
    quat_to_pilot_euler_deg,
    quat_to_rotmat,
    rk4_step,
)
from app.physics.simulator import SimulationSession


def make_drone_spec(
    drone_id: str = "freestyle_5",
    controller_arch: str | None = None,
    battery_chemistry: str | None = None,
    ducted: bool | None = None,
    **physics_overrides,
) -> DroneSpec:
    """Create realistic self-contained DroneSpec fixtures without external catalog coupling."""
    if drone_id == "nanobuzz_arduino":
        phys_kwargs = dict(
            mass_kg=0.044,
            inertia_diag=[2.8e-5, 4.9e-5, 2.8e-5],
            arm_lx_m=0.036,
            arm_lz_m=0.036,
            prop_radius_m=0.0275,
            prop_pitch_in=1.5,
            motor_kv=14000.0,
            motor_kt_thrust=1.8e-8,
            motor_kq_torque=2.1e-10,
            motor_omega_idle=450.0,
            motor_omega_max=3600.0,
            motor_tau_s=0.045,
            motor_efficiency=0.58,
            drag_coeffs=[0.025, 0.04, 0.025],
            angular_drag_coeffs=[0.00004, 0.00003, 0.00004],
            battery_cells=1,
            battery_capacity_mah=500.0,
            battery_internal_r_ohm=0.14,
            battery_chemistry="lipo",
            controller_arch="arduino_ymfc",
            loop_hz=250.0,
            gyro_noise_dps=3.5,
            gyro_bias_dps=1.2,
            mosfet_deadband=0.06,
            ducted=False,
            ground_effect_strength=1.0,
            propwash_sensitivity=0.45,
            camera_tilt_deg=10.0,
            hover_throttle_est=0.65,
            twr=2.15,
            est_flight_time_min=4.5,
            max_speed_ms=11.0,
        )
        default_pid = PIDConfig(
            roll=AxisPID(p=38.0, i=55.0, d=24.0, ff=0.0),
            pitch=AxisPID(p=38.0, i=55.0, d=24.0, ff=0.0),
            yaw=AxisPID(p=42.0, i=60.0, d=0.0, ff=0.0),
            angle_gain=4.5,
            angle_limit_deg=40.0,
            d_lpf_hz=42.0,
        )
    else:
        phys_kwargs = dict(
            mass_kg=0.65,
            inertia_diag=[0.0032, 0.0056, 0.0032],
            arm_lx_m=0.082,
            arm_lz_m=0.082,
            prop_radius_m=0.0635,
            prop_pitch_in=4.3,
            motor_kv=1950.0,
            motor_kt_thrust=1.15e-6,
            motor_kq_torque=2.1e-8,
            motor_omega_idle=350.0,
            motor_omega_max=3400.0,
            motor_tau_s=0.022,
            motor_efficiency=0.74,
            drag_coeffs=[0.12, 0.18, 0.12],
            angular_drag_coeffs=[0.002, 0.001, 0.002],
            battery_cells=6,
            battery_capacity_mah=1300.0,
            battery_internal_r_ohm=0.036,
            battery_chemistry=battery_chemistry or "lipo",
            controller_arch=controller_arch or "betaflight",
            loop_hz=480.0,
            gyro_noise_dps=0.9,
            gyro_bias_dps=0.0,
            mosfet_deadband=0.0,
            ducted=ducted if ducted is not None else False,
            ground_effect_strength=1.0,
            propwash_sensitivity=0.35,
            camera_tilt_deg=25.0,
            hover_throttle_est=0.30,
            twr=8.3,
            est_flight_time_min=6.0,
            max_speed_ms=42.0,
        )
        default_pid = PIDConfig(
            roll=AxisPID(p=46.0, i=85.0, d=32.0, ff=95.0),
            pitch=AxisPID(p=48.0, i=88.0, d=34.0, ff=95.0),
            yaw=AxisPID(p=45.0, i=90.0, d=0.0, ff=40.0),
            angle_gain=5.5,
            angle_limit_deg=55.0,
            d_lpf_hz=110.0,
        )

    if controller_arch is not None:
        phys_kwargs["controller_arch"] = controller_arch
    if battery_chemistry is not None:
        phys_kwargs["battery_chemistry"] = battery_chemistry
    if ducted is not None:
        phys_kwargs["ducted"] = ducted
    phys_kwargs.update(physics_overrides)
    physics = PhysicsParams(**phys_kwargs)

    return DroneSpec(
        id=drone_id,
        name=f"Fixture {drone_id}",
        tagline="Test fixture drone",
        category="diy_arduino" if drone_id == "nanobuzz_arduino" else "freestyle",
        difficulty="beginner" if drone_id == "nanobuzz_arduino" else "advanced",
        price_usd=39.0 if drone_id == "nanobuzz_arduino" else 385.0,
        auw_g=physics.mass_kg * 1000.0,
        wheelbase_mm=round(math.hypot(physics.arm_lx_m, physics.arm_lz_m) * 2000.0, 1),
        prop_size_label='5.0"' if drone_id != "nanobuzz_arduino" else '2.2"',
        description="Unit test fixture",
        flight_feel_summary="Crisp test fixture",
        visual_accent="#38bdf8",
        radar_scores={
            "speed": 80,
            "agility": 85,
            "stability": 75,
            "efficiency": 70,
            "cost_value": 80,
            "simplicity": 60,
        },
        physics=physics,
        default_pid=default_pid,
        default_rates=RatesConfig(),
        bom=[],
        wiring_nodes=[],
        wiring_edges=[],
        pcb=PcbSpec(
            board_name="Test FC",
            board_dims_mm=[36.0, 36.0],
            mounting_pattern_mm="30.5x30.5",
            layers=4,
            copper_oz=2.0,
            summary="Test",
            schematic_notes=[],
            pads=[],
            traces=[],
            open_source_url="https://example.com",
        ),
        assembly_steps=[],
        patterns=[],
        resources=[],
        firmware_filename="test.cli",
        firmware_language="cli",
    )


def test_coordinate_frame_and_quaternion_conventions():
    q_id = np.array([0.0, 0.0, 0.0, 1.0])
    R_id = quat_to_rotmat(q_id)
    assert np.allclose(R_id, np.eye(3))

    # Positive wx (nose UP) -> pilot_pitch_dps > 0, positive roll/yaw signs match CONTRACT.md
    pilot_dps = body_omega_to_pilot_dps(np.array([math.radians(30.0), math.radians(-45.0), math.radians(-60.0)]))
    assert pilot_dps[0] == pytest.approx(60.0, abs=1e-6)  # roll right
    assert pilot_dps[1] == pytest.approx(30.0, abs=1e-6)  # pitch nose up
    assert pilot_dps[2] == pytest.approx(45.0, abs=1e-6)  # yaw right

    # Roll RIGHT (rotation -20 deg around +Z_b) -> pilot euler roll_deg = +20
    ang = math.radians(-20.0)
    q_roll_right = np.array([0.0, 0.0, math.sin(ang / 2.0), math.cos(ang / 2.0)])
    euler = quat_to_pilot_euler_deg(q_roll_right)
    assert euler[0] == pytest.approx(20.0, abs=1e-4)
    assert euler[1] == pytest.approx(0.0, abs=1e-4)
    # Thrust along +Y_b tilts toward +X_w (right)
    thrust_w = quat_to_rotmat(q_roll_right) @ np.array([0.0, 1.0, 0.0])
    assert thrust_w[0] > 0.3

    # Pitch NOSE DOWN (rotation -25 deg around +X_b) -> pilot euler pitch_deg = -25
    ang_p = math.radians(-25.0)
    q_nose_down = np.array([math.sin(ang_p / 2.0), 0.0, 0.0, math.cos(ang_p / 2.0)])
    euler_p = quat_to_pilot_euler_deg(q_nose_down)
    assert euler_p[1] == pytest.approx(-25.0, abs=1e-4)
    # Thrust along +Y_b tilts toward -Z_w (forward)
    thrust_fwd = quat_to_rotmat(q_nose_down) @ np.array([0.0, 1.0, 0.0])
    assert thrust_fwd[2] < -0.4


def test_quad_x_motor_torque_signs_and_mixer():
    drone = make_drone_spec()
    p = drone.physics

    # Front motors (M1, M3) spin faster -> nose UP (+tau_x)
    _, _, tau_front = compute_motor_wrenches(np.array([1000.0, 1500.0, 1000.0, 1500.0]), p)
    assert tau_front[0] > 0.0
    assert tau_front[1] == pytest.approx(0.0, abs=1e-9)
    assert tau_front[2] == pytest.approx(0.0, abs=1e-9)

    # CW motors (M0, M3) spin faster -> yaw LEFT (+tau_y)
    _, _, tau_cw = compute_motor_wrenches(np.array([1500.0, 1000.0, 1000.0, 1500.0]), p)
    assert tau_cw[1] > 0.0
    assert tau_cw[0] == pytest.approx(0.0, abs=1e-9)
    assert tau_cw[2] == pytest.approx(0.0, abs=1e-9)

    # Right motors (M0, M1) spin faster -> roll LEFT (+tau_z)
    _, _, tau_right = compute_motor_wrenches(np.array([1500.0, 1500.0, 1000.0, 1000.0]), p)
    assert tau_right[2] > 0.0
    assert tau_right[0] == pytest.approx(0.0, abs=1e-9)
    assert tau_right[1] == pytest.approx(0.0, abs=1e-9)

    # Mixer signs: roll_cmd > 0 increases left motors (M2, M3) -> negative tau_z -> rolls RIGHT
    u_roll_right = mix_quad_x(throttle=0.5, roll_cmd=0.1, pitch_cmd=0.0, yaw_cmd=0.0, airmode=True)
    assert u_roll_right[2] > u_roll_right[0]
    assert u_roll_right[3] > u_roll_right[1]

    # AirMode desaturation preserves full roll differential at zero throttle
    u_air = mix_quad_x(throttle=0.0, roll_cmd=0.2, pitch_cmd=0.0, yaw_cmd=0.0, airmode=True)
    assert u_air.min() == pytest.approx(0.0, abs=1e-9)
    assert (u_air[2] - u_air[0]) == pytest.approx(0.4, abs=1e-9)


def test_betaflight_actual_rates_exact_formula():
    center, max_r, expo = 180.0, 670.0, 0.52
    assert betaflight_actual_rate(0.0, center, max_r, expo) == 0.0
    assert betaflight_actual_rate(1.0, center, max_r, expo) == pytest.approx(max_r, abs=1e-9)
    assert betaflight_actual_rate(-1.0, center, max_r, expo) == pytest.approx(-max_r, abs=1e-9)

    # Odd symmetry
    assert betaflight_actual_rate(-0.45, center, max_r, expo) == pytest.approx(
        -betaflight_actual_rate(0.45, center, max_r, expo), abs=1e-9
    )
    # Initial slope near 0 equals center sensitivity
    eps = 1e-4
    slope = betaflight_actual_rate(eps, center, max_r, expo) / eps
    assert slope == pytest.approx(center, rel=1e-2)
    # Higher expo gives gentler mid-stick rate
    mid_low_expo = betaflight_actual_rate(0.5, center, max_r, 0.1)
    mid_high_expo = betaflight_actual_rate(0.5, center, max_r, 0.8)
    assert mid_high_expo < mid_low_expo


def test_lipo_vs_liion_battery_sag_and_rpm_scaling():
    # LiPo vs Li-Ion OCV characteristics
    assert ocv_per_cell(1.0, "lipo") == pytest.approx(4.20, abs=1e-4)
    assert ocv_per_cell(1.0, "liion") == pytest.approx(4.20, abs=1e-4)
    assert ocv_per_cell(0.0, "lipo") == pytest.approx(3.30, abs=1e-4)
    assert ocv_per_cell(0.0, "liion") == pytest.approx(2.75, abs=1e-4)
    assert ocv_per_cell(0.3, "liion") < ocv_per_cell(0.3, "lipo")

    drone = make_drone_spec()
    prop = PropulsionSystem(drone.physics)

    # Run full throttle on fresh battery -> voltage sags below OCV, SoC drops, mah_used rises
    v_oc_start = drone.physics.battery_cells * 4.20
    out_full = None
    for _ in range(250):
        out_full = prop.step(np.ones(4), armed=True, dt=0.002, z_agl=5.0, vel_world=np.zeros(3), mass_kg=0.65)
    assert out_full is not None
    assert out_full.battery_voltage < v_oc_start
    assert out_full.battery_voltage >= drone.physics.battery_cells * 2.6
    assert out_full.current_a > 5.0
    assert out_full.mah_used > 0.0
    assert out_full.battery_soc < 1.0

    # Lower SoC -> lower terminal voltage -> lower achievable max RPM
    omega_fresh = prop.max_omega_at_voltage(drone.physics.battery_cells * 4.15)
    omega_low = prop.max_omega_at_voltage(drone.physics.battery_cells * 3.45)
    assert omega_low < omega_fresh


def test_ground_effect_and_propwash():
    r = 0.0635
    k_near = ground_effect_factor(0.04, r, strength=1.0, ducted=False)
    k_mid = ground_effect_factor(2.0 * r, r, strength=1.0, ducted=False)
    k_far = ground_effect_factor(4.1 * r, r, strength=1.0, ducted=False)
    k_ducted = ground_effect_factor(0.04, r, strength=1.0, ducted=True)

    assert k_near > k_mid > 1.0
    assert k_far == pytest.approx(1.0, abs=1e-9)
    assert k_ducted > k_near

    drone = make_drone_spec()
    prop = PropulsionSystem(drone.physics)
    # Spin motors up first
    for _ in range(80):
        prop.step(np.full(4, 0.35), armed=True, dt=0.002, z_agl=10.0, vel_world=np.zeros(3), mass_kg=0.65)

    # Fast vertical descent at zero horizontal speed -> strong propwash
    out_vrs = prop.step(
        np.full(4, 0.35), armed=True, dt=0.002, z_agl=10.0, vel_world=np.array([0.0, -5.5, 0.0]), mass_kg=0.65
    )
    assert out_vrs.propwash_intensity > 0.25
    assert np.linalg.norm(out_vrs.propwash_torque) > 0.0

    # Same descent rate with high horizontal speed -> propwash suppressed
    out_fwd = prop.step(
        np.full(4, 0.35), armed=True, dt=0.002, z_agl=10.0, vel_world=np.array([0.0, -5.5, -14.0]), mass_kg=0.65
    )
    assert out_fwd.propwash_intensity < out_vrs.propwash_intensity * 0.1

    # Climbing -> zero propwash
    out_climb = prop.step(
        np.full(4, 0.6), armed=True, dt=0.002, z_agl=10.0, vel_world=np.array([0.0, +3.0, 0.0]), mass_kg=0.65
    )
    assert out_climb.propwash_intensity == 0.0


def test_rk4_quaternion_norm_preservation():
    state = RigidBodyState(
        position=np.array([0.0, 10.0, 0.0]),
        velocity=np.array([5.0, 0.0, -10.0]),
        quaternion=np.array([0.0, 0.0, 0.0, 1.0]),
        angular_velocity=np.array([6.0, -4.0, 8.0]),
        acceleration=np.zeros(3),
        drag_force_world=np.zeros(3),
    )
    for _ in range(500):
        state = rk4_step(
            state=state,
            total_thrust_n=6.37,
            body_torque=np.array([0.05, -0.02, 0.04]),
            wind_world=np.array([1.0, 0.0, -0.5]),
            mass_kg=0.65,
            inertia_diag=np.array([0.0032, 0.0056, 0.0032]),
            drag_coeffs=np.array([0.12, 0.18, 0.12]),
            ang_drag_coeffs=np.array([0.002, 0.001, 0.002]),
            dt=0.002,
        )
    assert np.linalg.norm(state.quaternion) == pytest.approx(1.0, abs=1e-9)


def test_flight_modes_angle_horizon_and_acro():
    drone = make_drone_spec()
    env = ENVIRONMENTS["maker_loft"]  # zero wind
    sim = SimulationSession(drone, env)
    sim.reset(position=[0.0, 3.0, 0.0])

    # 1. Hover stability in ANGLE mode
    hover_u = sim.get_hover_throttle()
    for _ in range(90):
        st = sim.step(ControlInput(throttle=hover_u, arm=True, flight_mode="angle"), dt=1.0 / 60.0)
    assert abs(st.euler_deg[0]) < 2.0
    assert abs(st.euler_deg[1]) < 2.0
    assert 1.5 < st.position[1] < 4.8

    # 2. Forward pitch (+1) in ANGLE mode pitches nose down (-pitch_deg) and accelerates forward (-Z)
    z_before = st.position[2]
    for _ in range(45):
        st = sim.step(
            ControlInput(throttle=min(0.95, hover_u + 0.06), pitch=0.5, arm=True, flight_mode="angle"),
            dt=1.0 / 60.0,
        )
    assert st.euler_deg[1] < -10.0  # nose down
    assert st.position[2] < z_before - 0.5  # moved forward (-Z)

    # 3. Release stick in ANGLE mode -> self-levels back near 0 deg
    for _ in range(90):
        st = sim.step(ControlInput(throttle=hover_u, pitch=0.0, arm=True, flight_mode="angle"), dt=1.0 / 60.0)
    assert abs(st.euler_deg[1]) < 5.0

    # 4. ACRO mode roll right (+0.5) generates positive pilot roll_dps (negative wz)
    sim.reset(position=[0.0, 3.0, 0.0])
    for _ in range(25):
        st = sim.step(ControlInput(throttle=hover_u, roll=0.5, arm=True, flight_mode="acro"), dt=1.0 / 60.0)
    assert st.gyro_dps[0] > 80.0
    assert st.angular_velocity[2] < -1.0

    # 5. HORIZON mode: near center self-levels; full stick deflection commands full ACRO rate
    fc = FlightController(drone.physics, drone.default_pid, drone.default_rates)
    q_tilted = np.array([0.0, 0.0, math.sin(math.radians(-20.0) / 2.0), math.cos(math.radians(-20.0) / 2.0)])
    sp_center = fc.compute_setpoint_dps(ControlInput(roll=0.0, arm=True, flight_mode="horizon"), q_tilted)
    assert sp_center[0] < -50.0  # self-levels rolled-right drone back left
    sp_full = fc.compute_setpoint_dps(ControlInput(roll=1.0, arm=True, flight_mode="horizon"), q_tilted)
    assert sp_full[0] == pytest.approx(drone.default_rates.max_dps[0], abs=1e-4)


def test_arduino_ymfc_differs_from_betaflight():
    ard = make_drone_spec("nanobuzz_arduino")
    bf = make_drone_spec(
        "nanobuzz_arduino",
        controller_arch="betaflight",
        loop_hz=480.0,
        gyro_noise_dps=0.8,
        gyro_bias_dps=0.0,
        mosfet_deadband=0.0,
    )

    fc_ard = FlightController(ard.physics, ard.default_pid, ard.default_rates, seed=11)
    fc_bf = FlightController(bf.physics, bf.default_pid, bf.default_rates, seed=11)

    q_id = np.array([0.0, 0.0, 0.0, 1.0])
    omega_zero = np.zeros(3)
    ctrl = ControlInput(throttle=0.6, roll=0.3, arm=True, flight_mode="acro")

    ard_gyros = []
    bf_gyros = []
    ard_motor_changes = 0
    prev_ard_u = None
    for _ in range(200):
        o_ard = fc_ard.step(ctrl, q_id, omega_zero, dt=1.0 / 480.0)
        o_bf = fc_bf.step(ctrl, q_id, omega_zero, dt=1.0 / 480.0)
        ard_gyros.append(o_ard.gyro_dps.copy())
        bf_gyros.append(o_bf.gyro_dps.copy())
        if prev_ard_u is not None and not np.allclose(o_ard.motor_cmd, prev_ard_u):
            ard_motor_changes += 1
        prev_ard_u = o_ard.motor_cmd.copy()

    # Arduino updates at ~250 Hz while stepped at 480 Hz -> significantly fewer updates than 200
    assert ard_motor_changes < 130
    # Arduino MPU-6050 has noticeably higher gyro noise/bias spread than Betaflight
    assert np.std(ard_gyros) > np.std(bf_gyros) * 1.5


def test_collisions_crash_ceiling_terrain_and_recording():
    drone = make_drone_spec()

    # 1. AABB obstacle collision & crash against Concrete Dive Tower in bando_park
    sim = SimulationSession(drone, ENVIRONMENTS["bando_park"])
    sim.reset(position=[0.0, 5.0, -23.5], yaw_rad=0.0)
    # Give high forward velocity toward tower at z = -28 (half_z = 3.0 -> face at z = -25)
    sim._body.velocity = np.array([0.0, 0.0, -14.0])
    hit_detected = False
    crashed_detected = False
    for _ in range(30):
        st = sim.step(ControlInput(throttle=0.3, arm=True, flight_mode="acro"), dt=1.0 / 60.0)
        if st.collided:
            hit_detected = True
        if st.crashed:
            crashed_detected = True
            break
    assert hit_detected
    assert crashed_detected
    # Stays disarmed while crashed until reset
    st_after = sim.step(ControlInput(throttle=0.8, arm=True, flight_mode="acro"), dt=1.0 / 60.0)
    assert st_after.crashed is True
    assert st_after.armed is False

    st_reset = sim.reset()
    assert st_reset.crashed is False

    # 2. Indoor ceiling collision in maker_loft
    sim.switch_environment(ENVIRONMENTS["maker_loft"])
    sim.reset(position=[0.0, 6.8, 0.0])
    for _ in range(40):
        st_ceil = sim.step(ControlInput(throttle=0.9, arm=True, flight_mode="angle"), dt=1.0 / 60.0)
    assert st_ceil.position[1] <= ENVIRONMENTS["maker_loft"].ceiling_y

    # 3. Alpine ridge procedural terrain height check
    sim.switch_environment(ENVIRONMENTS["alpine_ridge"])
    st_alp = sim.get_state()
    expected_ground = ground_height_at("alpine_ridge", st_alp.position[0], st_alp.position[2])
    assert st_alp.position[1] >= expected_ground

    # 4. Blackbox recording lifecycle & config updates
    sim.switch_drone(make_drone_spec("nanobuzz_arduino"))
    sim.update_config(battery_soc=0.75, payload_kg=0.01, camera_tilt_deg=18.0, flight_mode="angle")
    assert sim.get_state().battery_soc == pytest.approx(0.75, abs=1e-3)
    assert sim.camera_tilt_deg == pytest.approx(18.0)

    sim.start_recording("Test Flight")
    assert sim.recording_status()["active"] is True
    for _ in range(20):
        sim.step(ControlInput(throttle=0.65, arm=True, flight_mode="angle"), dt=1.0 / 60.0)
    # 20 frames * (1/60 s) at uniform 240 Hz blackbox clock = 80 samples
    assert sim.recording_status()["sample_count"] == 80
    label, samples = sim.stop_recording()
    assert label == "Test Flight"
    assert len(samples) == 80
    assert sim.recording_status()["active"] is False


def test_h1_all_gates_clear_terrain():
    for env_id, env in ENVIRONMENTS.items():
        for gate in env.gates:
            gy = ground_height_at(env_id, gate.position[0], gate.position[2])
            bottom_y = gate.position[1] - gate.radius_m
            assert bottom_y > gy + 0.5, f"{env_id} gate {gate.index} too close to ground ({bottom_y:.2f} vs {gy:.2f})"
            if env_id == "alpine_ridge":
                assert bottom_y > gy + 1.5, f"alpine_ridge gate {gate.index} clearance < 1.5m ({bottom_y - gy:.2f})"


def test_m4_side_impact_tumble_impulse_in_body_frame():
    drone = make_drone_spec()
    env = ENVIRONMENTS["bando_park"]

    # Upright, yaw=0: nose along -Z, hitting Concrete Dive Tower (+Z face at z=-25)
    sim_0 = SimulationSession(drone, env)
    sim_0.reset(position=[0.0, 5.0, -24.95], yaw_rad=0.0)
    sim_0._body.velocity = np.array([0.0, 0.0, -6.0])
    sim_0._resolve_collisions()
    omega_0 = sim_0._body.angular_velocity.copy()
    assert np.linalg.norm(omega_0) > 1.0
    # World tumble axis is cross([0,0,1], [0,1,0]) = [-1, 0, 0], so at yaw=0 it's purely body -X
    assert omega_0[0] < -1.0
    assert abs(omega_0[2]) < 1e-6

    # Yawed +90 deg left (body +X points toward -Z, body +Z points toward +X):
    # Same world tumble axis [-1, 0, 0] must rotate into body -Z via R.T!
    sim_90 = SimulationSession(drone, env)
    sim_90.reset(position=[0.0, 5.0, -24.95], yaw_rad=math.pi / 2.0)
    sim_90._body.velocity = np.array([0.0, 0.0, -6.0])
    sim_90._resolve_collisions()
    omega_90 = sim_90._body.angular_velocity.copy()
    R_90 = quat_to_rotmat(sim_90._body.quaternion)
    assert np.allclose(omega_90, R_90.T @ omega_0, atol=1e-6)


def test_m5_recording_reset_and_uniform_240hz_sampling():
    drone = make_drone_spec("freestyle_5")
    sim = SimulationSession(drone, ENVIRONMENTS["bando_park"])
    hover_u = sim.get_hover_throttle()

    # 1. reset(), switch_drone(), switch_environment() stop and clear active recording
    sim.start_recording("Will Reset")
    sim.step(ControlInput(throttle=hover_u, arm=True), dt=1.0 / 60.0)
    assert sim.recording_status()["active"] is True
    assert sim.recording_status()["sample_count"] == 4
    sim.reset()
    assert sim.recording_status()["active"] is False
    assert sim.recording_status()["sample_count"] == 0

    sim.start_recording("Will Switch Drone")
    sim.step(ControlInput(throttle=hover_u, arm=True), dt=1.0 / 60.0)
    assert sim.recording_status()["sample_count"] > 0
    sim.switch_drone(make_drone_spec("nanobuzz_arduino"))
    assert sim.recording_status()["active"] is False
    assert sim.recording_status()["sample_count"] == 0

    sim.start_recording("Will Switch Env")
    sim.step(ControlInput(throttle=0.65, arm=True), dt=1.0 / 60.0)
    assert sim.recording_status()["sample_count"] > 0
    sim.switch_environment(ENVIRONMENTS["maker_loft"])
    assert sim.recording_status()["active"] is False
    assert sim.recording_status()["sample_count"] == 0

    # 2. Irregular outer dt still samples on uniform 240 Hz sub-step clock
    sim.switch_drone(drone)
    sim.start_recording("Irregular dt")
    dts = [0.005, 0.017, 0.011, 0.029, 0.008, 0.013, 0.022, 0.006, 0.019, 0.020] * 10  # 1.5 s total
    for dt in dts:
        sim.step(ControlInput(throttle=hover_u, arm=True), dt=dt)
    _, samples = sim.stop_recording()
    span = samples[-1].t_s - samples[0].t_s
    eff_rate = (len(samples) - 1) / span
    assert eff_rate == pytest.approx(240.0, rel=0.03)
    assert len(samples) == pytest.approx(360, abs=3)


def test_propulsion_set_soc_preserves_motor_omega():
    drone = make_drone_spec("freestyle_5")
    sim = SimulationSession(drone, ENVIRONMENTS["maker_loft"])
    sim.reset(position=[0.0, 3.0, 0.0])
    hover_u = sim.get_hover_throttle()
    for _ in range(30):
        sim.step(ControlInput(throttle=hover_u, arm=True, flight_mode="angle"), dt=1.0 / 60.0)
    omega_before = sim._propulsion.omega.copy()
    assert np.all(omega_before > 500.0)

    sim.update_config(battery_soc=0.45)
    assert np.allclose(sim._propulsion.omega, omega_before)
    assert sim.get_state().battery_soc == pytest.approx(0.45, abs=1e-4)
    assert sim.get_state().battery_voltage < drone.physics.battery_cells * 4.10
