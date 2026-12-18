/** Race gates and the windsock. */
import * as THREE from 'three';
import type { GateSpec } from '../../types/drone';
import type { GateHighlightState, GateVisual } from '../environments';

export function buildGateVisual(gate: GateSpec, groundYAtGate: number, indoor: boolean): GateVisual {
  const group = new THREE.Group();
  group.position.set(gate.position[0], gate.position[1], gate.position[2]);
  group.rotation.y = gate.yaw_rad;

  const r = gate.radius_m;
  const tubeR = indoor ? 0.055 : 0.11;

  // Outer structural hoop
  const outerMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.4,
  });
  const outerTorus = new THREE.Mesh(new THREE.TorusGeometry(r + tubeR * 0.65, tubeR, 12, 32), outerMat);
  outerTorus.castShadow = true;
  group.add(outerTorus);

  // Inner emissive LED race ring
  const ringMaterial = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.4,
    roughness: 0.2,
    metalness: 0.1,
  });
  const innerTorus = new THREE.Mesh(new THREE.TorusGeometry(r, tubeR * 0.65, 10, 32), ringMaterial);
  group.add(innerTorus);

  // Directional entry chevron arrow at top pointing along -Z (forward pass direction)
  const chevronMaterial = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.9,
  });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(tubeR * 2.1, tubeR * 4.5, 4), chevronMaterial);
  cone.rotation.x = -Math.PI / 2;
  cone.position.set(0, r + tubeR * 2.6, -tubeR * 1.5);
  group.add(cone);

  // Support legs down to ground when reasonably close to terrain
  const legHeight = gate.position[1] - r - groundYAtGate;
  if (legHeight > 0.05 && legHeight < 9.5) {
    const legMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6, metalness: 0.4 });
    const legGeom = new THREE.CylinderGeometry(tubeR * 0.48, tubeR * 0.62, legHeight + r * 0.28, 8);
    const leftLeg = new THREE.Mesh(legGeom, legMat);
    leftLeg.position.set(-r * 0.72, -r * 0.86 - legHeight * 0.5, 0);
    leftLeg.castShadow = true;
    const rightLeg = new THREE.Mesh(legGeom, legMat);
    rightLeg.position.set(r * 0.72, -r * 0.86 - legHeight * 0.5, 0);
    rightLeg.castShadow = true;
    group.add(leftLeg, rightLeg);
  }

  let currentState: GateHighlightState = 'idle';
  const setHighlight = (state: GateHighlightState): void => {
    if (state === currentState) return;
    currentState = state;
    if (state === 'active') {
      ringMaterial.color.setHex(0x00f5d4);
      ringMaterial.emissive.setHex(0x00f5d4);
      ringMaterial.emissiveIntensity = 3.2;
      chevronMaterial.color.setHex(0x5eead4);
      chevronMaterial.opacity = 1.0;
    } else if (state === 'next') {
      ringMaterial.color.setHex(0xf59e0b);
      ringMaterial.emissive.setHex(0xd97706);
      ringMaterial.emissiveIntensity = 1.6;
      chevronMaterial.color.setHex(0xfbbf24);
      chevronMaterial.opacity = 0.85;
    } else if (state === 'passed') {
      ringMaterial.color.setHex(0x10b981);
      ringMaterial.emissive.setHex(0x059669);
      ringMaterial.emissiveIntensity = 0.6;
      chevronMaterial.color.setHex(0x34d399);
      chevronMaterial.opacity = 0.35;
    } else {
      ringMaterial.color.setHex(0x38bdf8);
      ringMaterial.emissive.setHex(0x0284c7);
      ringMaterial.emissiveIntensity = 1.0;
      chevronMaterial.color.setHex(0x38bdf8);
      chevronMaterial.opacity = 0.6;
    }
  };

  return {
    index: gate.index,
    group,
    ringMaterial,
    chevronMaterial,
    setHighlight,
  };
}

export function buildWindsock(
  x: number,
  y: number,
  z: number,
): {
  group: THREE.Group;
  sockPivot: THREE.Group;
} {
  const group = new THREE.Group();
  group.position.set(x, y, z);

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.055, 3.6, 8),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7, roughness: 0.3 }),
  );
  pole.position.y = 1.8;
  pole.castShadow = true;
  group.add(pole);

  const sockPivot = new THREE.Group();
  sockPivot.position.set(0, 3.55, 0);
  group.add(sockPivot);

  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.65 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
  for (let seg = 0; seg < 4; seg++) {
    const r0 = 0.24 - seg * 0.035;
    const r1 = 0.24 - (seg + 1) * 0.035;
    const cone = new THREE.Mesh(
      new THREE.CylinderGeometry(r1, r0, 0.36, 10, 1, true),
      seg % 2 === 0 ? orangeMat : whiteMat,
    );
    cone.rotation.x = Math.PI / 2;
    cone.position.z = 0.22 + seg * 0.35;
    sockPivot.add(cone);
  }

  return { group, sockPivot };
}
