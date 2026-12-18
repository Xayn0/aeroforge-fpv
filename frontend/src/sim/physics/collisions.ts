/**
 * Ground, ceiling and box-obstacle contact. Mirrors SimulationSession._resolve_collisions in
 * backend/app/physics/simulator.py: the drone is a flat disc (horizontal radius from the arm
 * length and prop size, 4 cm tall) and boxes are inflated by that size.
 * Restitution and friction factors are tuning values, not measured.
 */
import type { EnvironmentMeta, PhysicsParams } from '../../types/drone';
import { clamp, cross, quatToRotMatrix, rotWorldToBody, type Vec3 } from './math';
import type { RigidBodyState } from './rigidBody';
import { groundHeightAt } from './terrain';

export function collisionRadii(p: PhysicsParams): { rHoriz: number; rVert: number } {
  return { rHoriz: Math.max(0.05, Math.hypot(p.arm_lx_m, p.arm_lz_m) + 0.5 * p.prop_radius_m), rVert: 0.04 };
}

export interface ContactResult {
  collided: boolean;
  impact: number;
  onGround: boolean;
  crashed: boolean;
}

/** Resolves contacts in place on `body` (position, velocity and angular velocity). */
export function resolveCollisions(body: RigidBodyState, env: EnvironmentMeta, p: PhysicsParams): ContactResult {
  const pos = body.position;
  const vel = body.velocity;
  const omega = body.angularVelocity;
  const { rHoriz, rVert } = collisionRadii(p);
  const R = quatToRotMatrix(body.quaternion);
  const upY = R[4];

  let collided = false;
  let impact = 0;
  let onGround = false;
  let crashed = false;

  const landing = (vImp: number) => {
    onGround = true;
    if (vImp > 0.55) {
      collided = true;
      impact = Math.max(impact, clamp(vImp / 8, 0.08, 1));
    }
  };
  const damp = () => {
    vel[0] *= 0.72;
    vel[2] *= 0.72;
    for (let i = 0; i < 3; i++) omega[i] *= 0.75;
  };
  const checkHardLanding = (vImp: number) => {
    if (vImp > 6.5 || (upY < 0.25 && vImp > 1.6)) {
      crashed = true;
      collided = true;
      impact = Math.max(impact, clamp(vImp / 5, 0.4, 1));
    }
  };

  // 1. Ground / terrain.
  const gY = groundHeightAt(env.id, pos[0], pos[2]);
  if (pos[1] <= gY + rVert + 1e-4) {
    if (pos[1] < gY + rVert) pos[1] = gY + rVert;
    const vImp = Math.max(0, -vel[1]);
    landing(vImp);
    vel[1] = vImp > 0.65 ? 0.18 * vImp : Math.max(0, vel[1]);
    damp();
    checkHardLanding(vImp);
  }

  // 2. Ceiling (indoor arenas).
  if (env.ceiling_y !== null && env.ceiling_y !== undefined) {
    const limit = env.ceiling_y - rVert;
    if (pos[1] > limit) {
      pos[1] = limit;
      const vImp = Math.max(0, vel[1]);
      vel[1] = -0.22 * vImp;
      vel[0] *= 0.85;
      vel[2] *= 0.85;
      collided = true;
      impact = Math.max(impact, clamp(vImp / 7, 0.12, 1));
      if (vImp > 5) crashed = true;
    }
  }

  // 3. Axis-aligned boxes, pushed out along the axis of least penetration.
  for (const box of env.colliders) {
    const h: Vec3 = [box.half_extents[0] + rHoriz, box.half_extents[1] + rVert, box.half_extents[2] + rHoriz];
    const d: Vec3 = [pos[0] - box.center[0], pos[1] - box.center[1], pos[2] - box.center[2]];
    const pen: Vec3 = [h[0] - Math.abs(d[0]), h[1] - Math.abs(d[1]), h[2] - Math.abs(d[2])];
    if (!(pen[0] > 0 && pen[1] > 0 && pen[2] > 0)) continue;

    let axis: 0 | 1 | 2;
    if (pen[1] <= pen[0] && pen[1] <= pen[2]) axis = 1;
    else if (pen[0] <= pen[2]) axis = 0;
    else axis = 2;
    const sign = d[axis] >= 0 ? 1 : -1;
    pos[axis] += sign * pen[axis];
    const normal: Vec3 = [0, 0, 0];
    normal[axis] = sign;

    const vN = vel[0] * normal[0] + vel[1] * normal[1] + vel[2] * normal[2];
    const vImp = Math.max(0, -vN);
    if (normal[1] > 0.5) {
      // Landing on top of the box.
      landing(vImp);
      if (vN < 0) vel[1] = -(vImp > 0.65 ? 0.18 : 0) * vN;
      damp();
      checkHardLanding(vImp);
    } else {
      // Side or underside hit: bounce, scrub tangential speed and add a tumble.
      collided = true;
      impact = Math.max(impact, clamp(vImp / 6, 0.15, 1));
      if (vN < 0) {
        for (let i = 0; i < 3; i++) vel[i] -= 1.28 * vN * normal[i];
        const vNn = vel[0] * normal[0] + vel[1] * normal[1] + vel[2] * normal[2];
        for (let i = 0; i < 3; i++) vel[i] -= 0.25 * (vel[i] - vNn * normal[i]);
      }
      const tumbleWorld = cross(normal, [0, 1, 0]).map((c) => c * Math.min(vImp * 1.4, 10)) as Vec3;
      const tumbleBody = rotWorldToBody(R, tumbleWorld);
      for (let i = 0; i < 3; i++) omega[i] += tumbleBody[i];
      if (vImp > 4.2 || (upY < 0.35 && vImp > 2.2)) crashed = true;
    }
  }

  return { collided, impact, onGround, crashed };
}
