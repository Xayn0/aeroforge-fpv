import * as THREE from 'three';
import type { DroneSpec } from '../types/drone';

export interface DroneVisualRig {
  root: THREE.Group;
  propDiscs: THREE.Object3D[];
  propBlades: THREE.Object3D[];
  motorPositions: [number, number, number][];
  accentLight?: THREE.PointLight;
  updateProps: (motorRpm: [number, number, number, number], dt: number, armed: boolean) => void;
  dispose: () => void;
}

// Contract Section 2 spin signs: M0(RR)=CW(-1), M1(FR)=CCW(+1), M2(RL)=CCW(+1), M3(FL)=CW(-1)
const MOTOR_SPIN_DIR: readonly [number, number, number, number] = [-1, 1, 1, -1];

function createCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeat = 1,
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
  if (repeat > 1) tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCarbonTexture(): THREE.CanvasTexture | null {
  return createCanvasTexture(
    128,
    (ctx, s) => {
      ctx.fillStyle = '#181b20';
      ctx.fillRect(0, 0, s, s);
      const cell = 16;
      for (let y = 0; y < s; y += cell) {
        for (let x = 0; x < s; x += cell) {
          const alt = ((x + y) / cell) % 2 === 0;
          const grad = ctx.createLinearGradient(x, y, x + cell, y + cell);
          if (alt) {
            grad.addColorStop(0, '#2a303a');
            grad.addColorStop(0.5, '#191d24');
            grad.addColorStop(1, '#313844');
          } else {
            grad.addColorStop(0, '#14171c');
            grad.addColorStop(0.5, '#252b34');
            grad.addColorStop(1, '#12151a');
          }
          ctx.fillStyle = grad;
          ctx.fillRect(x, y, cell - 1, cell - 1);
        }
      }
    },
    3,
  );
}

function createPcbTexture(): THREE.CanvasTexture | null {
  return createCanvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#0e6b3a';
    ctx.fillRect(0, 0, s, s);

    // Copper traces under solder mask
    ctx.strokeStyle = '#14874b';
    ctx.lineWidth = 3;
    for (let i = 20; i < s; i += 24) {
      ctx.beginPath();
      ctx.moveTo(12, i);
      ctx.lineTo(s * 0.45, i);
      ctx.lineTo(s * 0.55, i + 10);
      ctx.lineTo(s - 12, i + 10);
      ctx.stroke();
    }

    // Gold plated pin header pads along both long edges
    for (let i = 18; i < s - 14; i += 16) {
      ctx.fillStyle = '#e5b84b';
      ctx.beginPath();
      ctx.arc(16, i, 5, 0, Math.PI * 2);
      ctx.arc(s - 16, i, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1b1b1b';
      ctx.beginPath();
      ctx.arc(16, i, 2.1, 0, Math.PI * 2);
      ctx.arc(s - 16, i, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // White silkscreen markings
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 22, s - 56, s - 44);
  });
}

function createRotorDiscTexture(colorHex: string): THREE.CanvasTexture | null {
  return createCanvasTexture(128, (ctx, s) => {
    const cx = s / 2;
    const cy = s / 2;
    const grad = ctx.createRadialGradient(cx, cy, s * 0.08, cx, cy, s * 0.49);
    grad.addColorStop(0, 'rgba(255,255,255,0.12)');
    grad.addColorStop(0.7, colorHex);
    grad.addColorStop(0.92, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.49, 0, Math.PI * 2);
    ctx.fill();
  });
}

function addArmBeam(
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

function createPropAssembly(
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

export function createDroneModel(drone: DroneSpec): DroneVisualRig {
  const root = new THREE.Group();
  root.name = `drone_${drone.id}`;

  const p = drone.physics;
  const lx = p.arm_lx_m;
  const lz = p.arm_lz_m;
  const propR = p.prop_radius_m;
  const accentHex = drone.visual_accent || '#22d3ee';
  const accentColor = new THREE.Color(accentHex);

  // Deadcat front-arm sweep for 7" long-range
  const isLongRange = drone.id === 'longrange_7' || drone.category === 'longrange';
  const isArduino = drone.id === 'nanobuzz_arduino' || drone.category === 'diy_arduino';
  const isWhoop = drone.id === 'tinywhoop_65' || drone.category === 'tinywhoop';
  const isCinewhoop = drone.id === 'cinewhoop_3' || drone.category === 'cinewhoop';
  const isToothpick = drone.id === 'toothpick_35' || drone.category === 'toothpick';

  // Contract Section 2 exact Quad-X motor order: M0(RR), M1(FR), M2(RL), M3(FL)
  const frontLx = isLongRange ? lx * 1.12 : lx;
  const motorY = isArduino ? 0.014 : isWhoop ? 0.006 : isCinewhoop ? 0.012 : 0.016;
  const motorPositions: [number, number, number][] = [
    [lx, motorY, lz], // M0 Rear-Right (CW)
    [frontLx, motorY, -lz], // M1 Front-Right (CCW)
    [-lx, motorY, lz], // M2 Rear-Left (CCW)
    [-frontLx, motorY, -lz], // M3 Front-Left (CW)
  ];

  const carbonTex = createCarbonTexture();
  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x2b303a,
    map: carbonTex ?? undefined,
    roughness: 0.42,
    metalness: 0.32,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xbec7d5,
    roughness: 0.25,
    metalness: 0.85,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x262a33,
    roughness: 0.32,
    metalness: 0.78,
  });
  const copperMat = new THREE.MeshStandardMaterial({
    color: 0xc87438,
    roughness: 0.3,
    metalness: 0.85,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    roughness: 0.3,
    metalness: 0.45,
  });
  const ledMat = new THREE.MeshStandardMaterial({
    color: accentColor,
    emissive: accentColor,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });

  if (isArduino) {
    // 1. NanoBuzz DIY Arduino: Green PCB frame + Arduino Nano + Blue MPU-6050 + 8520 silver brushed cans + jumper wires
    const pcbTex = createPcbTexture();
    const pcbMat = new THREE.MeshStandardMaterial({
      color: 0x15803d,
      map: pcbTex ?? undefined,
      roughness: 0.45,
      metalness: 0.2,
    });
    const plasticArmMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.65,
      metalness: 0.1,
    });

    // Cross frame arms
    for (const mp of motorPositions) {
      addArmBeam(root, 0, 0, 0, mp[0], 0, mp[2], 0.0085, 0.004, plasticArmMat);
    }

    // Center green carrier PCB
    const basePcb = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.0022, 0.052), pcbMat);
    basePcb.position.set(0, 0.003, 0);
    basePcb.castShadow = true;
    root.add(basePcb);

    // Arduino Nano board mounted centrally
    const nanoBoard = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.0025, 0.045), pcbMat);
    nanoBoard.position.set(0, 0.009, 0);
    root.add(nanoBoard);

    // ATmega328P rotated diamond IC on Arduino Nano
    const mcu = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.0018, 0.007), darkMetalMat);
    mcu.position.set(0, 0.0112, 0.002);
    mcu.rotation.y = Math.PI / 4;
    root.add(mcu);

    // Silver Mini-USB port at rear
    const usb = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.004, 0.009), metalMat);
    usb.position.set(0, 0.012, 0.02);
    root.add(usb);

    // Blue MPU-6050 IMU breakout module on front nose
    const mpuMat = new THREE.MeshStandardMaterial({
      color: 0x1d4ed8,
      roughness: 0.35,
      metalness: 0.25,
    });
    const mpuBoard = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.0022, 0.02), mpuMat);
    mpuBoard.position.set(0, 0.015, -0.013);
    root.add(mpuBoard);
    const mpuChip = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0014, 0.004), darkMetalMat);
    mpuChip.position.set(0, 0.0168, -0.013);
    root.add(mpuChip);

    // Colorful jumper wires from Nano to MOSFETs / MPU-6050
    const wireColors = [0xef4444, 0x111827, 0xfacc15, 0x22c55e, 0x3b82f6];
    wireColors.forEach((wc, idx) => {
      const wMat = new THREE.MeshStandardMaterial({ color: wc, roughness: 0.6 });
      const offsetX = (idx - 2) * 0.0032;
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0007, 0.0007, 0.018, 6), wMat);
      wire.position.set(offsetX, 0.012, -0.003);
      wire.rotation.x = Math.PI / 2.2;
      root.add(wire);
    });

    // 4x Silver 8520 Brushed Coreless motor cans
    for (const mp of motorPositions) {
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.0044, 0.0044, 0.02, 12), metalMat);
      can.position.set(mp[0], 0.002, mp[2]);
      can.castShadow = true;
      root.add(can);
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0046, 0.0046, 0.003, 12),
        new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.5 }),
      );
      cap.position.set(mp[0], -0.007, mp[2]);
      root.add(cap);
    }

    // 1S 500mAh LiPo pack strapped beneath
    const batt = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.008, 0.042),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.4 }),
    );
    batt.position.set(0, -0.006, 0);
    root.add(batt);

    // Green power LED
    const pwrLed = new THREE.Mesh(new THREE.SphereGeometry(0.002, 8, 8), ledMat);
    pwrLed.position.set(0.005, 0.0115, 0.012);
    root.add(pwrLed);
  } else if (isWhoop) {
    // 2. TinyWhoop 65mm: Neon translucent ducts + micro canopy + 1S bottom cradle
    const ductMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.78,
      roughness: 0.3,
    });
    for (const mp of motorPositions) {
      addArmBeam(root, 0, 0, 0, mp[0], 0, mp[2], 0.004, 0.0025, ductMat);
      const duct = new THREE.Mesh(
        new THREE.CylinderGeometry(propR * 1.12, propR * 1.12, 0.012, 20, 1, true),
        new THREE.MeshStandardMaterial({
          color: accentColor,
          transparent: true,
          opacity: 0.72,
          roughness: 0.28,
          side: THREE.DoubleSide,
        }),
      );
      duct.position.set(mp[0], 0.004, mp[2]);
      root.add(duct);

      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.005, 10), darkMetalMat);
      bell.position.set(mp[0], 0.002, mp[2]);
      root.add(bell);
    }

    // Cute rounded micro canopy
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.014, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), accentMat);
    canopy.scale.set(0.95, 0.9, 1.3);
    canopy.position.set(0, 0.004, -0.001);
    root.add(canopy);

    // Micro FPV lens
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.004, 0.006, 10), darkMetalMat);
    lens.rotation.x = Math.PI / 2 - 0.3;
    lens.position.set(0, 0.011, -0.015);
    root.add(lens);

    // 1S pack underneath
    const batt = new THREE.Mesh(
      new THREE.BoxGeometry(0.013, 0.007, 0.036),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 }),
    );
    batt.position.set(0, -0.006, 0);
    root.add(batt);
  } else if (isCinewhoop) {
    // 3. Cinewhoop 3": Rugged foam-bumpered cinewhoop ducts + Naked GoPro + 4S pack
    const foamMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.85,
      metalness: 0.05,
    });
    const innerDuctMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      roughness: 0.35,
      side: THREE.DoubleSide,
    });

    const centerPlate = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.004, 0.092), carbonMat);
    centerPlate.castShadow = true;
    root.add(centerPlate);

    for (const mp of motorPositions) {
      addArmBeam(root, 0, 0, 0, mp[0], 0, mp[2], 0.01, 0.004, carbonMat);
      // Outer thick bumper duct ring
      const bumper = new THREE.Mesh(new THREE.TorusGeometry(propR * 1.13, 0.006, 10, 24), foamMat);
      bumper.rotation.x = Math.PI / 2;
      bumper.position.set(mp[0], 0.008, mp[2]);
      bumper.castShadow = true;
      root.add(bumper);

      const shroud = new THREE.Mesh(
        new THREE.CylinderGeometry(propR * 1.08, propR * 1.08, 0.022, 22, 1, true),
        innerDuctMat,
      );
      shroud.position.set(mp[0], 0.008, mp[2]);
      root.add(shroud);

      const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.009, 12), darkMetalMat);
      motor.position.set(mp[0], 0.006, mp[2]);
      root.add(motor);
    }

    // Naked GoPro on front vibration-damped mount
    const gopro = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.032, 0.016),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.4 }),
    );
    gopro.position.set(0, 0.028, -0.028);
    gopro.rotation.x = 0.25;
    gopro.castShadow = true;
    root.add(gopro);

    const goproLens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.009, 0.009, 0.008, 16),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.1, metalness: 0.9 }),
    );
    goproLens.rotation.x = Math.PI / 2 + 0.25;
    goproLens.position.set(0.011, 0.029, -0.038);
    root.add(goproLens);

    // 4S LiPo pack at rear-top
    const lipo = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.024, 0.056),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45 }),
    );
    lipo.position.set(0, 0.018, 0.02);
    root.add(lipo);
  } else if (isToothpick) {
    // 4. Toothpick 3.5": Ultra-slim flat carbon X + gold 1404 bells + minimal canopy
    for (const mp of motorPositions) {
      addArmBeam(root, 0, 0, 0, mp[0], 0, mp[2], 0.009, 0.003, carbonMat);
      const goldBell = new THREE.Mesh(
        new THREE.CylinderGeometry(0.009, 0.009, 0.008, 12),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.25, metalness: 0.85 }),
      );
      goldBell.position.set(mp[0], 0.008, mp[2]);
      root.add(goldBell);
    }

    const corePlate = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.003, 0.048), carbonMat);
    corePlate.castShadow = true;
    root.add(corePlate);

    const canopy = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.034, 6), accentMat);
    canopy.position.set(0, 0.018, -0.004);
    canopy.rotation.x = -0.25;
    root.add(canopy);

    const batt = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.018, 0.052),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 }),
    );
    batt.position.set(0, -0.012, 0);
    root.add(batt);
  } else {
    // 5 & 6. Freestyle 5" 6S Pro & Long-Range 7" Deadcat Cruiser
    const scale = isLongRange ? 1.32 : 1.0;
    const armWidth = 0.013 * scale;
    const armThick = 0.0055 * scale;
    const bodyW = 0.044 * scale;
    const bodyL = 0.135 * scale;
    const deckH = 0.026 * scale;

    // 4 Carbon Arms
    for (const mp of motorPositions) {
      addArmBeam(root, 0, 0, 0, mp[0], 0, mp[2], armWidth, armThick, carbonMat);
    }

    // Bottom & Top woven carbon plates
    const bottomPlate = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.003 * scale, bodyL), carbonMat);
    bottomPlate.position.set(0, 0.002, 0);
    bottomPlate.castShadow = true;
    root.add(bottomPlate);

    const topPlate = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.92, 0.0028 * scale, bodyL * 0.96), carbonMat);
    topPlate.position.set(0, deckH, 0);
    topPlate.castShadow = true;
    root.add(topPlate);

    // 4 Anodized aluminum standoffs
    const standoffCoords: [number, number][] = [
      [-bodyW * 0.38, -bodyL * 0.38],
      [bodyW * 0.38, -bodyL * 0.38],
      [-bodyW * 0.38, bodyL * 0.38],
      [bodyW * 0.38, bodyL * 0.38],
    ];
    for (const [sx, sz] of standoffCoords) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0025 * scale, 0.0025 * scale, deckH, 8),
        accentMat,
      );
      post.position.set(sx, deckH * 0.5, sz);
      root.add(post);
    }

    // FC/ESC electronic stack sandwiched inside
    const stack = new THREE.Mesh(
      new THREE.BoxGeometry(0.034 * scale, 0.012 * scale, 0.034 * scale),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4, metalness: 0.4 }),
    );
    stack.position.set(0, deckH * 0.45, 0);
    root.add(stack);

    // 4x Brushless 2207 / 2806.5 motor bells with visible copper stator ring
    const bellR = isLongRange ? 0.017 : 0.014;
    const bellH = isLongRange ? 0.015 : 0.014;
    for (const mp of motorPositions) {
      const stator = new THREE.Mesh(
        new THREE.CylinderGeometry(bellR * 0.85, bellR * 0.85, bellH * 0.55, 14),
        copperMat,
      );
      stator.position.set(mp[0], bellH * 0.4, mp[2]);
      root.add(stator);

      const bell = new THREE.Mesh(
        new THREE.CylinderGeometry(bellR, bellR * 0.95, bellH, 16),
        darkMetalMat,
      );
      bell.position.set(mp[0], bellH * 0.65, mp[2]);
      bell.castShadow = true;
      root.add(bell);

      const accentRing = new THREE.Mesh(
        new THREE.TorusGeometry(bellR * 0.96, 0.0014 * scale, 6, 16),
        accentMat,
      );
      accentRing.rotation.x = Math.PI / 2;
      accentRing.position.set(mp[0], bellH * 0.95, mp[2]);
      root.add(accentRing);
    }

    // Top-mounted battery (6S LiPo for freestyle_5, large 21700 Li-Ion pack for longrange_7)
    const battW = isLongRange ? 0.046 : 0.036;
    const battH = isLongRange ? 0.042 : 0.032;
    const battL = isLongRange ? 0.098 : 0.074;
    const battMat = new THREE.MeshStandardMaterial({
      color: isLongRange ? 0x166534 : 0x111827,
      roughness: 0.45,
      metalness: 0.15,
    });
    const batt = new THREE.Mesh(new THREE.BoxGeometry(battW, battH, battL), battMat);
    batt.position.set(0, deckH + battH * 0.5 + 0.002, isLongRange ? 0.01 : 0.012);
    batt.castShadow = true;
    root.add(batt);

    // Battery strap
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(battW + 0.004, battH + 0.004, 0.016),
      accentMat,
    );
    strap.position.copy(batt.position);
    root.add(strap);

    // Tilted Action Camera on front TPU wedge
    const camBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.056, 0.04, 0.026),
      new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.35, metalness: 0.3 }),
    );
    camBody.position.set(0, deckH + 0.022, -bodyL * 0.38);
    camBody.rotation.x = 0.38;
    camBody.castShadow = true;
    root.add(camBody);

    const camLens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, 0.01, 16),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.08, metalness: 0.92 }),
    );
    camLens.rotation.x = Math.PI / 2 + 0.38;
    camLens.position.set(0.012, deckH + 0.024, -bodyL * 0.38 - 0.016);
    root.add(camLens);

    // Rear glowing LED strip
    const ledBar = new THREE.Mesh(new THREE.BoxGeometry(bodyW * 0.85, 0.006, 0.006), ledMat);
    ledBar.position.set(0, deckH * 0.5, bodyL * 0.5);
    root.add(ledBar);

    // Rear VTX Lollipop Antenna
    const antStem = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.045, 8), darkMetalMat);
    antStem.position.set(0.012, deckH + 0.018, bodyL * 0.52);
    antStem.rotation.x = -0.35;
    root.add(antStem);
    const antBulb = new THREE.Mesh(new THREE.SphereGeometry(0.007, 10, 10), accentMat);
    antBulb.position.set(0.012, deckH + 0.038, bodyL * 0.58);
    root.add(antBulb);

    if (isLongRange) {
      // Rear GPS mast + ceramic patch antenna + ELRS T-antenna
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.055, 8), carbonMat);
      mast.position.set(-0.016, deckH + 0.028, bodyL * 0.44);
      root.add(mast);
      const gpsPatch = new THREE.Mesh(
        new THREE.BoxGeometry(0.022, 0.007, 0.022),
        new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.3 }),
      );
      gpsPatch.position.set(-0.016, deckH + 0.058, bodyL * 0.44);
      root.add(gpsPatch);

      const tAnt = new THREE.Mesh(new THREE.CylinderGeometry(0.0015, 0.0015, 0.095, 8), darkMetalMat);
      tAnt.rotation.z = Math.PI / 2;
      tAnt.position.set(0, 0.006, bodyL * 0.55);
      root.add(tAnt);
    }
  }

  // Subtle status glow light
  const accentLight = new THREE.PointLight(accentColor, 0.55, 2.2);
  accentLight.position.set(0, 0.02, lz * 0.8);
  root.add(accentLight);

  // Build 4 Spinning Props & Translucent Motion-Blur Discs in exact M0..M3 order
  const bladeCount = isArduino || isToothpick || isLongRange ? 2 : isCinewhoop ? 4 : 3;
  const bladeColorHex = isArduino ? 0xf97316 : accentColor.getHex();
  const discRgba = isArduino
    ? 'rgba(249, 115, 22, 0.35)'
    : `rgba(${Math.round(accentColor.r * 255)}, ${Math.round(accentColor.g * 255)}, ${Math.round(accentColor.b * 255)}, 0.32)`;

  const propDiscs: THREE.Object3D[] = [];
  const propBlades: THREE.Object3D[] = [];
  const discMats: THREE.MeshBasicMaterial[] = [];

  for (let i = 0; i < 4; i++) {
    const mp = motorPositions[i];
    const spinDir = MOTOR_SPIN_DIR[i];
    const { bladeGroup, discMesh, discMat } = createPropAssembly(
      propR,
      bladeCount,
      bladeColorHex,
      discRgba,
      spinDir,
    );
    bladeGroup.position.set(mp[0], mp[1], mp[2]);
    discMesh.position.set(mp[0], mp[1] + 0.001, mp[2]);
    root.add(bladeGroup);
    root.add(discMesh);
    propBlades.push(bladeGroup);
    propDiscs.push(discMesh);
    discMats.push(discMat);
  }

  const updateProps = (
    motorRpm: [number, number, number, number],
    dt: number,
    armed: boolean,
  ): void => {
    const safeDt = Math.min(0.05, Math.max(0, dt));
    for (let i = 0; i < 4; i++) {
      const rpm = Math.max(0, motorRpm[i] || 0);
      const omega = (rpm * Math.PI * 2) / 60;
      // Cap visual strobe step slightly so blades visibly whip cleanly at 60Hz
      const visualStep = Math.min(omega * safeDt, 1.35) * MOTOR_SPIN_DIR[i];
      propBlades[i].rotation.y += visualStep;

      const rpmNorm = Math.min(1, rpm / 18000);
      discMats[i].opacity = armed ? 0.14 + rpmNorm * 0.44 : rpmNorm * 0.25;
      propBlades[i].visible = rpm < 14000;
    }
    accentLight.intensity = armed ? 0.9 : 0.3;
  };

  const dispose = (): void => {
    root.traverse((obj) => {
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

  return {
    root,
    propDiscs,
    propBlades,
    motorPositions,
    accentLight,
    updateProps,
    dispose,
  };
}
