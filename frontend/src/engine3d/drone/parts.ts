/** Reusable drone parts: arm beams and spinning prop assemblies. */
import * as THREE from 'three';
import { createRotorDiscTexture } from './textures';

export function addArmBeam(
  parent: THREE.Group,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  width: number,
  thickness: number,
  mat: THREE.Material,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dy, dz);
  const geom = new THREE.BoxGeometry(width, thickness, len);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
  mesh.lookAt(x1, y1, z1);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

export function createPropAssembly(
  propRadius: number,
  bladeCount: number,
  bladeColor: number,
  discTintRgba: string,
  spinDir: number,
): { bladeGroup: THREE.Group; discMesh: THREE.Mesh; discMat: THREE.MeshBasicMaterial } {
  const bladeGroup = new THREE.Group();
  const bladeMat = new THREE.MeshStandardMaterial({
    color: bladeColor,
    roughness: 0.35,
    metalness: 0.15,
  });
  const hubGeom = new THREE.CylinderGeometry(propRadius * 0.1, propRadius * 0.12, propRadius * 0.12, 10);
  const hub = new THREE.Mesh(hubGeom, bladeMat);
  bladeGroup.add(hub);

  const bladeLen = propRadius * 0.96;
  const bladeWidth = propRadius * 0.2;
  const bladeThick = Math.max(0.0012, propRadius * 0.03);
  const bladeGeom = new THREE.BoxGeometry(bladeWidth, bladeThick, bladeLen);

  for (let b = 0; b < bladeCount; b++) {
    const pivot = new THREE.Group();
    pivot.rotation.y = (b / bladeCount) * Math.PI * 2;
    const blade = new THREE.Mesh(bladeGeom, bladeMat);
    blade.position.set(0, 0, bladeLen * 0.48);
    blade.rotation.z = spinDir * 0.22;
    pivot.add(blade);
    bladeGroup.add(pivot);
  }

  const discTex = createRotorDiscTexture(discTintRgba);
  const discMat = new THREE.MeshBasicMaterial({
    color: bladeColor,
    map: discTex ?? undefined,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const discGeom = new THREE.CircleGeometry(propRadius, 24);
  discGeom.rotateX(-Math.PI / 2);
  const discMesh = new THREE.Mesh(discGeom, discMat);

  return { bladeGroup, discMesh, discMat };
}
