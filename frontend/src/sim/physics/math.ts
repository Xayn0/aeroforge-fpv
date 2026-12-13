/**
 * Vector, quaternion and rotation helpers for the local solver.
 * Mirrors backend/app/physics/rigid_body.py. Frame: X right, Y up, Z back (Three.js);
 * quaternions are [x, y, z, w] and rotate body vectors into the world frame.
 */

export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];
export type Quat = [number, number, number, number];
/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const RAD2DEG = 180 / Math.PI;

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len < 1e-12) return [0, 0, 0, 1];
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/** Rotation by `yawRad` about world +Y (counter-clockwise seen from above). */
export function quatFromYaw(yawRad: number): Quat {
  const half = yawRad * 0.5;
  return [0, Math.sin(half), 0, Math.cos(half)];
}

/** Hamilton product q1 * q2. */
export function quatMul(a: Quat, b: Quat): Quat {
  const [x1, y1, z1, w1] = a;
  const [x2, y2, z2, w2] = b;
  return [
    w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
    w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
    w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
    w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2,
  ];
}

/** Rotation matrix R(q) mapping body vectors to world vectors. */
export function quatToRotMatrix(q: Quat): Mat3 {
  const [x, y, z, w] = normalizeQuat(q);
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;
  return [
    1 - 2 * (yy + zz),
    2 * (xy - wz),
    2 * (xz + wy),
    2 * (xy + wz),
    1 - 2 * (xx + zz),
    2 * (yz - wx),
    2 * (xz - wy),
    2 * (yz + wx),
    1 - 2 * (xx + yy),
  ];
}

export function rotBodyToWorld(R: Mat3, v: Vec3): Vec3 {
  return [
    R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
    R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
    R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
  ];
}

export function rotWorldToBody(R: Mat3, v: Vec3): Vec3 {
  return [
    R[0] * v[0] + R[3] * v[1] + R[6] * v[2],
    R[1] * v[0] + R[4] * v[1] + R[7] * v[2],
    R[2] * v[0] + R[5] * v[1] + R[8] * v[2],
  ];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function norm3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

/**
 * Pilot Euler angles [roll (+ right wing down), pitch (+ nose up), yaw (+ nose right)] in degrees.
 * Same extraction as quat_to_pilot_euler_deg in the backend, including the gimbal-lock branch.
 */
export function eulerPilotDegFromRot(R: Mat3): Vec3 {
  const sinPitch = clamp(-R[5], -1, 1);
  const pitch = Math.asin(sinPitch);
  let roll: number;
  let yaw: number;
  if (Math.abs(sinPitch) < 0.9999) {
    roll = Math.atan2(-R[3], R[4]);
    yaw = Math.atan2(-R[2], R[8]);
  } else {
    roll = 0;
    yaw = -Math.atan2(-R[6], R[0]);
  }
  return [roll * RAD2DEG, pitch * RAD2DEG, yaw * RAD2DEG];
}

/**
 * Small seeded PRNG (mulberry32) with a Box-Muller normal sampler. The backend uses NumPy's
 * generator, so the noise sequences differ, but the statistics (zero mean, given sigma) match.
 */
export class SeededRandom {
  private state: number;
  private spare: number | null = null;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  uniform(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  normal(mean = 0, sigma = 1): number {
    if (sigma === 0) return mean;
    if (this.spare !== null) {
      const s = this.spare;
      this.spare = null;
      return mean + sigma * s;
    }
    let u = 0;
    while (u <= 1e-12) u = this.uniform();
    const v = this.uniform();
    const r = Math.sqrt(-2 * Math.log(u));
    this.spare = r * Math.sin(2 * Math.PI * v);
    return mean + sigma * r * Math.cos(2 * Math.PI * v);
  }
}
