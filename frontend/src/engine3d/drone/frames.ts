/** Airframe geometry for each drone class (frame, electronics, battery). Props are added by createDroneModel. */
import * as THREE from 'three';
import type { DroneSpec, PhysicsParams } from '../../types/drone';
import { addArmBeam } from './parts';
import { createPcbTexture } from './textures';

export interface FrameContext {
  root: THREE.Group;
  drone: DroneSpec;
  p: PhysicsParams;
  lx: number;
  lz: number;
  propR: number;
  accentHex: string;
  accentColor: THREE.Color;
  isLongRange: boolean;
  isArduino: boolean;
  isWhoop: boolean;
  isCinewhoop: boolean;
  isToothpick: boolean;
  frontLx: number;
  motorY: number;
  motorPositions: [number, number, number][];
  carbonTex: THREE.CanvasTexture | null;
  carbonMat: THREE.MeshStandardMaterial;
  metalMat: THREE.MeshStandardMaterial;
  darkMetalMat: THREE.MeshStandardMaterial;
  copperMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
  ledMat: THREE.MeshStandardMaterial;
}

/** NanoBuzz: PCB frame, Arduino Nano, MPU-6050 and brushed 8520 motors. */
export function buildArduinoFrame(c: FrameContext): void {
  const { root, motorPositions, metalMat, darkMetalMat, ledMat } = c;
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
}

/** 65 mm whoop: ducts, micro canopy and 1S cradle. */
export function buildWhoopFrame(c: FrameContext): void {
  const { root, propR, accentColor, motorPositions, darkMetalMat, accentMat } = c;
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
}

/** 3" cinewhoop: bumpered ducts, action camera and 4S pack. */
export function buildCinewhoopFrame(c: FrameContext): void {
  const { root, propR, accentColor, motorPositions, carbonMat, darkMetalMat } = c;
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
}

/** 3.5" toothpick: slim carbon X, 1404 motors, minimal canopy. */
export function buildToothpickFrame(c: FrameContext): void {
  const { root, motorPositions, carbonMat, accentMat } = c;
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
}

/** 5" freestyle and 7" long range (deadcat front arms). */
export function buildStandardFrame(c: FrameContext): void {
  const { root, isLongRange, motorPositions, carbonMat, darkMetalMat, copperMat, accentMat, ledMat } = c;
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
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.0025 * scale, 0.0025 * scale, deckH, 8), accentMat);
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
    const stator = new THREE.Mesh(new THREE.CylinderGeometry(bellR * 0.85, bellR * 0.85, bellH * 0.55, 14), copperMat);
    stator.position.set(mp[0], bellH * 0.4, mp[2]);
    root.add(stator);

    const bell = new THREE.Mesh(new THREE.CylinderGeometry(bellR, bellR * 0.95, bellH, 16), darkMetalMat);
    bell.position.set(mp[0], bellH * 0.65, mp[2]);
    bell.castShadow = true;
    root.add(bell);

    const accentRing = new THREE.Mesh(new THREE.TorusGeometry(bellR * 0.96, 0.0014 * scale, 6, 16), accentMat);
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
  const strap = new THREE.Mesh(new THREE.BoxGeometry(battW + 0.004, battH + 0.004, 0.016), accentMat);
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
