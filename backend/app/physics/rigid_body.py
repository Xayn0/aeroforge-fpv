from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from app.models import PhysicsParams

GRAVITY_WORLD = np.array([0.0, -9.80665, 0.0], dtype=np.float64)


def quat_normalize(q: np.ndarray) -> np.ndarray:
    """Normalize quaternion [x, y, z, w]."""
    norm = float(np.linalg.norm(q))
    if norm < 1e-12:
        return np.array([0.0, 0.0, 0.0, 1.0], dtype=np.float64)
    return q / norm


def quat_from_yaw(yaw_rad: float) -> np.ndarray:
    """Create quaternion [x, y, z, w] for rotation by yaw_rad around world +Y (CCW)."""
    half = 0.5 * float(yaw_rad)
    return np.array([0.0, math.sin(half), 0.0, math.cos(half)], dtype=np.float64)


def quat_mul(q1: np.ndarray, q2: np.ndarray) -> np.ndarray:
    """Hamilton product of two quaternions in [x, y, z, w] format."""
    x1, y1, z1, w1 = q1
    x2, y2, z2, w2 = q2
    return np.array(
        [
            w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
            w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
            w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
            w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
        ],
        dtype=np.float64,
    )


def quat_to_rotmat(q: np.ndarray) -> np.ndarray:
    """Convert unit quaternion [x, y, z, w] to 3x3 rotation matrix R (body -> world)."""
    x, y, z, w = quat_normalize(q)
    xx, yy, zz = x * x, y * y, z * z
    xy, xz, yz = x * y, x * z, y * z
    wx, wy, wz = w * x, w * y, w * z
    return np.array(
        [
            [1.0 - 2.0 * (yy + zz), 2.0 * (xy - wz), 2.0 * (xz + wy)],
            [2.0 * (xy + wz), 1.0 - 2.0 * (xx + zz), 2.0 * (yz - wx)],
            [2.0 * (xz - wy), 2.0 * (yz + wx), 1.0 - 2.0 * (xx + yy)],
        ],
        dtype=np.float64,
    )


def quat_to_pilot_euler_deg(q: np.ndarray) -> np.ndarray:
    """Extract pilot-convention Euler angles [roll_deg, pitch_deg, yaw_deg] from [x, y, z, w].

    Sign conventions (CONTRACT.md):
      - roll_deg  (+): right wing down (rotation around -Z_b, wz < 0)
      - pitch_deg (+): nose up (rotation around +X_b, wx > 0)
      - yaw_deg   (+): yaw right / clockwise viewed from above (wy < 0)
    """
    R = quat_to_rotmat(q)
    sin_pitch = float(np.clip(-R[1, 2], -1.0, 1.0))
    pitch_rad = math.asin(sin_pitch)

    if abs(sin_pitch) < 0.9999:
        # R[1,0] = cos(pitch)*sin(phi_z), R[1,1] = cos(pitch)*cos(phi_z)
        # Pilot roll = -phi_z
        roll_rad = math.atan2(-R[1, 0], R[1, 1])
        # R[0,2] = sin(psi_y)*cos(pitch), R[2,2] = cos(psi_y)*cos(pitch)
        # Pilot yaw = -psi_y
        yaw_rad = math.atan2(-R[0, 2], R[2, 2])
    else:
        roll_rad = 0.0
        yaw_rad = -math.atan2(-R[2, 0], R[0, 0])

    return np.array(
        [math.degrees(roll_rad), math.degrees(pitch_rad), math.degrees(yaw_rad)],
        dtype=np.float64,
    )


def effective_angular_drag(params: PhysicsParams, inertia_diag: np.ndarray) -> np.ndarray:
    """Clamp angular drag coefficients so small drones aren't overdamped by default values."""
    raw = np.asarray(params.angular_drag_coeffs, dtype=np.float64)
    return np.minimum(np.maximum(raw, 0.0), 1.5 * inertia_diag)


class DrydenWindModel:
    """Wind gusts as a first-order Gauss-Markov process around the mean wind.

    This is a simplification of the Dryden turbulence model (MIL-F-8785C): one exponential
    correlation time per axis instead of the altitude- and airspeed-dependent shaping filters.
    """

    def __init__(self, mean_wind_ms: list[float] | np.ndarray | None = None, seed: int = 101) -> None:
        self._rng = np.random.default_rng(seed)
        self.mean_wind = np.zeros(3, dtype=np.float64)
        self.gust = np.zeros(3, dtype=np.float64)
        if mean_wind_ms is not None:
            self.set_mean_wind(mean_wind_ms)

    def set_mean_wind(self, mean_wind_ms: list[float] | np.ndarray) -> None:
        self.mean_wind = np.asarray(mean_wind_ms, dtype=np.float64).reshape(3).copy()
        if float(np.linalg.norm(self.mean_wind)) < 1e-6:
            self.gust.fill(0.0)

    def reset(self) -> None:
        self.gust.fill(0.0)

    def step(self, dt: float) -> np.ndarray:
        speed = float(np.linalg.norm(self.mean_wind))
        if speed < 1e-6:
            self.gust.fill(0.0)
            return self.mean_wind.copy()

        tau_gust = 1.8
        sigma = np.array([0.22 * speed, 0.10 * speed, 0.22 * speed], dtype=np.float64)
        decay = math.exp(-dt / tau_gust)
        noise_scale = math.sqrt(max(0.0, 1.0 - decay * decay))
        self.gust = decay * self.gust + sigma * noise_scale * self._rng.normal(0.0, 1.0, size=3)
        return self.mean_wind + self.gust


def compute_aero_drag_world(
    vel_world: np.ndarray,
    wind_world: np.ndarray,
    rotmat: np.ndarray,
    drag_coeffs: np.ndarray,
) -> np.ndarray:
    """Linear induced inflow drag + quadratic parasitic fuselage drag transformed to world frame."""
    v_rel_world = vel_world - wind_world
    v_rel_body = rotmat.T @ v_rel_world
    f_lin_body = -drag_coeffs * v_rel_body
    f_quad_body = -(0.12 * drag_coeffs) * v_rel_body * np.abs(v_rel_body)
    return rotmat @ (f_lin_body + f_quad_body)


@dataclass
class RigidBodyState:
    position: np.ndarray
    velocity: np.ndarray
    quaternion: np.ndarray  # [x, y, z, w]
    angular_velocity: np.ndarray  # body [wx, wy, wz] rad/s
    acceleration: np.ndarray
    drag_force_world: np.ndarray


def rk4_step(
    state: RigidBodyState,
    total_thrust_n: float,
    body_torque: np.ndarray,
    wind_world: np.ndarray,
    mass_kg: float,
    inertia_diag: np.ndarray,
    drag_coeffs: np.ndarray,
    ang_drag_coeffs: np.ndarray,
    dt: float,
) -> RigidBodyState:
    """Pure NumPy RK4 integration for 6-DOF rigid-body dynamics with unit quaternion."""
    inv_mass = 1.0 / max(float(mass_kg), 1e-4)
    j_vec = np.maximum(inertia_diag, 1e-8)
    j_inv = 1.0 / j_vec
    thrust_body = np.array([0.0, float(total_thrust_n), 0.0], dtype=np.float64)
    c_ang = np.minimum(np.maximum(ang_drag_coeffs, 0.0), 1.5 * j_vec)

    def derivatives(
        pos: np.ndarray,
        vel: np.ndarray,
        q: np.ndarray,
        omega: np.ndarray,
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        q_u = quat_normalize(q)
        R = quat_to_rotmat(q_u)
        f_thrust_w = R @ thrust_body
        f_drag_w = compute_aero_drag_world(vel, wind_world, R, drag_coeffs)
        acc_w = GRAVITY_WORLD + (f_thrust_w + f_drag_w) * inv_mass

        # Quaternion kinematic derivative: q_dot = 0.5 * q * [wx, wy, wz, 0]
        omega_quat = np.array([omega[0], omega[1], omega[2], 0.0], dtype=np.float64)
        q_dot = 0.5 * quat_mul(q_u, omega_quat)

        # Euler rigid-body equation: J * omega_dot = tau - omega x (J * omega)
        tau_drag = -c_ang * omega - (0.10 * c_ang) * omega * np.abs(omega)
        tau_net = body_torque + tau_drag
        gyro_term = np.cross(omega, j_vec * omega)
        omega_dot = j_inv * (tau_net - gyro_term)
        return vel, acc_w, q_dot, omega_dot, f_drag_w

    p0, v0, q0, w0 = state.position, state.velocity, state.quaternion, state.angular_velocity

    dp1, dv1, dq1, dw1, drag1 = derivatives(p0, v0, q0, w0)
    dp2, dv2, dq2, dw2, _ = derivatives(
        p0 + 0.5 * dt * dp1,
        v0 + 0.5 * dt * dv1,
        quat_normalize(q0 + 0.5 * dt * dq1),
        w0 + 0.5 * dt * dw1,
    )
    dp3, dv3, dq3, dw3, _ = derivatives(
        p0 + 0.5 * dt * dp2,
        v0 + 0.5 * dt * dv2,
        quat_normalize(q0 + 0.5 * dt * dq2),
        w0 + 0.5 * dt * dw2,
    )
    dp4, dv4, dq4, dw4, _ = derivatives(
        p0 + dt * dp3,
        v0 + dt * dv3,
        quat_normalize(q0 + dt * dq3),
        w0 + dt * dw3,
    )

    p_new = p0 + (dt / 6.0) * (dp1 + 2.0 * dp2 + 2.0 * dp3 + dp4)
    v_new = v0 + (dt / 6.0) * (dv1 + 2.0 * dv2 + 2.0 * dv3 + dv4)
    q_new = quat_normalize(q0 + (dt / 6.0) * (dq1 + 2.0 * dq2 + 2.0 * dq3 + dq4))
    w_new = w0 + (dt / 6.0) * (dw1 + 2.0 * dw2 + 2.0 * dw3 + dw4)
    acc_avg = (dv1 + 2.0 * dv2 + 2.0 * dv3 + dv4) / 6.0

    return RigidBodyState(
        position=p_new,
        velocity=v_new,
        quaternion=q_new,
        angular_velocity=w_new,
        acceleration=acc_avg,
        drag_force_world=drag1,
    )
