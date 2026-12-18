/**
 * Engineering overlay for the "vectors" camera: per-motor thrust, net drag, velocity and body
 * angular velocity as arrows, scaled relative to the drone's weight and size.
 */
import * as THREE from 'three';
import type { SimState } from '../../types/drone';

export class ForceVectors {
  readonly group = new THREE.Group();
  private readonly thrustArrows: THREE.ArrowHelper[] = [];
  private readonly dragArrow: THREE.ArrowHelper;
  private readonly velocityArrow: THREE.ArrowHelper;
  private readonly omegaArrow: THREE.ArrowHelper;
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();

  constructor() {
    for (let i = 0; i < 4; i++) {
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.2, 0x22d3ee, 0.06, 0.035);
      this.thrustArrows.push(arrow);
      this.group.add(arrow);
    }
    this.dragArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.2, 0xfb923c, 0.07, 0.04);
    this.velocityArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(),
      0.2,
      0x34d399,
      0.07,
      0.04,
    );
    this.omegaArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.2, 0xe879f9, 0.07, 0.04);
    this.group.add(this.dragArrow, this.velocityArrow, this.omegaArrow);
  }

  update(
    state: SimState,
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    motorPositions: [number, number, number][],
    wheelbaseMm: number,
    massKg: number,
  ): void {
    const wbM = Math.max(0.065, wheelbaseMm / 1000);
    const weightN = Math.max(0.1, massKg * 9.80665);
    const baseLen = Math.max(0.18, wbM * 1.4);

    // Motor thrust along body +Y.
    this.tmpUp.set(0, 1, 0).applyQuaternion(quat).normalize();
    for (let i = 0; i < 4; i++) {
      const mp = motorPositions[i];
      this.tmpVec.set(mp[0], mp[1], mp[2]).applyQuaternion(quat).add(pos);
      const arrow = this.thrustArrows[i];
      const len = ((state.motor_thrust_n[i] || 0) / (weightN * 0.25)) * baseLen * 0.65;
      arrow.visible = len > 0.015;
      if (arrow.visible) {
        arrow.position.copy(this.tmpVec);
        arrow.setDirection(this.tmpUp);
        arrow.setLength(Math.min(len, baseLen * 3.0), baseLen * 0.22, baseLen * 0.12);
      }
    }

    // Net aerodynamic drag (world frame).
    this.tmpVec2.set(state.drag_force_world[0], state.drag_force_world[1], state.drag_force_world[2]);
    const dragMag = this.tmpVec2.length();
    this.dragArrow.visible = dragMag > 0.01;
    if (this.dragArrow.visible) {
      this.dragArrow.position.copy(pos);
      this.dragArrow.setDirection(this.tmpVec2.normalize());
      const len = Math.min((dragMag / weightN) * baseLen * 2.4, baseLen * 3.2);
      this.dragArrow.setLength(Math.max(0.05, len), baseLen * 0.22, baseLen * 0.12);
    }

    // World velocity.
    this.tmpVec2.set(state.velocity[0], state.velocity[1], state.velocity[2]);
    const velMag = this.tmpVec2.length();
    this.velocityArrow.visible = velMag > 0.12;
    if (this.velocityArrow.visible) {
      this.velocityArrow.position.copy(pos);
      this.velocityArrow.setDirection(this.tmpVec2.normalize());
      const len = Math.min((velMag / 10) * baseLen * 2.2, baseLen * 3.5);
      this.velocityArrow.setLength(Math.max(0.06, len), baseLen * 0.22, baseLen * 0.12);
    }

    // Body angular velocity, rotated into the world frame.
    this.tmpVec2
      .set(state.angular_velocity[0], state.angular_velocity[1], state.angular_velocity[2])
      .applyQuaternion(quat);
    const omegaMag = this.tmpVec2.length();
    this.omegaArrow.visible = omegaMag > 0.15;
    if (this.omegaArrow.visible) {
      this.omegaArrow.position.copy(pos);
      this.omegaArrow.setDirection(this.tmpVec2.normalize());
      const len = Math.min((omegaMag / 6.0) * baseLen * 1.8, baseLen * 2.8);
      this.omegaArrow.setLength(Math.max(0.06, len), baseLen * 0.22, baseLen * 0.12);
    }
  }

  dispose(): void {
    // ArrowHelper.dispose() releases its line and cone geometries and materials.
    for (const arrow of [...this.thrustArrows, this.dragArrow, this.velocityArrow, this.omegaArrow]) {
      this.group.remove(arrow);
      arrow.dispose();
    }
  }
}
