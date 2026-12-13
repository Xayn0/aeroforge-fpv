/** Meshes for collider boxes (per environment style) and the alpine terrain heightmap. */
import * as THREE from 'three';
import { alpineTerrainY } from '../../sim/physics/terrain';
import type { AABBCollider } from '../../types/drone';
import { createConcreteTexture, createCorrugatedTexture, createLaunchpadTexture } from './textures';

export function buildBandoColliderMesh(col: AABBCollider): THREE.Mesh {
  const [hx, hy, hz] = col.half_extents;
  const geom = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2);
  let mat: THREE.Material;

  if (col.name.includes('Launchpad')) {
    const tex = createLaunchpadTexture('#22d3ee');
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex ?? undefined,
      roughness: 0.55,
      metalness: 0.2,
    });
  } else if (col.name.includes('Container West')) {
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: createCorrugatedTexture('#dc2626', '#991b1b') ?? undefined,
      roughness: 0.55,
      metalness: 0.35,
    });
  } else if (col.name.includes('Container East Low')) {
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: createCorrugatedTexture('#2563eb', '#1e40af') ?? undefined,
      roughness: 0.55,
      metalness: 0.35,
    });
  } else if (col.name.includes('Container East High')) {
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: createCorrugatedTexture('#d97706', '#92400e') ?? undefined,
      roughness: 0.55,
      metalness: 0.35,
    });
  } else if (col.name.includes('Tower')) {
    mat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      map: createConcreteTexture(4) ?? undefined,
      roughness: 0.82,
      metalness: 0.12,
    });
  } else {
    mat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      map: createConcreteTexture(5) ?? undefined,
      roughness: 0.85,
      metalness: 0.08,
    });
  }

  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(col.center[0], col.center[1], col.center[2]);
  mesh.castShadow = !col.name.includes('Launchpad');
  mesh.receiveShadow = true;
  return mesh;
}

export function buildLoftColliderMesh(col: AABBCollider): THREE.Mesh {
  const [hx, hy, hz] = col.half_extents;
  const geom = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2);
  let mat: THREE.Material;

  if (col.name.includes('Launchpad')) {
    mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: createLaunchpadTexture('#10b981') ?? undefined,
      roughness: 0.65,
    });
  } else if (col.name.includes('Workbench') || col.name.includes('Desk')) {
    mat = new THREE.MeshStandardMaterial({ color: 0xb47b44, roughness: 0.62, metalness: 0.05 });
  } else if (col.name.includes('Shelving')) {
    mat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.55 });
  } else if (col.name.includes('Pillar')) {
    mat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.72, metalness: 0.25 });
  } else {
    // Loft Walls
    mat = new THREE.MeshStandardMaterial({ color: 0x3b4252, roughness: 0.88, metalness: 0.05 });
  }

  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(col.center[0], col.center[1], col.center[2]);
  mesh.castShadow = !col.name.includes('Launchpad') && !col.name.includes('Wall');
  mesh.receiveShadow = true;
  return mesh;
}

export function buildAlpineTerrainMesh(): THREE.Mesh {
  const size = 280;
  const segments = 120;
  const geom = new THREE.PlaneGeometry(size, size, segments, segments);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color(0x3a6b44);
  const cRock = new THREE.Color(0x64748b);
  const cSnow = new THREE.Color(0xe2e8f0);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = alpineTerrainY(x, z);
    pos.setY(i, y);

    if (y < 6.5) {
      tmp.copy(cGrass).lerp(cRock, Math.max(0, (y - 2.0) / 5.0) * 0.45);
    } else if (y < 14.0) {
      tmp.copy(cRock).lerp(cSnow, (y - 6.5) / 10.5);
    } else {
      tmp.copy(cSnow);
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.05,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  return mesh;
}
