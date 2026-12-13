/** Closed-form checks for the individual solver modules (same cases as the backend tests). */
import { describe, expect, it } from 'vitest';
import { ControllerEngine } from '../../input/controllerEngine';
import { FALLBACK_DRONE_CONFIGS } from '../localPhysics';
import { GRAVITY } from '../physics/constants';
import { actualRate, bodyOmegaToPilotDps, mixQuadX } from '../physics/controller';
import { quatToRotMatrix, rotBodyToWorld, SeededRandom, type Quat, type Vec3 } from '../physics/math';
import { groundEffectFactor, motorWrenches } from '../physics/propulsion';
import { restingBody, rk4Step, type RigidBodyState, type StepInputs } from '../physics/rigidBody';

const free: StepInputs = {
  thrustN: 0,
  bodyTorque: [0, 0, 0],
  windWorld: [0, 0, 0],
  massKg: 1,
  inertiaDiag: [1, 1, 1],
  dragCoeffs: [0, 0, 0],
  angularDragCoeffs: [0, 0, 0],
};

function integrate(s: RigidBodyState, inp: StepInputs, dt: number, t: number): RigidBodyState {
  for (let i = 0; i < Math.round(t / dt); i++) s = rk4Step(s, inp, dt);
  return s;
}

describe('rigid body', () => {
  it('free fall: y = y0 - g t^2 / 2', () => {
    const s = integrate(restingBody([0, 50, 0], [0, 0, 0, 1]), free, 1e-3, 2);
    expect(s.position[1]).toBeCloseTo(50 - 0.5 * GRAVITY * 4, 9);
    expect(s.velocity[1]).toBeCloseTo(-GRAVITY * 2, 9);
  });

  it('tilted hover thrust gives g tan(theta) forward acceleration and no vertical acceleration', () => {
    const theta = (30 * Math.PI) / 180;
    const q: Quat = [Math.sin(-theta / 2), 0, 0, Math.cos(-theta / 2)];
    const m = 0.8;
    const s = integrate(
      restingBody([0, 50, 0], q),
      { ...free, massKg: m, thrustN: (m * GRAVITY) / Math.cos(theta) },
      1e-3,
      0.5,
    );
    expect(s.velocity[1] / 0.5).toBeCloseTo(0, 9);
    expect(s.velocity[2] / 0.5).toBeCloseTo(-GRAVITY * Math.tan(theta), 9);
  });

  it('torque-free asymmetric body conserves rotational energy and world angular momentum', () => {
    const J: Vec3 = [1.2e-3, 2.6e-3, 1.5e-3];
    let s = restingBody([0, 0, 0], [0, 0, 0, 1]);
    s = { ...s, angularVelocity: [3, 0.4, -2] };
    const inv = (st: RigidBodyState) => {
      const w = st.angularVelocity;
      const ke = 0.5 * (J[0] * w[0] ** 2 + J[1] * w[1] ** 2 + J[2] * w[2] ** 2);
      const L = rotBodyToWorld(quatToRotMatrix(st.quaternion), [J[0] * w[0], J[1] * w[1], J[2] * w[2]]);
      return { ke, L };
    };
    const a = inv(s);
    s = integrate(s, { ...free, inertiaDiag: J }, 5e-4, 5);
    const b = inv(s);
    expect(b.ke / a.ke).toBeCloseTo(1, 6);
    for (let i = 0; i < 3; i++) expect(b.L[i]).toBeCloseTo(a.L[i], 7);
  });
});

describe('propulsion', () => {
  it('hover motor speed lifts exactly the weight with zero net torque', () => {
    for (const { physics: p } of Object.values(FALLBACK_DRONE_CONFIGS)) {
      const w = Math.sqrt((p.mass_kg * GRAVITY) / (4 * p.motor_kt_thrust));
      const { thrustN, bodyTorque } = motorWrenches([w, w, w, w], p);
      expect(thrustN.reduce((x, y) => x + y, 0)).toBeCloseTo(p.mass_kg * GRAVITY, 9);
      for (const t of bodyTorque) expect(Math.abs(t)).toBeLessThan(1e-12);
    }
  });

  it('faster CCW props (M1, M2) yaw the quad right', () => {
    const p = FALLBACK_DRONE_CONFIGS.freestyle_5.physics;
    const { bodyTorque } = motorWrenches([2000, 2150, 2150, 2000], p);
    expect(bodyTorque[1]).toBeCloseTo(-2 * p.motor_kq_torque * (2150 ** 2 - 2000 ** 2), 12);
    // pilot yaw rate = -omega_y, so negative tau_y is a right yaw
    expect(bodyOmegaToPilotDps([0, bodyTorque[1], 0])[2]).toBeGreaterThan(0);
  });

  it('ground effect follows Cheeseman-Bennett near the ground', () => {
    const r = 0.065;
    for (const z of [0.7 * r, r, 2 * r]) expect(groundEffectFactor(z, r)).toBeCloseTo(1 / (1 - (r / (4 * z)) ** 2), 12);
    expect(groundEffectFactor(4 * r, r)).toBe(1);
  });
});

describe('controller', () => {
  it('Actual rates hit the max rate at full stick and match the input engine', () => {
    expect(actualRate(1, 200, 670, 0.5)).toBeCloseTo(670, 9);
    expect(actualRate(-1, 200, 670, 0.5)).toBeCloseTo(-670, 9);
    for (const s of [-0.8, -0.3, 0.1, 0.55, 0.9]) {
      expect(actualRate(s, 180, 720, 0.4)).toBeCloseTo(ControllerEngine.applyActualRates(s, 180, 720, 0.4), 9);
    }
  });

  it('mixer: roll right slows the right motors, AirMode keeps the correction inside [0, 1]', () => {
    const u = mixQuadX(0.5, 0.1, 0, 0, false);
    expect(u[0]).toBeLessThan(0.5); // rear right
    expect(u[1]).toBeLessThan(0.5); // front right
    expect(u[2]).toBeGreaterThan(0.5);
    expect(u[3]).toBeGreaterThan(0.5);
    const air = mixQuadX(0.98, 0.3, 0, 0, true);
    expect(Math.max(...air)).toBeLessThanOrEqual(1);
    expect(air[2] - air[0]).toBeCloseTo(0.6, 9); // full differential preserved
  });
});

describe('SeededRandom', () => {
  it('produces standard normal samples', () => {
    const rng = new SeededRandom(7);
    const xs = Array.from({ length: 20000 }, () => rng.normal());
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const variance = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length;
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(variance).toBeCloseTo(1, 1);
  });
});
