import * as THREE from 'three';
import type { DroneSpec } from '../types/drone';
import {
  buildArduinoFrame,
  buildCinewhoopFrame,
  buildStandardFrame,
  buildToothpickFrame,
  buildWhoopFrame,
  type FrameContext,
} from './drone/frames';
import { createPropAssembly } from './drone/parts';
import { createCarbonTexture } from './drone/textures';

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

  const ctx: FrameContext = {
    root,
    drone,
    p,
    lx,
    lz,
    propR,
    accentHex,
    accentColor,
    isLongRange,
    isArduino,
    isWhoop,
    isCinewhoop,
    isToothpick,
    frontLx,
    motorY,
    motorPositions,
    carbonTex,
    carbonMat,
    metalMat,
    darkMetalMat,
    copperMat,
    accentMat,
    ledMat,
  };
  if (isArduino) buildArduinoFrame(ctx);
  else if (isWhoop) buildWhoopFrame(ctx);
  else if (isCinewhoop) buildCinewhoopFrame(ctx);
  else if (isToothpick) buildToothpickFrame(ctx);
  else buildStandardFrame(ctx);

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
    const { bladeGroup, discMesh, discMat } = createPropAssembly(propR, bladeCount, bladeColorHex, discRgba, spinDir);
    bladeGroup.position.set(mp[0], mp[1], mp[2]);
    discMesh.position.set(mp[0], mp[1] + 0.001, mp[2]);
    root.add(bladeGroup);
    root.add(discMesh);
    propBlades.push(bladeGroup);
    propDiscs.push(discMesh);
    discMats.push(discMat);
  }

  const updateProps = (motorRpm: [number, number, number, number], dt: number, armed: boolean): void => {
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
