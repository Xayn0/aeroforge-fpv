import * as THREE from 'three';
import { alpineTerrainY } from '../sim/physics/terrain';
import type { EnvironmentMeta } from '../types/drone';
import { buildGateVisual, buildWindsock } from './environment/gates';
import { buildAlpineTerrainMesh, buildBandoColliderMesh, buildLoftColliderMesh } from './environment/obstacles';
import { createConcreteTexture, createLaunchpadTexture, createWorkshopFloorTexture } from './environment/textures';

export type GateHighlightState = 'active' | 'next' | 'passed' | 'idle';

export interface GateVisual {
  index: number;
  group: THREE.Group;
  ringMaterial: THREE.MeshStandardMaterial;
  chevronMaterial: THREE.MeshBasicMaterial;
  setHighlight: (state: GateHighlightState) => void;
}

export interface BuiltEnvironment {
  group: THREE.Group;
  gates: GateVisual[];
  update: (elapsedS: number, windMs: [number, number, number]) => void;
  dispose: () => void;
}

export function buildEnvironmentScene(env: EnvironmentMeta, scene: THREE.Scene): BuiltEnvironment {
  const group = new THREE.Group();
  group.name = `env_${env.id}`;

  const updaters: Array<(elapsedS: number, windMs: [number, number, number]) => void> = [];

  if (env.id === 'maker_loft') {
    scene.background = new THREE.Color(0x171c26);
    scene.fog = new THREE.FogExp2(0x171c26, 0.012);

    // Warm indoor workshop lighting
    const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x334155, 1.15);
    group.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.3);
    keyLight.position.set(6, 12, 8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 40;
    keyLight.shadow.camera.left = -20;
    keyLight.shadow.camera.right = 20;
    keyLight.shadow.camera.top = 20;
    keyLight.shadow.camera.bottom = -20;
    group.add(keyLight);

    // Epoxy workshop floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 40),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: createWorkshopFloorTexture() ?? undefined,
        roughness: 0.55,
        metalness: 0.15,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    group.add(floor);

    // Ceiling & glowing overhead LED light strips at exact ceiling_y = 7.5
    const ceilY = env.ceiling_y ?? 7.5;
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 40),
      new THREE.MeshStandardMaterial({ color: 0x1e2533, roughness: 0.9 }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = ceilY;
    group.add(ceiling);

    const ledStripMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
    for (const z of [-10, -2, 6, 12]) {
      for (const x of [-8, 0, 8]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.08, 0.45), ledStripMat);
        panel.position.set(x, ceilY - 0.06, z);
        group.add(panel);
      }
    }

    // Exact collider meshes
    for (const col of env.colliders) {
      group.add(buildLoftColliderMesh(col));
    }

    // Decorative workbench oscilloscope + soldering station props sitting cleanly on top of workbench
    const scope = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.28, 0.22),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4 }),
    );
    scope.position.set(-10.8, 1.1, 3.6);
    group.add(scope);
    const scopeScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.24, 0.16),
      new THREE.MeshBasicMaterial({ color: 0x06b6d4 }),
    );
    scopeScreen.position.set(-10.8, 1.12, 3.72);
    group.add(scopeScreen);
  } else if (env.id === 'alpine_ridge') {
    scene.background = new THREE.Color(0x7cb9e8);
    scene.fog = new THREE.FogExp2(0x9bc7e8, 0.0042);

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x3f6212, 0.95);
    group.add(hemi);

    const sun = new THREE.DirectionalLight(0xfffbeb, 2.1);
    sun.position.set(45, 65, 35);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 220;
    sun.shadow.camera.left = -80;
    sun.shadow.camera.right = 80;
    sun.shadow.camera.top = 80;
    sun.shadow.camera.bottom = -80;
    group.add(sun);

    // Analytical terrain heightmap mesh
    group.add(buildAlpineTerrainMesh());

    // Exact colliders: Helipad, Cliff Observation Deck, Radio Relay Tower
    for (const col of env.colliders) {
      const [hx, hy, hz] = col.half_extents;
      const geom = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2);
      let mat: THREE.Material;
      if (col.name.includes('Helipad')) {
        mat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: createLaunchpadTexture('#facc15') ?? undefined,
          roughness: 0.6,
        });
      } else if (col.name.includes('Tower')) {
        mat = new THREE.MeshStandardMaterial({
          color: 0xef4444,
          roughness: 0.45,
          metalness: 0.55,
          wireframe: false,
        });
      } else {
        mat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.8 });
      }
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(col.center[0], col.center[1], col.center[2]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);

      if (col.name.includes('Tower')) {
        const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 12), beaconMat);
        beacon.position.set(col.center[0], col.center[1] + hy + 0.5, col.center[2]);
        group.add(beacon);
        updaters.push((t) => {
          beacon.visible = Math.sin(t * 4.5) > 0;
        });
      }
    }

    // Scattered alpine pine trees outside flight path
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x166534, roughness: 0.85 });
    const treeCoords: [number, number][] = [
      [-14, 38],
      [-22, 26],
      [-32, 10],
      [-36, -15],
      [-28, -42],
      [18, 36],
      [28, 20],
      [45, 8],
      [58, -10],
      [22, -25],
      [-12, -32],
      [14, -42],
      [-42, 30],
      [36, 36],
    ];
    for (const [tx, tz] of treeCoords) {
      const ty = alpineTerrainY(tx, tz);
      const tree = new THREE.Group();
      tree.position.set(tx, ty, tz);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 2.2, 6), trunkMat);
      trunk.position.y = 1.1;
      const foliage = new THREE.Mesh(new THREE.ConeGeometry(1.7, 5.2, 7), leafMat);
      foliage.position.y = 4.0;
      foliage.castShadow = true;
      tree.add(trunk, foliage);
      group.add(tree);
    }

    const windsock = buildWindsock(5.0, alpineTerrainY(5.0, 44.0), 44.0);
    group.add(windsock.group);
    updaters.push((t, windMs) => {
      const speed = Math.hypot(windMs[0], windMs[2]);
      const angle = Math.atan2(windMs[0], windMs[2]);
      windsock.sockPivot.rotation.y = angle + Math.sin(t * 6.0) * 0.08;
      windsock.sockPivot.rotation.x = Math.max(-0.2, 0.7 - speed * 0.14);
    });
  } else {
    // Default: bando_park (Sunlit concrete industrial arena)
    scene.background = new THREE.Color(0x5ea2d8);
    scene.fog = new THREE.FogExp2(0x7db3dc, 0.0052);

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x475569, 0.95);
    group.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4d6, 2.0);
    sun.position.set(32, 48, 28);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 160;
    sun.shadow.camera.left = -55;
    sun.shadow.camera.right = 55;
    sun.shadow.camera.top = 55;
    sun.shadow.camera.bottom = -55;
    group.add(sun);

    // Concrete arena floor
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 240),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: createConcreteTexture(32) ?? undefined,
        roughness: 0.85,
        metalness: 0.05,
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    group.add(ground);

    // Runway / Arena painted border lines
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const northLine = new THREE.Mesh(new THREE.PlaneGeometry(58, 0.35), lineMat);
    northLine.rotation.x = -Math.PI / 2;
    northLine.position.set(0, 0.015, -42);
    const southLine = northLine.clone();
    southLine.position.set(0, 0.015, 30);
    group.add(northLine, southLine);

    // Exact colliders
    for (const col of env.colliders) {
      group.add(buildBandoColliderMesh(col));
    }

    // Dive tower rooftop caution frame & antenna spire
    const spire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.14, 4.5, 8),
      new THREE.MeshStandardMaterial({ color: 0xf97316, metalness: 0.6, roughness: 0.35 }),
    );
    spire.position.set(0, 17.25, -28);
    group.add(spire);

    const windsock = buildWindsock(4.6, 0, 21.5);
    group.add(windsock.group);
    updaters.push((t, windMs) => {
      const speed = Math.hypot(windMs[0], windMs[2]);
      const angle = Math.atan2(windMs[0], windMs[2]);
      windsock.sockPivot.rotation.y = angle + Math.sin(t * 5.2) * 0.1;
      windsock.sockPivot.rotation.x = Math.max(-0.15, 0.72 - speed * 0.16);
    });
  }

  // Build glowing directional race gates
  const gates: GateVisual[] = [];
  for (const g of env.gates) {
    const gy = env.id === 'alpine_ridge' ? alpineTerrainY(g.position[0], g.position[2]) : 0;
    const visual = buildGateVisual(g, gy, env.indoor);
    visual.setHighlight(g.index === 0 ? 'active' : g.index === 1 ? 'next' : 'idle');
    group.add(visual.group);
    gates.push(visual);
  }

  scene.add(group);

  const update = (elapsedS: number, windMs: [number, number, number]): void => {
    for (const fn of updaters) {
      fn(elapsedS, windMs);
    }
    // Gentle pulse on active gate emissive intensity
    const pulse = 2.6 + Math.sin(elapsedS * 6.0) * 0.85;
    for (const gate of gates) {
      if (gate.ringMaterial.emissiveIntensity >= 2.0) {
        gate.ringMaterial.emissiveIntensity = pulse;
      }
    }
  };

  const dispose = (): void => {
    scene.remove(group);
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if ('map' in m && m.map instanceof THREE.Texture) {
            m.map.dispose();
          }
          m.dispose();
        }
      }
    });
  };

  return { group, gates, update, dispose };
}
