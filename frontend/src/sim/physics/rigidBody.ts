/**
 * 6-DOF rigid body: Newton-Euler equations with a unit quaternion, integrated with classic RK4.
 * Mirrors backend/app/physics/rigid_body.py.
 *
 *   m dv/dt = R(q) [0, T, 0] + F_drag - m g          (world frame)
 *   J dw/dt = tau - w x (J w)                        (body frame, Euler's equations)
 *   dq/dt   = 1/2 q * [w, 0]
 */
import { GRAVITY } from './constants';
import {
  cross,
  normalizeQuat,
  quatMul,
  quatToRotMatrix,
  rotBodyToWorld,
  rotWorldToBody,
  type Mat3,
  type Quat,
  type Vec3,
} from './math';

export interface RigidBodyState {
  position: Vec3;
  velocity: Vec3;
  quaternion: Quat;
  /** Body rates [wx, wy, wz] in rad/s. */
  angularVelocity: Vec3;
  /** RK4-averaged world acceleration of the last step. */
  acceleration: Vec3;
  dragForceWorld: Vec3;
}

export function restingBody(position: Vec3, quaternion: Quat): RigidBodyState {
  return {
    position: [...position],
    velocity: [0, 0, 0],
    quaternion: [...quaternion],
    angularVelocity: [0, 0, 0],
    acceleration: [0, 0, 0],
    dragForceWorld: [0, 0, 0],
  };
}

/** Linear (induced inflow) plus quadratic (parasitic) drag in the body frame, returned in world frame. */
export function aeroDragWorld(velWorld: Vec3, windWorld: Vec3, R: Mat3, dragCoeffs: Vec3): Vec3 {
  const vRel = rotWorldToBody(R, [velWorld[0] - windWorld[0], velWorld[1] - windWorld[1], velWorld[2] - windWorld[2]]);
  const f: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) f[i] = -dragCoeffs[i] * vRel[i] - 0.12 * dragCoeffs[i] * vRel[i] * Math.abs(vRel[i]);
  return rotBodyToWorld(R, f);
}

export interface StepInputs {
  thrustN: number;
  bodyTorque: Vec3;
  windWorld: Vec3;
  massKg: number;
  inertiaDiag: Vec3;
  dragCoeffs: Vec3;
  angularDragCoeffs: Vec3;
}

type Deriv = [Vec3, Vec3, Quat, Vec3, Vec3];

export function rk4Step(s: RigidBodyState, inp: StepInputs, dt: number): RigidBodyState {
  const invMass = 1 / Math.max(inp.massKg, 1e-4);
  const j = inp.inertiaDiag.map((v) => Math.max(v, 1e-8)) as Vec3;
  // Rotational damping, capped so tiny airframes are not over-damped by the default values.
  const cAng = inp.angularDragCoeffs.map((c, i) => Math.min(Math.max(c, 0), 1.5 * j[i])) as Vec3;

  const derivatives = (vel: Vec3, q: Quat, w: Vec3): Deriv => {
    const qu = normalizeQuat(q);
    const R = quatToRotMatrix(qu);
    const thrustW = rotBodyToWorld(R, [0, inp.thrustN, 0]);
    const dragW = aeroDragWorld(vel, inp.windWorld, R, inp.dragCoeffs);
    const acc: Vec3 = [
      (thrustW[0] + dragW[0]) * invMass,
      (thrustW[1] + dragW[1]) * invMass - GRAVITY,
      (thrustW[2] + dragW[2]) * invMass,
    ];
    const qDot = quatMul(qu, [w[0], w[1], w[2], 0]).map((v) => 0.5 * v) as Quat;
    const gyro = cross(w, [j[0] * w[0], j[1] * w[1], j[2] * w[2]]);
    const wDot: Vec3 = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const tauDrag = -cAng[i] * w[i] - 0.1 * cAng[i] * w[i] * Math.abs(w[i]);
      wDot[i] = (inp.bodyTorque[i] + tauDrag - gyro[i]) / j[i];
    }
    return [vel, acc, qDot, wDot, dragW];
  };

  const add3 = (a: Vec3, b: Vec3, h: number): Vec3 => [a[0] + h * b[0], a[1] + h * b[1], a[2] + h * b[2]];
  const addQ = (a: Quat, b: Quat, h: number): Quat =>
    normalizeQuat([a[0] + h * b[0], a[1] + h * b[1], a[2] + h * b[2], a[3] + h * b[3]]);

  const p0 = s.position;
  const v0 = s.velocity;
  const q0 = s.quaternion;
  const w0 = s.angularVelocity;
  const k1 = derivatives(v0, q0, w0);
  const k2 = derivatives(add3(v0, k1[1], dt / 2), addQ(q0, k1[2], dt / 2), add3(w0, k1[3], dt / 2));
  const k3 = derivatives(add3(v0, k2[1], dt / 2), addQ(q0, k2[2], dt / 2), add3(w0, k2[3], dt / 2));
  const k4 = derivatives(add3(v0, k3[1], dt), addQ(q0, k3[2], dt), add3(w0, k3[3], dt));

  const avg3 = (i: 0 | 1 | 3): Vec3 =>
    [0, 1, 2].map((c) => (k1[i][c] + 2 * k2[i][c] + 2 * k3[i][c] + k4[i][c]) / 6) as Vec3;
  const dq = [0, 1, 2, 3].map((c) => (k1[2][c] + 2 * k2[2][c] + 2 * k3[2][c] + k4[2][c]) / 6) as Quat;
  const acc = avg3(1);

  return {
    position: add3(p0, avg3(0), dt),
    velocity: add3(v0, acc, dt),
    quaternion: addQ(q0, dq, dt),
    angularVelocity: add3(w0, avg3(3), dt),
    acceleration: acc,
    dragForceWorld: k1[4],
  };
}
