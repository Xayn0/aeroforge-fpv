import * as THREE from 'three';
import { alpineTerrainY } from '../sim/localPhysics';
import type { AABBCollider, EnvironmentMeta, GateSpec } from '../types/drone';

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

function makeCanvasTex(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createConcreteTexture(repeat = 24): THREE.CanvasTexture | null {
  return makeCanvasTex(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#4b5563';
      ctx.fillRect(0, 0, s, s);
      // Subtle concrete speckle
      for (let i = 0; i < 650; i++) {
        const x = (i * 73) % s;
        const y = (i * 137) % s;
        const shade = 65 + (i % 28);
        ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 9})`;
        ctx.fillRect(x, y, 2, 2);
      }
      // Expansion joint grid
      ctx.strokeStyle = 'rgba(15,23,42,0.45)';
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, s - 3, s - 3);
      ctx.strokeStyle = 'rgba(226,232,240,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(s / 2, 0);
      ctx.lineTo(s / 2, s);
      ctx.moveTo(0, s / 2);
      ctx.lineTo(s, s / 2);
      ctx.stroke();
    },
    repeat,
    repeat,
  );
}

function createCorrugatedTexture(baseHex: string, darkHex: string): THREE.CanvasTexture | null {
  return makeCanvasTex(
    128,
    (ctx, s) => {
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, s, s);
      for (let x = 0; x < s; x += 8) {
        ctx.fillStyle = darkHex;
        ctx.fillRect(x, 0, 3, s);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(x + 3, 0, 2, s);
      }
    },
    4,
    2,
  );
}

function createWorkshopFloorTexture(): THREE.CanvasTexture | null {
  return makeCanvasTex(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#2c3545';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#3b475c';
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, s - 4, s - 4);
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(10, 10, s - 20, s - 20);
    },
    14,
    14,
  );
}

function createLaunchpadTexture(accent = '#38bdf8'): THREE.CanvasTexture | null {
  return makeCanvasTex(256, (ctx, s) => {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, s, s);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2);
    ctx.stroke();

    // Bold 'H' helipad / launchpad marking
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(s * 0.34, s * 0.28, s * 0.08, s * 0.44);
    ctx.fillRect(s * 0.58, s * 0.28, s * 0.08, s * 0.44);
    ctx.fillRect(s * 0.34, s * 0.46, s * 0.32, s * 0.08);
  });
}

function buildGateVisual(gate: GateSpec, groundYAtGate: number, indoor: boolean): GateVisual {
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

function buildWindsock(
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

function buildBandoColliderMesh(col: AABBCollider): THREE.Mesh {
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

function buildLoftColliderMesh(col: AABBCollider): THREE.Mesh {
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

function buildAlpineTerrainMesh(): THREE.Mesh {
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
