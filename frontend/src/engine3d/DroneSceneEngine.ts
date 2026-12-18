import * as THREE from 'three';
import { groundHeightAt } from '../sim/localPhysics';
import type { CameraMode, DroneSpec, EnvironmentMeta, SimState } from '../types/drone';
import { createDroneModel, type DroneVisualRig } from './droneModels';
import { FlightParticles } from './effects/FlightParticles';
import { ForceVectors } from './effects/ForceVectors';
import { buildEnvironmentScene, type BuiltEnvironment } from './environments';

export interface SceneEngineOptions {
  container: HTMLElement;
  drone: DroneSpec;
  env: EnvironmentMeta;
  cameraMode?: CameraMode;
  cameraTiltDeg?: number;
}

export class DroneSceneEngine {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private resizeObserver: ResizeObserver | null = null;

  private droneSpec: DroneSpec;
  private envMeta: EnvironmentMeta;
  private droneRig: DroneVisualRig;
  private builtEnv: BuiltEnvironment;

  private cameraMode: CameraMode;
  private cameraTiltDeg: number;
  private activeGateIndex = 0;
  private windMs: [number, number, number];
  private elapsedS = 0;

  // Chase camera spring state
  private chaseCamPos = new THREE.Vector3();
  private chaseLookAt = new THREE.Vector3();
  private chaseInitialized = false;

  // Vectors mode interactive orbit state
  private orbitYaw = 0.65;
  private orbitPitch = 0.35;
  private orbitDistance = 0.9;
  private pointerDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Engineering Force & Motion 3D Vector Arrows
  private readonly vectors = new ForceVectors();
  private readonly particles: FlightParticles;

  // Scratch vectors to avoid GC churn per frame
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpTiltQuat = new THREE.Quaternion();
  private readonly xAxis = new THREE.Vector3(1, 0, 0);

  constructor(options: SceneEngineOptions) {
    this.container = options.container;
    this.droneSpec = options.drone;
    this.envMeta = options.env;
    this.cameraMode = options.cameraMode ?? 'fpv';
    this.cameraTiltDeg = options.cameraTiltDeg ?? options.drone.physics.camera_tilt_deg;
    this.windMs = [...options.env.default_wind_ms] as [number, number, number];

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(98, width / height, 0.02, 500);

    // Build Environment & Drone
    this.builtEnv = buildEnvironmentScene(this.envMeta, this.scene);
    this.droneRig = createDroneModel(this.droneSpec);
    this.scene.add(this.droneRig.root);
    this.resetOrbitDistance();

    // Force/velocity arrows ("vectors" camera), dust, sparks and the flight trail.
    this.vectors.group.visible = this.cameraMode === 'vectors';
    this.scene.add(this.vectors.group);
    this.particles = new FlightParticles(this.scene, options.drone.visual_accent || '#22d3ee');

    // Bind interactive orbit controls for 'vectors' camera mode & resize listener
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('resize', this.resize);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (this.cameraMode !== 'vectors') return;
    this.pointerDragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.pointerDragging || this.cameraMode !== 'vectors') return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.orbitYaw -= dx * 0.008;
    this.orbitPitch = Math.max(-1.2, Math.min(1.35, this.orbitPitch + dy * 0.007));
  };

  private readonly onPointerUp = (): void => {
    this.pointerDragging = false;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (this.cameraMode !== 'vectors') return;
    const minDist = Math.max(0.22, (this.droneSpec.wheelbase_mm / 1000) * 1.4);
    const maxDist = Math.max(2.5, (this.droneSpec.wheelbase_mm / 1000) * 18);
    this.orbitDistance = Math.max(minDist, Math.min(maxDist, this.orbitDistance * (1 + e.deltaY * 0.001)));
  };

  private resetOrbitDistance(): void {
    const wbM = Math.max(0.065, this.droneSpec.wheelbase_mm / 1000);
    this.orbitDistance = Math.max(0.32, wbM * 3.4);
  }

  public setDrone(drone: DroneSpec): void {
    if (this.droneSpec.id === drone.id) return;
    this.droneSpec = drone;
    this.scene.remove(this.droneRig.root);
    this.droneRig.dispose();
    this.droneRig = createDroneModel(drone);
    this.scene.add(this.droneRig.root);
    this.resetOrbitDistance();
    this.particles.resetTrail(drone.visual_accent || '#22d3ee');
  }

  public setEnvironment(env: EnvironmentMeta): void {
    if (this.envMeta.id === env.id) return;
    this.envMeta = env;
    this.windMs = [...env.default_wind_ms] as [number, number, number];
    this.builtEnv.dispose();
    this.builtEnv = buildEnvironmentScene(env, this.scene);
    this.chaseInitialized = false;
    this.particles.resetTrail();
    this.setActiveGate(this.activeGateIndex);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.vectors.group.visible = mode === 'vectors';
    this.chaseInitialized = false;
  }

  public setCameraTilt(deg: number): void {
    this.cameraTiltDeg = Math.max(0, Math.min(65, deg));
  }

  public setActiveGate(gateIndex: number): void {
    this.activeGateIndex = gateIndex;
    const total = this.builtEnv.gates.length;
    if (total === 0) return;
    const active = ((gateIndex % total) + total) % total;
    const next = (active + 1) % total;
    for (const g of this.builtEnv.gates) {
      if (g.index === active) {
        g.setHighlight('active');
      } else if (g.index === next) {
        g.setHighlight('next');
      } else if (g.index < active) {
        g.setHighlight('passed');
      } else {
        g.setHighlight('idle');
      }
    }
  }

  public setWind(windMs: [number, number, number]): void {
    this.windMs = [...windMs] as [number, number, number];
  }

  public readonly resize = (): void => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  public update(state: SimState, dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    this.elapsedS += safeDt;

    this.tmpPos.set(state.position[0], state.position[1], state.position[2]);
    this.tmpQuat.set(state.quaternion[0], state.quaternion[1], state.quaternion[2], state.quaternion[3]);

    this.droneRig.root.position.copy(this.tmpPos);
    this.droneRig.root.quaternion.copy(this.tmpQuat);
    this.droneRig.updateProps(state.motor_rpm, safeDt, state.armed);

    // Hide drone mesh in pure FPV mode so camera never clips inside canopy/props
    this.droneRig.root.visible = this.cameraMode !== 'fpv';

    // Update environment animations (windsock, beacons, active gate pulse)
    this.builtEnv.update(this.elapsedS, this.windMs);

    // Update camera
    this.updateCamera(state, safeDt);

    // Update real-time force & angular-velocity arrows in 'vectors' mode
    if (this.cameraMode === 'vectors') {
      this.vectors.update(
        state,
        this.tmpPos,
        this.tmpQuat,
        this.droneRig.motorPositions,
        this.droneSpec.wheelbase_mm,
        this.droneSpec.physics.mass_kg,
      );
    }

    // Update particles & flight trail
    this.particles.update(state, this.envMeta.id, safeDt, this.cameraMode === 'chase' || this.cameraMode === 'vectors');

    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(state: SimState, dt: number): void {
    const wbM = Math.max(0.065, this.droneSpec.wheelbase_mm / 1000);

    if (this.cameraMode === 'fpv') {
      if (Math.abs(this.camera.fov - 102) > 0.5) {
        this.camera.fov = 102;
        this.camera.updateProjectionMatrix();
      }
      // Mount slightly ahead & above drone nose, tilted UP around +X_b by cameraTiltDeg
      this.tmpVec.set(0, wbM * 0.14, -wbM * 0.25).applyQuaternion(this.tmpQuat);
      this.camera.position.copy(this.tmpPos).add(this.tmpVec);

      // Subtle speed + propwash micro-vibration
      const vib =
        (state.armed ? 0.0012 : 0) +
        Math.min(0.004, state.speed_ms * 0.00008) +
        state.propwash_intensity * 0.007 +
        state.impact_intensity * 0.015;
      if (vib > 0) {
        this.camera.position.x += Math.sin(this.elapsedS * 87) * vib;
        this.camera.position.y += Math.cos(this.elapsedS * 113) * vib;
      }

      this.tmpTiltQuat.setFromAxisAngle(this.xAxis, THREE.MathUtils.degToRad(this.cameraTiltDeg));
      this.camera.quaternion.copy(this.tmpQuat).multiply(this.tmpTiltQuat);
    } else if (this.cameraMode === 'chase') {
      if (Math.abs(this.camera.fov - 72) > 0.5) {
        this.camera.fov = 72;
        this.camera.updateProjectionMatrix();
      }
      const dist = Math.max(0.55, wbM * 5.8);
      const heightOffset = Math.max(0.22, wbM * 2.1);

      // Compute horizontal heading behind drone
      this.tmpForward.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      this.tmpForward.y = 0;
      if (this.tmpForward.lengthSq() < 0.01) {
        this.tmpForward.set(0, 0, -1);
      } else {
        this.tmpForward.normalize();
      }

      const targetCam = this.tmpVec
        .copy(this.tmpPos)
        .addScaledVector(this.tmpForward, -dist)
        .add(new THREE.Vector3(0, heightOffset, 0));

      const minGround = groundHeightAt(this.envMeta.id, targetCam.x, targetCam.z) + 0.28;
      if (targetCam.y < minGround) targetCam.y = minGround;

      if (!this.chaseInitialized) {
        this.chaseCamPos.copy(targetCam);
        this.chaseLookAt.copy(this.tmpPos);
        this.chaseInitialized = true;
      } else {
        const smooth = 1 - Math.exp(-8.5 * dt);
        this.chaseCamPos.lerp(targetCam, smooth);
        this.chaseLookAt.lerp(this.tmpPos, 1 - Math.exp(-14 * dt));
      }

      this.camera.position.copy(this.chaseCamPos);
      this.camera.lookAt(this.chaseLookAt);
    } else if (this.cameraMode === 'los') {
      // Ground observer near launchpad tracking drone with subtle auto-zoom
      const sp = this.envMeta.spawn_position;
      const obsX = sp[0] + 2.4;
      const obsZ = sp[2] + 3.0;
      const obsY = groundHeightAt(this.envMeta.id, obsX, obsZ) + 1.65;
      this.camera.position.set(obsX, obsY, obsZ);

      const distToDrone = this.camera.position.distanceTo(this.tmpPos);
      const targetFov = THREE.MathUtils.clamp(68 - distToDrone * 0.65, 28, 68);
      if (Math.abs(this.camera.fov - targetFov) > 0.2) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
        this.camera.updateProjectionMatrix();
      }
      this.camera.lookAt(this.tmpPos);
    } else {
      // 'vectors': orbitable engineering inspection camera
      if (Math.abs(this.camera.fov - 56) > 0.5) {
        this.camera.fov = 56;
        this.camera.updateProjectionMatrix();
      }
      const r = this.orbitDistance;
      const cx = this.tmpPos.x + r * Math.cos(this.orbitPitch) * Math.sin(this.orbitYaw);
      const cy = this.tmpPos.y + r * Math.sin(this.orbitPitch);
      const cz = this.tmpPos.z + r * Math.cos(this.orbitPitch) * Math.cos(this.orbitYaw);
      this.camera.position.set(cx, cy, cz);
      this.camera.lookAt(this.tmpPos);
    }
  }

  public dispose(): void {
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('resize', this.resize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.droneRig.dispose();
    this.builtEnv.dispose();
    this.particles.dispose();
    this.vectors.dispose();
    this.scene.remove(this.vectors.group);

    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
