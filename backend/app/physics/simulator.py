from __future__ import annotations

import math
from typing import Optional

import numpy as np

from app.environments_data import ground_height_at
from app.models import (
    BlackboxSample,
    ControlInput,
    DroneSpec,
    EnvironmentMeta,
    FlightMode,
    PIDConfig,
    RatesConfig,
    SimState,
)
from app.physics.flight_controller import FlightController, body_omega_to_pilot_dps
from app.physics.propulsion import (
    GRAVITY_MS2,
    PropulsionSystem,
    avionics_power_w,
    ocv_per_cell,
    solve_battery_load,
)
from app.physics.rigid_body import (
    GRAVITY_WORLD,
    DrydenWindModel,
    RigidBodyState,
    quat_from_yaw,
    quat_normalize,
    quat_to_pilot_euler_deg,
    quat_to_rotmat,
    rk4_step,
)

MAX_RECORDING_SAMPLES = 36000
PHYSICS_SUBSTEP_HZ = 480.0
BLACKBOX_SAMPLE_HZ = 240.0
BLACKBOX_SAMPLE_PERIOD_S = 1.0 / BLACKBOX_SAMPLE_HZ


class SimulationSession:
    """Authoritative 6-DOF FPV drone physics session with collision, battery, and blackbox."""

    def __init__(
        self,
        drone: DroneSpec,
        env: EnvironmentMeta,
        pid: Optional[PIDConfig] = None,
        rates: Optional[RatesConfig] = None,
        wind_ms: Optional[list[float]] = None,
        camera_tilt_deg: Optional[float] = None,
    ) -> None:
        self.drone = drone
        self.env = env
        self.pid = (pid or drone.default_pid).model_copy(deep=True)
        self.rates = (rates or drone.default_rates).model_copy(deep=True)
        self.camera_tilt_deg = (
            float(camera_tilt_deg)
            if camera_tilt_deg is not None
            else float(drone.physics.camera_tilt_deg)
        )
        self.flight_mode: FlightMode = "acro"
        self.payload_kg: float = 0.0

        self._propulsion = PropulsionSystem(drone.physics)
        self._fc = FlightController(drone.physics, self.pid, self.rates)
        self._wind = DrydenWindModel(wind_ms if wind_ms is not None else env.default_wind_ms)

        self._sim_time: float = 0.0
        self._armed: bool = False
        self._crashed: bool = False
        self._collided: bool = False
        self._impact_intensity: float = 0.0
        self._on_ground: bool = True

        self._body = RigidBodyState(
            position=np.zeros(3, dtype=np.float64),
            velocity=np.zeros(3, dtype=np.float64),
            quaternion=np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float64),
            angular_velocity=np.zeros(3, dtype=np.float64),
            acceleration=np.zeros(3, dtype=np.float64),
            drag_force_world=np.zeros(3, dtype=np.float64),
        )

        # Blackbox recorder (sampled on fixed 240 Hz sub-step clock)
        self._recording_active: bool = False
        self._recording_label: str = "Flight Session"
        self._recording_samples: list[BlackboxSample] = []
        self._bb_accum_s: float = 0.0

        self._last_state: SimState = self.reset(fresh_battery=True)

    @property
    def effective_mass_kg(self) -> float:
        return max(0.01, float(self.drone.physics.mass_kg) + self.payload_kg)

    @property
    def effective_inertia_diag(self) -> np.ndarray:
        base = np.asarray(self.drone.physics.inertia_diag, dtype=np.float64)
        scale = 1.0 + 0.65 * (self.payload_kg / max(float(self.drone.physics.mass_kg), 0.01))
        return base * scale

    def _collision_radii(self) -> tuple[float, float]:
        p = self.drone.physics
        r_horiz = max(0.05, math.hypot(p.arm_lx_m, p.arm_lz_m) + 0.50 * p.prop_radius_m)
        r_vert = 0.04
        return r_horiz, r_vert

    def switch_drone(
        self,
        drone: DroneSpec,
        pid: Optional[PIDConfig] = None,
        rates: Optional[RatesConfig] = None,
    ) -> None:
        self.drone = drone
        self.pid = (pid or drone.default_pid).model_copy(deep=True)
        self.rates = (rates or drone.default_rates).model_copy(deep=True)
        self.camera_tilt_deg = float(drone.physics.camera_tilt_deg)
        self.payload_kg = 0.0
        self._propulsion = PropulsionSystem(drone.physics)
        self._fc = FlightController(drone.physics, self.pid, self.rates)
        self.reset(fresh_battery=True)

    def switch_environment(
        self,
        env: EnvironmentMeta,
        wind_ms: Optional[list[float]] = None,
    ) -> None:
        self.env = env
        self._wind.set_mean_wind(wind_ms if wind_ms is not None else env.default_wind_ms)
        self.reset(fresh_battery=True)

    def update_config(
        self,
        pid: Optional[PIDConfig] = None,
        rates: Optional[RatesConfig] = None,
        wind_ms: Optional[list[float]] = None,
        flight_mode: Optional[FlightMode] = None,
        battery_soc: Optional[float] = None,
        payload_kg: Optional[float] = None,
        camera_tilt_deg: Optional[float] = None,
    ) -> None:
        if pid is not None:
            self.pid = pid.model_copy(deep=True)
            self._fc.update_config(pid=self.pid)
        if rates is not None:
            self.rates = rates.model_copy(deep=True)
            self._fc.update_config(rates=self.rates)
        if wind_ms is not None:
            self._wind.set_mean_wind(wind_ms)
        if flight_mode is not None:
            self.flight_mode = flight_mode
        if battery_soc is not None:
            self._propulsion.set_soc(float(battery_soc))
        if payload_kg is not None:
            self.payload_kg = max(0.0, float(payload_kg))
        if camera_tilt_deg is not None:
            self.camera_tilt_deg = float(camera_tilt_deg)

        # Refresh snapshot so get_state() immediately reflects config changes
        self._last_state = self._last_state.model_copy(
            update={
                "flight_mode": self.flight_mode,
                "battery_soc": self._propulsion.soc,
                "battery_voltage": self._propulsion.v_term,
                "battery_cell_voltage": self._propulsion.v_term / float(self.drone.physics.battery_cells),
                "mah_used": self._propulsion.mah_used,
            }
        )

    def reset(
        self,
        position: Optional[list[float]] = None,
        yaw_rad: Optional[float] = None,
        fresh_battery: bool = True,
    ) -> SimState:
        spawn_pos = position if position is not None else self.env.spawn_position
        spawn_yaw = float(yaw_rad) if yaw_rad is not None else float(self.env.spawn_yaw_rad)

        pos = np.asarray(spawn_pos, dtype=np.float64).reshape(3).copy()
        _, r_vert = self._collision_radii()
        g_y = ground_height_at(self.env.id, float(pos[0]), float(pos[2]))
        if pos[1] < g_y + r_vert:
            pos[1] = g_y + r_vert

        self._body = RigidBodyState(
            position=pos,
            velocity=np.zeros(3, dtype=np.float64),
            quaternion=quat_normalize(quat_from_yaw(spawn_yaw)),
            angular_velocity=np.zeros(3, dtype=np.float64),
            acceleration=np.zeros(3, dtype=np.float64),
            drag_force_world=np.zeros(3, dtype=np.float64),
        )
        self._sim_time = 0.0
        self._armed = False
        self._crashed = False
        self._collided = False
        self._impact_intensity = 0.0
        self._on_ground = True

        self._propulsion.reset(fresh_battery=fresh_battery)
        self._fc.reset()
        self._wind.reset()

        # Stop and clear any active blackbox recording on reset / drone or env switch
        self._recording_active = False
        self._recording_samples = []
        self._bb_accum_s = 0.0

        self._last_state = self._build_state(
            motor_rpm=np.zeros(4, dtype=np.float64),
            motor_norm=np.zeros(4, dtype=np.float64),
            motor_thrust_n=np.zeros(4, dtype=np.float64),
            total_thrust_n=0.0,
            ground_effect_factor=1.0,
            propwash_intensity=0.0,
            setpoint_dps=np.zeros(3, dtype=np.float64),
            gyro_dps=np.zeros(3, dtype=np.float64),
            pid_p=np.zeros(3, dtype=np.float64),
            pid_i=np.zeros(3, dtype=np.float64),
            pid_d=np.zeros(3, dtype=np.float64),
        )
        return self._last_state

    def get_hover_throttle(self) -> float:
        p = self.drone.physics
        mass = self.effective_mass_kg
        omega_h = math.sqrt((mass * GRAVITY_MS2) / max(4.0 * p.motor_kt_thrust, 1e-12))
        # Estimate terminal voltage under steady hover electrical load so Smart Hover holds altitude cleanly
        p_shaft_h = 4.0 * p.motor_kq_torque * (omega_h ** 3)
        p_elec_h = (p_shaft_h / max(p.motor_efficiency, 0.1)) + avionics_power_w(p.battery_cells)
        v_oc = float(p.battery_cells) * ocv_per_cell(self._propulsion.soc, p.battery_chemistry)
        v_hover, _, _ = solve_battery_load(v_oc, p.battery_internal_r_ohm, p_elec_h, p.battery_cells)
        omega_max_eff = self._propulsion.max_omega_at_voltage(v_hover)
        omega_idle_eff = min(p.motor_omega_idle, omega_max_eff * 0.4)
        u_eff = (omega_h - omega_idle_eff) / max(omega_max_eff - omega_idle_eff, 1.0)
        u_eff = float(np.clip(u_eff, 0.0, 1.0))
        if p.mosfet_deadband > 0.0:
            db = p.mosfet_deadband
            u_hover = db + u_eff * (1.0 - db)
        else:
            u_hover = u_eff
        return float(np.clip(u_hover, 0.05, 0.98))

    def _resolve_collisions(self) -> tuple[bool, float, bool]:
        """Resolve terrain, ceiling, and AABB obstacle collisions.

        Returns:
            (collided, impact_intensity, on_ground)
        """
        pos = self._body.position
        vel = self._body.velocity
        omega = self._body.angular_velocity
        r_horiz, r_vert = self._collision_radii()

        R = quat_to_rotmat(self._body.quaternion)
        up_y = float(R[1, 1])

        collided = False
        max_impact = 0.0
        on_ground = False

        # 1. Ground / procedural terrain collision
        g_y = ground_height_at(self.env.id, float(pos[0]), float(pos[2]))
        if pos[1] <= g_y + r_vert + 1e-4:
            if pos[1] < g_y + r_vert:
                pos[1] = g_y + r_vert
            on_ground = True
            v_imp = max(0.0, -float(vel[1]))
            if v_imp > 0.55:
                collided = True
                max_impact = max(max_impact, float(np.clip(v_imp / 8.0, 0.08, 1.0)))

            if v_imp > 0.65:
                vel[1] = 0.18 * v_imp
            else:
                vel[1] = max(0.0, float(vel[1]))

            # Ground friction & upright settling
            vel[0] *= 0.72
            vel[2] *= 0.72
            omega *= 0.75

            if v_imp > 6.5 or (up_y < 0.25 and v_imp > 1.6):
                self._crashed = True
                collided = True
                max_impact = max(max_impact, float(np.clip(v_imp / 5.0, 0.4, 1.0)))

        # 2. Ceiling collision (indoor arenas)
        if self.env.ceiling_y is not None:
            ceil_limit = float(self.env.ceiling_y) - r_vert
            if pos[1] > ceil_limit:
                pos[1] = ceil_limit
                v_imp = max(0.0, float(vel[1]))
                vel[1] = -0.22 * v_imp
                vel[0] *= 0.85
                vel[2] *= 0.85
                collided = True
                max_impact = max(max_impact, float(np.clip(v_imp / 7.0, 0.12, 1.0)))
                if v_imp > 5.0:
                    self._crashed = True

        # 3. AABB obstacle colliders
        for box in self.env.colliders:
            cx, cy, cz = box.center
            hx = box.half_extents[0] + r_horiz
            hy = box.half_extents[1] + r_vert
            hz = box.half_extents[2] + r_horiz

            dx = float(pos[0]) - cx
            dy = float(pos[1]) - cy
            dz = float(pos[2]) - cz

            px = hx - abs(dx)
            py = hy - abs(dy)
            pz = hz - abs(dz)

            if px > 0.0 and py > 0.0 and pz > 0.0:
                # Choose minimum penetration axis
                if py <= px and py <= pz:
                    sign = 1.0 if dy >= 0.0 else -1.0
                    pos[1] += sign * py
                    normal = np.array([0.0, sign, 0.0], dtype=np.float64)
                elif px <= pz:
                    sign = 1.0 if dx >= 0.0 else -1.0
                    pos[0] += sign * px
                    normal = np.array([sign, 0.0, 0.0], dtype=np.float64)
                else:
                    sign = 1.0 if dz >= 0.0 else -1.0
                    pos[2] += sign * pz
                    normal = np.array([0.0, 0.0, sign], dtype=np.float64)

                v_n = float(np.dot(vel, normal))
                v_imp = max(0.0, -v_n)

                is_top_landing = normal[1] > 0.5
                if is_top_landing:
                    on_ground = True
                    if v_imp > 0.55:
                        collided = True
                        max_impact = max(max_impact, float(np.clip(v_imp / 8.0, 0.08, 1.0)))
                    if v_n < 0.0:
                        restitution = 0.18 if v_imp > 0.65 else 0.0
                        vel[1] = -restitution * v_n
                    vel[0] *= 0.72
                    vel[2] *= 0.72
                    omega *= 0.75
                    if v_imp > 6.5 or (up_y < 0.25 and v_imp > 1.6):
                        self._crashed = True
                        collided = True
                        max_impact = max(max_impact, float(np.clip(v_imp / 5.0, 0.4, 1.0)))
                else:
                    # Side or underside obstacle impact
                    collided = True
                    max_impact = max(max_impact, float(np.clip(v_imp / 6.0, 0.15, 1.0)))
                    if v_n < 0.0:
                        vel -= (1.28 * v_n) * normal
                        # Tangential friction
                        v_tan = vel - float(np.dot(vel, normal)) * normal
                        vel -= 0.25 * v_tan
                    # Tumble impulse on side hit (world-frame axis rotated into body frame)
                    up_world = np.array([0.0, 1.0, 0.0], dtype=np.float64)
                    tumble_world = np.cross(normal, up_world) * min(v_imp * 1.4, 10.0)
                    omega += R.T @ tumble_world
                    if v_imp > 4.2 or (up_y < 0.35 and v_imp > 2.2):
                        self._crashed = True

        return collided, max_impact, on_ground

    def step(self, control: ControlInput, dt: float) -> SimState:
        dt_clamped = float(np.clip(dt, 1e-4, 0.1))
        self.flight_mode = control.flight_mode

        effective_arm = bool(control.arm) and (not self._crashed)
        self._armed = effective_arm
        eff_control = (
            control
            if effective_arm == control.arm
            else control.model_copy(update={"arm": effective_arm})
        )

        # Substep at >= 480 Hz for stiff PID + RK4 + collision accuracy
        n_sub = max(1, int(math.ceil(dt_clamped * 480.0)))
        sub_dt = dt_clamped / float(n_sub)

        p = self.drone.physics
        mass = self.effective_mass_kg
        inertia = self.effective_inertia_diag
        drag_coeffs = np.asarray(p.drag_coeffs, dtype=np.float64)
        ang_drag = np.asarray(p.angular_drag_coeffs, dtype=np.float64)

        frame_collided = False
        frame_impact = 0.0
        last_prop = None
        last_fc = None

        for _ in range(n_sub):
            wind_now = self._wind.step(sub_dt)

            fc_out = self._fc.step(
                control=eff_control,
                quaternion=self._body.quaternion,
                omega_body=self._body.angular_velocity,
                dt=sub_dt,
                on_ground=self._on_ground,
            )

            g_y = ground_height_at(self.env.id, float(self._body.position[0]), float(self._body.position[2]))
            z_agl = max(0.0, float(self._body.position[1]) - g_y)

            prop_out = self._propulsion.step(
                motor_cmd=fc_out.motor_cmd,
                armed=effective_arm and (not self._crashed),
                dt=sub_dt,
                z_agl=z_agl,
                vel_world=self._body.velocity,
                mass_kg=mass,
            )

            total_torque = prop_out.body_torque + prop_out.propwash_torque

            self._body = rk4_step(
                state=self._body,
                total_thrust_n=prop_out.total_thrust_n,
                body_torque=total_torque,
                wind_world=wind_now,
                mass_kg=mass,
                inertia_diag=inertia,
                drag_coeffs=drag_coeffs,
                ang_drag_coeffs=ang_drag,
                dt=sub_dt,
            )

            sub_col, sub_imp, on_ground = self._resolve_collisions()
            self._on_ground = on_ground
            if sub_col:
                frame_collided = True
                frame_impact = max(frame_impact, sub_imp)

            if self._crashed:
                effective_arm = False
                self._armed = False
                eff_control = eff_control.model_copy(update={"arm": False})

            self._sim_time += sub_dt
            last_prop = prop_out
            last_fc = fc_out

            if self._recording_active and len(self._recording_samples) < MAX_RECORDING_SAMPLES:
                self._bb_accum_s += sub_dt
                if self._bb_accum_s >= BLACKBOX_SAMPLE_PERIOD_S - 1e-9:
                    self._bb_accum_s -= BLACKBOX_SAMPLE_PERIOD_S
                    if self._bb_accum_s >= BLACKBOX_SAMPLE_PERIOD_S:
                        self._bb_accum_s %= BLACKBOX_SAMPLE_PERIOD_S
                    speed_ms = float(np.linalg.norm(self._body.velocity))
                    if self._on_ground and speed_ms < 0.05 and not self._armed:
                        g_force = 1.0
                    else:
                        g_force = float(np.linalg.norm(self._body.acceleration - GRAVITY_WORLD) / GRAVITY_MS2)
                    self._recording_samples.append(
                        BlackboxSample(
                            t_s=round(self._sim_time, 5),
                            setpoint_dps=[float(x) for x in fc_out.setpoint_dps],
                            gyro_dps=[float(x) for x in fc_out.gyro_dps],
                            pid_p=[float(x) for x in fc_out.pid_p],
                            pid_i=[float(x) for x in fc_out.pid_i],
                            pid_d=[float(x) for x in fc_out.pid_d],
                            motor_norm=[float(x) for x in prop_out.motor_norm],
                            voltage=float(prop_out.battery_voltage),
                            current_a=float(prop_out.current_a),
                            throttle=float(control.throttle),
                            g_force=g_force,
                        )
                    )

        self._collided = frame_collided
        self._impact_intensity = frame_impact

        assert last_prop is not None and last_fc is not None
        self._last_state = self._build_state(
            motor_rpm=last_prop.motor_rpm,
            motor_norm=last_prop.motor_norm,
            motor_thrust_n=last_prop.motor_thrust_n,
            total_thrust_n=last_prop.total_thrust_n,
            ground_effect_factor=last_prop.ground_effect_factor,
            propwash_intensity=last_prop.propwash_intensity,
            setpoint_dps=last_fc.setpoint_dps,
            gyro_dps=last_fc.gyro_dps,
            pid_p=last_fc.pid_p,
            pid_i=last_fc.pid_i,
            pid_d=last_fc.pid_d,
        )

        return self._last_state

    def _build_state(
        self,
        motor_rpm: np.ndarray,
        motor_norm: np.ndarray,
        motor_thrust_n: np.ndarray,
        total_thrust_n: float,
        ground_effect_factor: float,
        propwash_intensity: float,
        setpoint_dps: np.ndarray,
        gyro_dps: np.ndarray,
        pid_p: np.ndarray,
        pid_i: np.ndarray,
        pid_d: np.ndarray,
    ) -> SimState:
        pos = self._body.position
        vel = self._body.velocity
        acc = self._body.acceleration
        q = self._body.quaternion
        omega = self._body.angular_velocity

        g_y = ground_height_at(self.env.id, float(pos[0]), float(pos[2]))
        altitude_agl = max(0.0, float(pos[1]) - g_y)
        speed_ms = float(np.linalg.norm(vel))

        # Proper acceleration measured by onboard IMU (1.0 G in hover, 0.0 G in freefall)
        if self._on_ground and speed_ms < 0.05 and not self._armed:
            g_force = 1.0
        else:
            proper_acc = acc - GRAVITY_WORLD
            g_force = float(np.linalg.norm(proper_acc) / GRAVITY_MS2)

        euler_deg = quat_to_pilot_euler_deg(q)
        cells = float(self.drone.physics.battery_cells)

        return SimState(
            sim_time=round(self._sim_time, 5),
            position=[float(pos[0]), float(pos[1]), float(pos[2])],
            velocity=[float(vel[0]), float(vel[1]), float(vel[2])],
            acceleration=[float(acc[0]), float(acc[1]), float(acc[2])],
            quaternion=[float(q[0]), float(q[1]), float(q[2]), float(q[3])],
            angular_velocity=[float(omega[0]), float(omega[1]), float(omega[2])],
            euler_deg=[float(euler_deg[0]), float(euler_deg[1]), float(euler_deg[2])],
            motor_rpm=[float(x) for x in motor_rpm],
            motor_norm=[float(x) for x in motor_norm],
            motor_thrust_n=[float(x) for x in motor_thrust_n],
            total_thrust_n=float(total_thrust_n),
            drag_force_world=[
                float(self._body.drag_force_world[0]),
                float(self._body.drag_force_world[1]),
                float(self._body.drag_force_world[2]),
            ],
            battery_voltage=float(self._propulsion.v_term),
            battery_cell_voltage=float(self._propulsion.v_term / cells),
            battery_soc=float(self._propulsion.soc),
            current_a=float(self._propulsion.current_a),
            mah_used=float(self._propulsion.mah_used),
            power_w=float(self._propulsion.power_w),
            g_force=g_force,
            ground_effect_factor=float(ground_effect_factor),
            propwash_intensity=float(propwash_intensity),
            armed=bool(self._armed),
            flight_mode=self.flight_mode,
            crashed=bool(self._crashed),
            collided=bool(self._collided),
            impact_intensity=float(self._impact_intensity),
            altitude_agl=altitude_agl,
            speed_ms=speed_ms,
            setpoint_dps=[float(x) for x in setpoint_dps],
            gyro_dps=[float(x) for x in gyro_dps],
            pid_p=[float(x) for x in pid_p],
            pid_i=[float(x) for x in pid_i],
            pid_d=[float(x) for x in pid_d],
        )

    def get_state(self) -> SimState:
        return self._last_state

    def start_recording(self, label: str = "Flight Session") -> None:
        self._recording_active = True
        self._recording_label = label or "Flight Session"
        self._recording_samples = []
        self._bb_accum_s = 0.0

    def stop_recording(self) -> tuple[str, list[BlackboxSample]]:
        self._recording_active = False
        samples = list(self._recording_samples)
        label = self._recording_label
        return label, samples

    def recording_status(self) -> dict:
        return {
            "active": self._recording_active,
            "sample_count": len(self._recording_samples),
            "label": self._recording_label,
        }
