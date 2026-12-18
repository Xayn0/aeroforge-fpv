/**
 * Motors, props, ground effect, propwash and battery drain. Mirrors backend/app/physics/propulsion.py.
 *
 * Quad-X "props in" layout (Betaflight motor order), body frame X right / Y up / Z back:
 *   M0 rear-right  (+Lx, +Lz) CW     M1 front-right (+Lx, -Lz) CCW
 *   M2 rear-left   (-Lx, +Lz) CCW    M3 front-left  (-Lx, -Lz) CW
 */
import type { PhysicsParams } from '../../types/drone';
import { avionicsPowerW, ocvPerCell, solveBatteryLoad } from './battery';
import { GRAVITY } from './constants';
import { clamp, SeededRandom, type Vec3, type Vec4 } from './math';

/**
 * Cheeseman-Bennett ground effect T_IGE / T_OGE = 1 / (1 - (R / 4z)^2), floored near the
 * ground and faded smoothly to 1.0 between 2.5 R and 4 R. Ducts get a 25 % larger effect (estimate).
 */
export function groundEffectFactor(zAgl: number, propRadiusM: number, strength = 1.0, ducted = false): number {
  const r = Math.max(propRadiusM, 1e-3);
  const h = Math.max(0, zAgl);
  if (h >= 4 * r || strength <= 0) return 1.0;
  const hEff = Math.max(h, r * 0.6);
  const ratio = r / (4 * hEff);
  const denom = Math.max(0.58, 1 - ratio * ratio);
  const rawBoost = 1 / denom - 1;
  let fade = 1.0;
  if (h > 2.5 * r) {
    const u = (h - 2.5 * r) / (1.5 * r);
    fade = 1 - (3 * u * u - 2 * u * u * u);
  }
  return 1 + rawBoost * strength * (ducted ? 1.25 : 1.0) * fade;
}

export interface MotorWrenches {
  thrustN: Vec4;
  torqueQ: Vec4;
  /** Body torque [tau_x, tau_y, tau_z] in N m. */
  bodyTorque: Vec3;
}

/** T_i = k_T w_i^2 (times ground effect), Q_i = k_Q w_i^2, and the resulting body torque. */
export function motorWrenches(omega: Vec4, p: PhysicsParams, kGe = 1.0): MotorWrenches {
  const thrustN: Vec4 = [0, 0, 0, 0];
  const torqueQ: Vec4 = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    const w2 = omega[i] * omega[i];
    thrustN[i] = p.motor_kt_thrust * kGe * w2;
    torqueQ[i] = p.motor_kq_torque * w2;
  }
  const tauX = p.arm_lz_m * (thrustN[1] + thrustN[3] - thrustN[0] - thrustN[2]);
  const tauY = torqueQ[0] + torqueQ[3] - torqueQ[1] - torqueQ[2];
  const tauZ = p.arm_lx_m * (thrustN[0] + thrustN[1] - thrustN[2] - thrustN[3]);
  return { thrustN, torqueQ, bodyTorque: [tauX, tauY, tauZ] };
}

export interface PropulsionOutput {
  omega: Vec4;
  motorRpm: Vec4;
  motorNorm: Vec4;
  thrustN: Vec4;
  totalThrustN: number;
  bodyTorque: Vec3;
  propwashTorque: Vec3;
  propwashIntensity: number;
  groundEffect: number;
}

/** Four first-order motors, the battery and the propwash disturbance. */
export class PropulsionSystem {
  omega: Vec4 = [0, 0, 0, 0];
  soc = 1.0;
  mahUsed = 0;
  vTerm: number;
  currentA = 0;
  powerW = 0;
  private propwashPhase = 0;
  private rng: SeededRandom;

  constructor(
    public params: PhysicsParams,
    seed = 42,
  ) {
    this.rng = new SeededRandom(seed);
    this.vTerm = params.battery_cells * ocvPerCell(1, params.battery_chemistry);
  }

  reset(freshBattery = true, soc?: number): void {
    const p = this.params;
    this.omega = [0, 0, 0, 0];
    if (soc !== undefined) {
      this.soc = clamp(soc, 0, 1);
      this.mahUsed = (1 - this.soc) * p.battery_capacity_mah;
    } else if (freshBattery) {
      this.soc = 1;
      this.mahUsed = 0;
    }
    this.vTerm = p.battery_cells * ocvPerCell(this.soc, p.battery_chemistry);
    this.currentA = 0;
    this.powerW = 0;
    this.propwashPhase = 0;
  }

  /** Change the state of charge without touching motor speeds. */
  setSoc(soc: number): void {
    const p = this.params;
    this.soc = clamp(soc, 0, 1);
    this.mahUsed = (1 - this.soc) * p.battery_capacity_mah;
    const vOc = p.battery_cells * ocvPerCell(this.soc, p.battery_chemistry);
    if (this.powerW > 0) {
      const load = solveBatteryLoad(vOc, p.battery_internal_r_ohm, this.powerW, p.battery_cells);
      this.vTerm = load.vTerm;
      this.currentA = load.currentA;
      this.powerW = load.powerW;
    } else {
      this.vTerm = vOc;
    }
  }

  /** Loaded top speed scales with terminal voltage (relative to 4.2 V per cell). */
  maxOmegaAtVoltage(vTerm = this.vTerm): number {
    const vFull = this.params.battery_cells * 4.2;
    return this.params.motor_omega_max * clamp(vTerm / Math.max(vFull, 1), 0.5, 1.05);
  }

  step(motorCmd: Vec4, armed: boolean, dt: number, zAgl: number, velWorld: Vec3, massKg: number): PropulsionOutput {
    const p = this.params;
    const cmd = motorCmd.map((c) => clamp(c, 0, 1)) as Vec4;

    // Brushed-motor MOSFET deadband (NanoBuzz): nothing happens below db duty.
    const db = p.mosfet_deadband;
    if (db > 0) {
      for (let i = 0; i < 4; i++) cmd[i] = cmd[i] < db ? 0 : (cmd[i] - db) / Math.max(1 - db, 1e-4);
    }

    const omegaMaxEff = this.maxOmegaAtVoltage(this.vTerm);
    const target: Vec4 = [0, 0, 0, 0];
    if (armed && this.soc > 0) {
      const idleEff = Math.min(p.motor_omega_idle, omegaMaxEff * 0.4);
      for (let i = 0; i < 4; i++) {
        target[i] = idleEff + cmd[i] * Math.max(0, omegaMaxEff - idleEff);
        if (db > 0 && cmd[i] <= 0) target[i] = idleEff * 0.4;
      }
    }

    // Exact solution of the first-order lag over one step.
    const alpha = 1 - Math.exp(-dt / Math.max(p.motor_tau_s, 1e-4));
    for (let i = 0; i < 4; i++) this.omega[i] = Math.max(0, this.omega[i] + alpha * (target[i] - this.omega[i]));

    const kGe = groundEffectFactor(zAgl, p.prop_radius_m, p.ground_effect_strength, p.ducted);
    const { thrustN, torqueQ, bodyTorque } = motorWrenches(this.omega, p, kGe);
    const totalThrustN = thrustN[0] + thrustN[1] + thrustN[2] + thrustN[3];
    const rpmFactor = 60 / (2 * Math.PI);
    const motorRpm = this.omega.map((w) => w * rpmFactor) as Vec4;
    const motorNorm = this.omega.map((w) => clamp(w / Math.max(p.motor_omega_max, 1), 0, 1)) as Vec4;

    // Electrical power and battery sag.
    let pShaft = 0;
    for (let i = 0; i < 4; i++) pShaft += torqueQ[i] * this.omega[i];
    const pElec = pShaft / Math.max(p.motor_efficiency, 0.1) + avionicsPowerW(p.battery_cells);
    const vOc = p.battery_cells * ocvPerCell(this.soc, p.battery_chemistry);
    const load = solveBatteryLoad(vOc, p.battery_internal_r_ohm, pElec, p.battery_cells);
    this.vTerm = load.vTerm;
    this.currentA = load.currentA;
    this.powerW = load.powerW;
    const dMah = ((this.currentA * dt) / 3600) * 1000;
    this.mahUsed += dMah;
    this.soc = clamp(this.soc - dMah / Math.max(p.battery_capacity_mah, 1), 0, 1);

    // Propwash: heuristic roll/pitch buffeting when descending fast through the own wake.
    const vy = velWorld[1];
    const vHoriz = Math.hypot(velWorld[0], velWorld[2]);
    const propwashTorque: Vec3 = [0, 0, 0];
    let propwashIntensity = 0;
    if (armed && vy < -1.8) {
      const descent = clamp((-vy - 1.8) / 5.0, 0, 1);
      const horiz = Math.exp(-((vHoriz / 4.5) ** 2));
      const avgNorm = (motorNorm[0] + motorNorm[1] + motorNorm[2] + motorNorm[3]) / 4;
      propwashIntensity = clamp(descent * horiz * (0.35 + 0.65 * avgNorm), 0, 1);
      if (propwashIntensity > 1e-4 && p.propwash_sensitivity > 0) {
        this.propwashPhase += dt * 2 * Math.PI * (14 + 10 * propwashIntensity);
        const ph = this.propwashPhase;
        const scale =
          0.16 * massKg * GRAVITY * Math.max(p.arm_lx_m, p.arm_lz_m) * propwashIntensity * p.propwash_sensitivity;
        const oscPitch = Math.sin(ph) + 0.45 * Math.sin(1.73 * ph + 0.9);
        const oscRoll = Math.cos(1.27 * ph + 0.4) + 0.45 * Math.sin(2.11 * ph);
        propwashTorque[0] = scale * (oscPitch + this.rng.normal(0, 0.35));
        propwashTorque[2] = scale * (oscRoll + this.rng.normal(0, 0.35));
        propwashTorque[1] = 0.15 * scale * Math.sin(0.9 * ph);
      }
    }

    return {
      omega: [...this.omega] as Vec4,
      motorRpm,
      motorNorm,
      thrustN,
      totalThrustN,
      bodyTorque,
      propwashTorque,
      propwashIntensity,
      groundEffect: kGe,
    };
  }
}
