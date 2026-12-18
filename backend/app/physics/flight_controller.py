from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

from app.models import ControlInput, PhysicsParams, PIDConfig, RatesConfig
from app.physics.rigid_body import quat_to_pilot_euler_deg

# Betaflight 4.x PID term scales (PTERM_SCALE, ITERM_SCALE, DTERM_SCALE, FEEDFORWARD_SCALE in
# src/main/flight/pid.h) divided by the mixer's PID_MIXER_SCALING of 1000, so that P/I/D/FF gains
# typed into Betaflight give mixer commands in [-1, +1] here.
PTERM_SCALE = 3.2029e-5  # mixer_norm / (deg/s)
ITERM_SCALE = 2.44381e-4  # mixer_norm / deg
DTERM_SCALE = 5.29e-7  # mixer_norm / (deg/s^2)
FFTERM_SCALE = 1.3754e-7  # mixer_norm / (deg/s^2)
# Not a Betaflight constant: prop-drag yaw torque is ~10x weaker than the roll/pitch thrust
# moment, so the yaw gains are boosted to give the stock tunes a usable yaw response.
YAW_SCALE_MULT = 2.2


def pid_gains_si(pid: PIDConfig, axis_idx: int) -> tuple[float, float, float, float]:
    """Return physical mixer-normalized (kp, ki, kd, kff) for axis 0=roll, 1=pitch, 2=yaw."""
    if axis_idx == 0:
        a = pid.roll
        mult = 1.0
    elif axis_idx == 1:
        a = pid.pitch
        mult = 1.0
    else:
        a = pid.yaw
        mult = YAW_SCALE_MULT

    kp = a.p * PTERM_SCALE * mult
    ki = a.i * ITERM_SCALE * mult
    kd = a.d * DTERM_SCALE * mult
    kff = a.ff * FFTERM_SCALE * mult
    return kp, ki, kd, kff


def betaflight_actual_rate(stick: float, center_dps: float, max_dps: float, expo: float) -> float:
    """Betaflight "Actual" rates curve (same formula as applyActualRates() in Betaflight rc.c).

    y(s) = sign(s) * [center * |s| + (max_rate - center) * |s| * (|s|^5 * expo + |s| * (1 - expo))]
    """
    s = max(-1.0, min(1.0, float(stick)))
    if s == 0.0:
        return 0.0
    a = abs(s)
    eff_max = max(float(max_dps), float(center_dps))
    e = max(0.0, min(1.0, float(expo)))
    mag = float(center_dps) * a + (eff_max - float(center_dps)) * a * ((a**5) * e + a * (1.0 - e))
    return math.copysign(mag, s)


def body_omega_to_pilot_dps(omega_rad_s: np.ndarray) -> np.ndarray:
    """Convert body angular velocity [wx, wy, wz] rad/s to pilot rates [roll, pitch, yaw] deg/s.

    CONTRACT.md:
      pilot_roll_dps  = -deg(wz)
      pilot_pitch_dps = +deg(wx)
      pilot_yaw_dps   = -deg(wy)
    """
    return np.array(
        [
            -math.degrees(float(omega_rad_s[2])),
            +math.degrees(float(omega_rad_s[0])),
            -math.degrees(float(omega_rad_s[1])),
        ],
        dtype=np.float64,
    )


def mix_quad_x(
    throttle: float,
    roll_cmd: float,
    pitch_cmd: float,
    yaw_cmd: float,
    airmode: bool = True,
) -> np.ndarray:
    """Quad-X Props-In mixer with optional Betaflight AirMode desaturation.

    CONTRACT.md:
      M0 (RR, CW)  = throttle - roll_cmd - pitch_cmd - yaw_cmd
      M1 (FR, CCW) = throttle - roll_cmd + pitch_cmd + yaw_cmd
      M2 (RL, CCW) = throttle + roll_cmd - pitch_cmd + yaw_cmd
      M3 (FL, CW)  = throttle + roll_cmd + pitch_cmd - yaw_cmd
    """
    mix = np.array(
        [
            -roll_cmd - pitch_cmd - yaw_cmd,
            -roll_cmd + pitch_cmd + yaw_cmd,
            +roll_cmd - pitch_cmd + yaw_cmd,
            +roll_cmd + pitch_cmd - yaw_cmd,
        ],
        dtype=np.float64,
    )

    if airmode:
        span = float(mix.max() - mix.min())
        if span > 1.0:
            mix = mix / span
        u = float(throttle) + mix
        u_max = float(u.max())
        if u_max > 1.0:
            u = u - (u_max - 1.0)
        u_min = float(u.min())
        if u_min < 0.0:
            u = u - u_min
        return np.clip(u, 0.0, 1.0)

    return np.clip(float(throttle) + mix, 0.0, 1.0)


@dataclass
class ControllerOutput:
    motor_cmd: np.ndarray
    setpoint_dps: np.ndarray
    gyro_dps: np.ndarray
    pid_p: np.ndarray
    pid_i: np.ndarray
    pid_d: np.ndarray


class FlightController:
    """Cascaded ANGLE/HORIZON/ACRO PID + FF + PT1 D-LPF + TPA + AirMode controller.

    Supports both 'betaflight' and 'arduino_ymfc' (250Hz loop quantization, MPU-6050
    gyro drift/noise, brushed MOSFET feel, no AirMode boost) architectures.
    """

    def __init__(
        self,
        params: PhysicsParams,
        pid: PIDConfig,
        rates: RatesConfig,
        seed: int = 77,
    ) -> None:
        self.params = params
        self.pid = pid.model_copy(deep=True)
        self.rates = rates.model_copy(deep=True)
        self._rng = np.random.default_rng(seed)

        self.i_term = np.zeros(3, dtype=np.float64)
        self.prev_gyro_dps = np.zeros(3, dtype=np.float64)
        self.prev_setpoint_dps = np.zeros(3, dtype=np.float64)
        self.d_filt = np.zeros(3, dtype=np.float64)
        self.ff_filt = np.zeros(3, dtype=np.float64)

        # Arduino YMFC-AL / MPU-6050 state
        self._loop_accum_s: float = 0.0
        self._gyro_bias_walk = np.zeros(3, dtype=np.float64)
        self._angle_est_bias = np.zeros(2, dtype=np.float64)
        self._last_output = ControllerOutput(
            motor_cmd=np.zeros(4, dtype=np.float64),
            setpoint_dps=np.zeros(3, dtype=np.float64),
            gyro_dps=np.zeros(3, dtype=np.float64),
            pid_p=np.zeros(3, dtype=np.float64),
            pid_i=np.zeros(3, dtype=np.float64),
            pid_d=np.zeros(3, dtype=np.float64),
        )

    def reset(self) -> None:
        self.i_term.fill(0.0)
        self.prev_gyro_dps.fill(0.0)
        self.prev_setpoint_dps.fill(0.0)
        self.d_filt.fill(0.0)
        self.ff_filt.fill(0.0)
        self._loop_accum_s = 0.0
        self._gyro_bias_walk.fill(0.0)
        self._angle_est_bias.fill(0.0)
        self._last_output = ControllerOutput(
            motor_cmd=np.zeros(4, dtype=np.float64),
            setpoint_dps=np.zeros(3, dtype=np.float64),
            gyro_dps=np.zeros(3, dtype=np.float64),
            pid_p=np.zeros(3, dtype=np.float64),
            pid_i=np.zeros(3, dtype=np.float64),
            pid_d=np.zeros(3, dtype=np.float64),
        )

    def update_config(
        self,
        params: PhysicsParams | None = None,
        pid: PIDConfig | None = None,
        rates: RatesConfig | None = None,
    ) -> None:
        if params is not None:
            self.params = params
        if pid is not None:
            self.pid = pid.model_copy(deep=True)
        if rates is not None:
            self.rates = rates.model_copy(deep=True)

    def compute_setpoint_dps(
        self,
        control: ControlInput,
        quaternion: np.ndarray,
    ) -> np.ndarray:
        """Compute target pilot rates [roll, pitch, yaw] deg/s from ControlInput & flight mode."""
        r = self.rates
        acro_roll = +betaflight_actual_rate(control.roll, r.center_dps[0], r.max_dps[0], r.expo[0])
        acro_pitch = -betaflight_actual_rate(control.pitch, r.center_dps[1], r.max_dps[1], r.expo[1])
        acro_yaw = +betaflight_actual_rate(control.yaw, r.center_dps[2], r.max_dps[2], r.expo[2])

        if control.flight_mode == "acro":
            return np.array([acro_roll, acro_pitch, acro_yaw], dtype=np.float64)

        euler_deg = quat_to_pilot_euler_deg(quaternion)
        # Apply slight MPU-6050 complementary filter drift on Arduino architecture
        roll_est = float(euler_deg[0]) + float(self._angle_est_bias[0])
        pitch_est = float(euler_deg[1]) + float(self._angle_est_bias[1])

        angle_limit = float(self.pid.angle_limit_deg)
        angle_gain = float(self.pid.angle_gain)

        target_roll_deg = +float(control.roll) * angle_limit
        target_pitch_deg = -float(control.pitch) * angle_limit

        angle_roll_dps = float(np.clip(angle_gain * (target_roll_deg - roll_est), -r.max_dps[0], r.max_dps[0]))
        angle_pitch_dps = float(np.clip(angle_gain * (target_pitch_deg - pitch_est), -r.max_dps[1], r.max_dps[1]))

        if control.flight_mode == "angle":
            return np.array([angle_roll_dps, angle_pitch_dps, acro_yaw], dtype=np.float64)

        # HORIZON mode: blend ANGLE near center stick into ACRO at outer deflection
        deflection = max(abs(float(control.roll)), abs(float(control.pitch)))
        transition = 0.75
        horizon_strength = max(0.0, min(1.0, 1.0 - deflection / transition))
        roll_dps = horizon_strength * angle_roll_dps + (1.0 - horizon_strength) * acro_roll
        pitch_dps = horizon_strength * angle_pitch_dps + (1.0 - horizon_strength) * acro_pitch
        return np.array([roll_dps, pitch_dps, acro_yaw], dtype=np.float64)

    def step(
        self,
        control: ControlInput,
        quaternion: np.ndarray,
        omega_body: np.ndarray,
        dt: float,
        on_ground: bool = False,
        deterministic: bool = False,
    ) -> ControllerOutput:
        """Advance flight controller by dt seconds and return motor commands + PID diagnostics."""
        is_arduino = self.params.controller_arch == "arduino_ymfc"

        # Disarmed: reset integrators and output zero
        if not control.arm:
            self.i_term.fill(0.0)
            self.d_filt.fill(0.0)
            self.ff_filt.fill(0.0)
            true_gyro = body_omega_to_pilot_dps(omega_body)
            self.prev_gyro_dps = true_gyro.copy()
            setpoint = self.compute_setpoint_dps(control, quaternion)
            self.prev_setpoint_dps = setpoint.copy()
            self._last_output = ControllerOutput(
                motor_cmd=np.zeros(4, dtype=np.float64),
                setpoint_dps=setpoint,
                gyro_dps=true_gyro,
                pid_p=np.zeros(3, dtype=np.float64),
                pid_i=np.zeros(3, dtype=np.float64),
                pid_d=np.zeros(3, dtype=np.float64),
            )
            return self._last_output

        # Arduino YMFC-style loop: run the controller at loop_hz (250 Hz) and hold the output in between
        effective_dt = dt
        if is_arduino:
            loop_period = 1.0 / max(float(self.params.loop_hz), 50.0)
            self._loop_accum_s += dt
            if self._loop_accum_s < loop_period:
                return self._last_output
            # Run one quantized Arduino control update
            effective_dt = self._loop_accum_s
            self._loop_accum_s = 0.0

        # Gyro in pilot convention plus Gaussian noise and bias (magnitudes are estimates)
        true_gyro_dps = body_omega_to_pilot_dps(omega_body)
        if deterministic:
            gyro_meas_dps = true_gyro_dps.copy()
        else:
            noise_std = float(self.params.gyro_noise_dps)
            if is_arduino:
                # MPU-6050 higher noise + slow bias random walk (thermal drift)
                noise_std = max(noise_std, 2.8)
                drift_sigma = 0.65 * math.sqrt(effective_dt)
                self._gyro_bias_walk = np.clip(
                    self._gyro_bias_walk + self._rng.normal(0.0, drift_sigma, size=3),
                    -4.5,
                    4.5,
                )
                self._angle_est_bias = np.clip(
                    self._angle_est_bias + self._rng.normal(0.0, 0.25 * math.sqrt(effective_dt), size=2),
                    -2.5,
                    2.5,
                )
                bias = float(self.params.gyro_bias_dps) + self._gyro_bias_walk
            else:
                bias = np.full(3, float(self.params.gyro_bias_dps), dtype=np.float64)

            gyro_meas_dps = true_gyro_dps + bias + self._rng.normal(0.0, noise_std, size=3)

        setpoint_dps = self.compute_setpoint_dps(control, quaternion)
        error_dps = setpoint_dps - gyro_meas_dps

        # TPA (Throttle PID Attenuation) above breakpoint
        tpa_factor = 1.0
        if control.throttle > self.pid.tpa_breakpoint:
            frac = (control.throttle - self.pid.tpa_breakpoint) / max(1.0 - self.pid.tpa_breakpoint, 1e-4)
            tpa_factor = max(0.20, 1.0 - float(self.pid.tpa_rate) * frac)

        # PT1 D-term lowpass filter coefficient
        d_lpf_hz = float(self.pid.d_lpf_hz)
        if is_arduino:
            # MPU-6050 DLPF at ~42Hz introduces noticeably slower D response
            d_lpf_hz = min(d_lpf_hz, 45.0)
        rc_d = 1.0 / (2.0 * math.pi * max(d_lpf_hz, 1.0))
        alpha_d = effective_dt / (rc_d + effective_dt)

        # Gentle PT1 smoothing on feedforward derivative (~65 Hz)
        rc_ff = 1.0 / (2.0 * math.pi * 65.0)
        alpha_ff = effective_dt / (rc_ff + effective_dt)

        p_out = np.zeros(3, dtype=np.float64)
        i_out = np.zeros(3, dtype=np.float64)
        d_out = np.zeros(3, dtype=np.float64)
        ff_out = np.zeros(3, dtype=np.float64)

        freeze_i = on_ground and control.throttle < 0.06
        inv_dt = 1.0 / max(effective_dt, 1e-5)

        for ax in range(3):
            kp, ki, kd, kff = pid_gains_si(self.pid, ax)

            # P term (TPA attenuated)
            p_out[ax] = kp * error_dps[ax] * tpa_factor

            # I term with anti-windup and stick-transient I-term relax
            sp_deriv = (setpoint_dps[ax] - self.prev_setpoint_dps[ax]) * inv_dt
            if not freeze_i:
                relax = max(0.0, 1.0 - abs(sp_deriv) / 8000.0)
                self.i_term[ax] += ki * error_dps[ax] * effective_dt * relax
                self.i_term[ax] = float(np.clip(self.i_term[ax], -0.35, 0.35))
            else:
                self.i_term[ax] *= 0.92
            i_out[ax] = self.i_term[ax]

            # D term on measurement (avoids setpoint derivative kick) + PT1 LPF + TPA
            d_raw = -(gyro_meas_dps[ax] - self.prev_gyro_dps[ax]) * inv_dt
            self.d_filt[ax] += alpha_d * (d_raw - self.d_filt[ax])
            d_out[ax] = kd * self.d_filt[ax] * tpa_factor

            # Feedforward (attenuated on Arduino YMFC which lacks modern Betaflight FF)
            self.ff_filt[ax] += alpha_ff * (sp_deriv - self.ff_filt[ax])
            ff_mult = 0.25 if is_arduino else 1.0
            ff_out[ax] = kff * self.ff_filt[ax] * ff_mult

        self.prev_gyro_dps = gyro_meas_dps.copy()
        self.prev_setpoint_dps = setpoint_dps.copy()

        total_cmd = p_out + i_out + d_out + ff_out
        if is_arduino:
            # Slightly softer output authority & 8-bit PWM quantization (~255 steps)
            total_cmd = np.clip(total_cmd, -0.55, 0.55)

        # Suppress AirMode boost while sitting idle on the ground at zero throttle
        use_airmode = (not is_arduino) and not (on_ground and control.throttle < 0.04)
        motor_cmd = mix_quad_x(
            throttle=control.throttle,
            roll_cmd=float(total_cmd[0]),
            pitch_cmd=float(total_cmd[1]),
            yaw_cmd=float(total_cmd[2]),
            airmode=use_airmode,
        )

        if is_arduino:
            # 8-bit timer PWM on the ATmega328P: 255 duty steps
            motor_cmd = np.round(motor_cmd * 255.0) / 255.0

        self._last_output = ControllerOutput(
            motor_cmd=motor_cmd,
            setpoint_dps=setpoint_dps,
            gyro_dps=gyro_meas_dps,
            pid_p=p_out,
            pid_i=i_out,
            pid_d=d_out,
        )
        return self._last_output
