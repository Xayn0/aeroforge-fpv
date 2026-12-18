/**
 * Rate controller: ANGLE / HORIZON / ACRO setpoints, PID with feedforward, D-term low-pass,
 * TPA, I-term relax and the quad-X mixer with AirMode. Mirrors backend/app/physics/flight_controller.py.
 */
import type { ControlInput, PhysicsParams, PIDConfig, RatesConfig } from '../../types/drone';
import { DTERM_SCALE, FFTERM_SCALE, ITERM_SCALE, PTERM_SCALE, YAW_SCALE_MULT } from './constants';
import {
  clamp,
  eulerPilotDegFromRot,
  quatToRotMatrix,
  RAD2DEG,
  SeededRandom,
  type Quat,
  type Vec3,
  type Vec4,
} from './math';

/** Betaflight "Actual" rates: centre sensitivity, max rate and expo, symmetric in the stick. */
export function actualRate(stick: number, centerDps: number, maxDps: number, expo: number): number {
  const s = clamp(stick, -1, 1);
  if (s === 0) return 0;
  const a = Math.abs(s);
  const effMax = Math.max(maxDps, centerDps);
  const e = clamp(expo, 0, 1);
  const mag = centerDps * a + (effMax - centerDps) * a * (a ** 5 * e + a * (1 - e));
  return Math.sign(s) * mag;
}

/** Body rates [wx, wy, wz] (rad/s) to pilot rates [roll, pitch, yaw] (deg/s). */
export function bodyOmegaToPilotDps(omega: Vec3): Vec3 {
  return [-omega[2] * RAD2DEG, omega[0] * RAD2DEG, -omega[1] * RAD2DEG];
}

/** Quad-X props-in mixer. AirMode scales the correction into [0, 1] instead of clipping it. */
export function mixQuadX(throttle: number, roll: number, pitch: number, yaw: number, airmode = true): Vec4 {
  let mix: Vec4 = [-roll - pitch - yaw, -roll + pitch + yaw, roll - pitch + yaw, roll + pitch - yaw];
  if (!airmode) return mix.map((m) => clamp(throttle + m, 0, 1)) as Vec4;
  const span = Math.max(...mix) - Math.min(...mix);
  if (span > 1) mix = mix.map((m) => m / span) as Vec4;
  let u = mix.map((m) => throttle + m) as Vec4;
  const uMax = Math.max(...u);
  if (uMax > 1) u = u.map((x) => x - (uMax - 1)) as Vec4;
  const uMin = Math.min(...u);
  if (uMin < 0) u = u.map((x) => x - uMin) as Vec4;
  return u.map((x) => clamp(x, 0, 1)) as Vec4;
}

function gains(pid: PIDConfig, axis: number): [number, number, number, number] {
  const a = axis === 0 ? pid.roll : axis === 1 ? pid.pitch : pid.yaw;
  const mult = axis === 2 ? YAW_SCALE_MULT : 1;
  return [a.p * PTERM_SCALE * mult, a.i * ITERM_SCALE * mult, a.d * DTERM_SCALE * mult, a.ff * FFTERM_SCALE * mult];
}

export interface ControllerOutput {
  motorCmd: Vec4;
  setpointDps: Vec3;
  gyroDps: Vec3;
  pidP: Vec3;
  pidI: Vec3;
  pidD: Vec3;
}

function zeroOutput(): ControllerOutput {
  return {
    motorCmd: [0, 0, 0, 0],
    setpointDps: [0, 0, 0],
    gyroDps: [0, 0, 0],
    pidP: [0, 0, 0],
    pidI: [0, 0, 0],
    pidD: [0, 0, 0],
  };
}

export class FlightController {
  iTerm: Vec3 = [0, 0, 0];
  prevGyroDps: Vec3 = [0, 0, 0];
  prevSetpointDps: Vec3 = [0, 0, 0];
  private dFilt: Vec3 = [0, 0, 0];
  private ffFilt: Vec3 = [0, 0, 0];
  // Arduino (YMFC-style) loop timing, gyro drift and attitude-estimate drift.
  private loopAccumS = 0;
  private gyroBiasWalk: Vec3 = [0, 0, 0];
  private angleEstBias: [number, number] = [0, 0];
  private lastOutput: ControllerOutput = zeroOutput();
  private rng: SeededRandom;

  constructor(
    public params: PhysicsParams,
    public pid: PIDConfig,
    public rates: RatesConfig,
    seed = 77,
  ) {
    this.rng = new SeededRandom(seed);
  }

  reset(): void {
    this.iTerm = [0, 0, 0];
    this.prevGyroDps = [0, 0, 0];
    this.prevSetpointDps = [0, 0, 0];
    this.dFilt = [0, 0, 0];
    this.ffFilt = [0, 0, 0];
    this.loopAccumS = 0;
    this.gyroBiasWalk = [0, 0, 0];
    this.angleEstBias = [0, 0];
    this.lastOutput = zeroOutput();
  }

  /** Re-seed controller memory from a solver snapshot (I-term and gyro history). */
  restore(iTerm: Vec3, gyroDps: Vec3, setpointDps: Vec3): void {
    this.reset();
    this.iTerm = iTerm.map((v) => clamp(v, -0.35, 0.35)) as Vec3;
    this.prevGyroDps = [...gyroDps];
    this.prevSetpointDps = [...setpointDps];
  }

  computeSetpointDps(control: ControlInput, quat: Quat): Vec3 {
    const r = this.rates;
    const acroRoll = actualRate(control.roll, r.center_dps[0], r.max_dps[0], r.expo[0]);
    // Stick forward (+pitch) asks for nose down, i.e. a negative pilot pitch rate.
    const acroPitch = -actualRate(control.pitch, r.center_dps[1], r.max_dps[1], r.expo[1]);
    const acroYaw = actualRate(control.yaw, r.center_dps[2], r.max_dps[2], r.expo[2]);
    if (control.flight_mode === 'acro') return [acroRoll, acroPitch, acroYaw];

    const euler = eulerPilotDegFromRot(quatToRotMatrix(quat));
    const rollEst = euler[0] + this.angleEstBias[0];
    const pitchEst = euler[1] + this.angleEstBias[1];
    const limit = this.pid.angle_limit_deg;
    const k = this.pid.angle_gain;
    const angleRoll = clamp(k * (control.roll * limit - rollEst), -r.max_dps[0], r.max_dps[0]);
    const anglePitch = clamp(k * (-control.pitch * limit - pitchEst), -r.max_dps[1], r.max_dps[1]);
    if (control.flight_mode === 'angle') return [angleRoll, anglePitch, acroYaw];

    // HORIZON: self-level near centre stick, blend into acro towards full deflection.
    const deflection = Math.max(Math.abs(control.roll), Math.abs(control.pitch));
    const h = clamp(1 - deflection / 0.75, 0, 1);
    return [h * angleRoll + (1 - h) * acroRoll, h * anglePitch + (1 - h) * acroPitch, acroYaw];
  }

  step(control: ControlInput, quat: Quat, omegaBody: Vec3, dt: number, onGround = false): ControllerOutput {
    const isArduino = this.params.controller_arch === 'arduino_ymfc';

    if (!control.arm) {
      this.iTerm = [0, 0, 0];
      this.dFilt = [0, 0, 0];
      this.ffFilt = [0, 0, 0];
      const gyro = bodyOmegaToPilotDps(omegaBody);
      const sp = this.computeSetpointDps(control, quat);
      this.prevGyroDps = [...gyro];
      this.prevSetpointDps = [...sp];
      this.lastOutput = { ...zeroOutput(), setpointDps: sp, gyroDps: gyro };
      return this.lastOutput;
    }

    // Arduino: run the loop at loop_hz and hold the last output in between.
    let effDt = dt;
    if (isArduino) {
      const period = 1 / Math.max(this.params.loop_hz, 50);
      this.loopAccumS += dt;
      if (this.loopAccumS < period) return this.lastOutput;
      effDt = this.loopAccumS;
      this.loopAccumS = 0;
    }

    // Gyro measurement: noise and bias (MPU-6050 adds a slow random-walk drift).
    const trueGyro = bodyOmegaToPilotDps(omegaBody);
    let noiseStd = this.params.gyro_noise_dps;
    let bias: Vec3 = [this.params.gyro_bias_dps, this.params.gyro_bias_dps, this.params.gyro_bias_dps];
    if (isArduino) {
      noiseStd = Math.max(noiseStd, 2.8);
      const sigma = 0.65 * Math.sqrt(effDt);
      this.gyroBiasWalk = this.gyroBiasWalk.map((b) => clamp(b + this.rng.normal(0, sigma), -4.5, 4.5)) as Vec3;
      const sigmaAngle = 0.25 * Math.sqrt(effDt);
      this.angleEstBias = this.angleEstBias.map((b) => clamp(b + this.rng.normal(0, sigmaAngle), -2.5, 2.5)) as [
        number,
        number,
      ];
      bias = bias.map((b, i) => b + this.gyroBiasWalk[i]) as Vec3;
    }
    const gyro = trueGyro.map((g, i) => g + bias[i] + this.rng.normal(0, noiseStd)) as Vec3;

    const sp = this.computeSetpointDps(control, quat);
    const pid = this.pid;

    let tpa = 1;
    if (control.throttle > pid.tpa_breakpoint) {
      const frac = (control.throttle - pid.tpa_breakpoint) / Math.max(1 - pid.tpa_breakpoint, 1e-4);
      tpa = Math.max(0.2, 1 - pid.tpa_rate * frac);
    }
    // MPU-6050 DLPF limits the useful D-term bandwidth on the Arduino build.
    const dLpfHz = isArduino ? Math.min(pid.d_lpf_hz, 45) : pid.d_lpf_hz;
    const rcD = 1 / (2 * Math.PI * Math.max(dLpfHz, 1));
    const alphaD = effDt / (rcD + effDt);
    const rcFf = 1 / (2 * Math.PI * 65);
    const alphaFf = effDt / (rcFf + effDt);
    const freezeI = onGround && control.throttle < 0.06;
    const invDt = 1 / Math.max(effDt, 1e-5);

    const pOut: Vec3 = [0, 0, 0];
    const iOut: Vec3 = [0, 0, 0];
    const dOut: Vec3 = [0, 0, 0];
    const total: Vec3 = [0, 0, 0];
    for (let ax = 0; ax < 3; ax++) {
      const [kp, ki, kd, kff] = gains(pid, ax);
      const err = sp[ax] - gyro[ax];
      pOut[ax] = kp * err * tpa;

      const spDeriv = (sp[ax] - this.prevSetpointDps[ax]) * invDt;
      if (!freezeI) {
        const relax = Math.max(0, 1 - Math.abs(spDeriv) / 8000);
        this.iTerm[ax] = clamp(this.iTerm[ax] + ki * err * effDt * relax, -0.35, 0.35);
      } else {
        this.iTerm[ax] *= 0.92;
      }
      iOut[ax] = this.iTerm[ax];

      // D on measurement (no derivative kick from stick moves), PT1 filtered.
      const dRaw = -(gyro[ax] - this.prevGyroDps[ax]) * invDt;
      this.dFilt[ax] += alphaD * (dRaw - this.dFilt[ax]);
      dOut[ax] = kd * this.dFilt[ax] * tpa;

      this.ffFilt[ax] += alphaFf * (spDeriv - this.ffFilt[ax]);
      const ff = kff * this.ffFilt[ax] * (isArduino ? 0.25 : 1);
      total[ax] = pOut[ax] + iOut[ax] + dOut[ax] + ff;
      if (isArduino) total[ax] = clamp(total[ax], -0.55, 0.55);
    }
    this.prevGyroDps = [...gyro];
    this.prevSetpointDps = [...sp];

    // No AirMode on the Arduino build, and none while idling on the ground.
    const airmode = !isArduino && !(onGround && control.throttle < 0.04);
    let motorCmd = mixQuadX(control.throttle, total[0], total[1], total[2], airmode);
    if (isArduino) motorCmd = motorCmd.map((u) => Math.round(u * 255) / 255) as Vec4;

    this.lastOutput = { motorCmd, setpointDps: sp, gyroDps: gyro, pidP: pOut, pidI: iOut, pidD: dOut };
    return this.lastOutput;
  }
}
