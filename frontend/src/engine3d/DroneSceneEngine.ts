import * as THREE from 'three';
import { groundHeightAt } from '../sim/localPhysics';
import type { CameraMode, DroneSpec, EnvironmentMeta, SimState } from '../types/drone';
import { createDroneModel, type DroneVisualRig } from './droneModels';
import { buildEnvironmentScene, type BuiltEnvironment } from './environments';

export interface SceneEngineOptions {
  container: HTMLElement;
  drone: DroneSpec;
  env: EnvironmentMeta;
  cameraMode?: CameraMode;
  cameraTiltDeg?: number;
}

function createSoftParticleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

interface DustParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface SparkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

const DUST_COUNT = 72;
const SPARK_COUNT = 48;
const TRAIL_POINTS = 90;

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
  private readonly vectorGroup = new THREE.Group();
  private readonly thrustArrows: THREE.ArrowHelper[] = [];
  private readonly dragArrow: THREE.ArrowHelper;
  private readonly velocityArrow: THREE.ArrowHelper;
  private readonly omegaArrow: THREE.ArrowHelper;

  // Downwash dust & collision spark particle systems
  private readonly dustParticles: DustParticle[] = [];
  private readonly dustPositions = new Float32Array(DUST_COUNT * 3);
  private readonly dustGeom: THREE.BufferGeometry;
  private readonly dustPoints: THREE.Points;
  private dustCursor = 0;

  private readonly sparkParticles: SparkParticle[] = [];
  private readonly sparkPositions = new Float32Array(SPARK_COUNT * 3);
  private readonly sparkGeom: THREE.BufferGeometry;
  private readonly sparkPoints: THREE.Points;

  // Flight ribbon trail
  private readonly trailPositions = new Float32Array(TRAIL_POINTS * 3);
  private readonly trailGeom: THREE.BufferGeometry;
  private readonly trailLine: THREE.Line;
  private trailCount = 0;

  // Scratch vectors to avoid GC churn per frame
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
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

    // Engineering Vector Arrows (visible in 'vectors' camera mode)
    for (let i = 0; i < 4; i++) {
      const arrow = new THREE.ArrowHelper(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(),
        0.2,
        0x22d3ee,
        0.06,
        0.035,
      );
      this.thrustArrows.push(arrow);
      this.vectorGroup.add(arrow);
    }
    this.dragArrow = new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(),
      0.2,
      0xfb923c,
      0.07,
      0.04,
    );
    this.velocityArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(),
      0.2,
      0x34d399,
      0.07,
      0.04,
    );
    this.omegaArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(),
      0.2,
      0xe879f9,
      0.07,
      0.04,
    );
    this.vectorGroup.add(this.dragArrow, this.velocityArrow, this.omegaArrow);
    this.vectorGroup.visible = this.cameraMode === 'vectors';
    this.scene.add(this.vectorGroup);

    // Downwash Dust Particles
    const particleTex = createSoftParticleTexture();
    for (let i = 0; i < DUST_COUNT; i++) {
      this.dustParticles.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.6 });
      this.dustPositions[i * 3 + 1] = -999;
    }
    this.dustGeom = new THREE.BufferGeometry();
    this.dustGeom.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xd6d3d1,
      map: particleTex ?? undefined,
      size: 0.22,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(this.dustGeom, dustMat);
    this.dustPoints.frustumCulled = false;
    this.scene.add(this.dustPoints);

    // Collision Spark Particles
    for (let i = 0; i < SPARK_COUNT; i++) {
      this.sparkParticles.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0 });
      this.sparkPositions[i * 3 + 1] = -999;
    }
    this.sparkGeom = new THREE.BufferGeometry();
    this.sparkGeom.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({
      color: 0xfbbf24,
      map: particleTex ?? undefined,
      size: 0.14,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkPoints = new THREE.Points(this.sparkGeom, sparkMat);
    this.sparkPoints.frustumCulled = false;
    this.scene.add(this.sparkPoints);

    // Flight Trail
    this.trailGeom = new THREE.BufferGeometry();
    this.trailGeom.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    this.trailGeom.setDrawRange(0, 0);
    const trailMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(options.drone.visual_accent || '#22d3ee'),
      transparent: true,
      opacity: 0.55,
    });
    this.trailLine = new THREE.Line(this.trailGeom, trailMat);
    this.trailLine.frustumCulled = false;
    this.scene.add(this.trailLine);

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
    this.trailCount = 0;
    this.trailGeom.setDrawRange(0, 0);
    const trailMat = this.trailLine.material as THREE.LineBasicMaterial;
    trailMat.color.set(drone.visual_accent || '#22d3ee');
  }

  public setEnvironment(env: EnvironmentMeta): void {
    if (this.envMeta.id === env.id) return;
    this.envMeta = env;
    this.windMs = [...env.default_wind_ms] as [number, number, number];
    this.builtEnv.dispose();
    this.builtEnv = buildEnvironmentScene(env, this.scene);
    this.chaseInitialized = false;
    this.trailCount = 0;
    this.trailGeom.setDrawRange(0, 0);
    this.setActiveGate(this.activeGateIndex);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.vectorGroup.visible = mode === 'vectors';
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
    this.tmpQuat.set(
      state.quaternion[0],
      state.quaternion[1],
      state.quaternion[2],
      state.quaternion[3],
    );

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
      this.updateVectors(state);
    }

    // Update particles & flight trail
    this.updateDust(state, safeDt);
    this.updateSparks(state, safeDt);
    this.updateTrail(state);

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

  private updateVectors(state: SimState): void {
    const wbM = Math.max(0.065, this.droneSpec.wheelbase_mm / 1000);
    const weightN = Math.max(0.1, this.droneSpec.physics.mass_kg * 9.80665);
    const baseLen = Math.max(0.18, wbM * 1.4);

    // 4 Motor Thrust Arrows along body +Y_b
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.tmpQuat).normalize();
    for (let i = 0; i < 4; i++) {
      const mp = this.droneRig.motorPositions[i];
      this.tmpVec.set(mp[0], mp[1], mp[2]).applyQuaternion(this.tmpQuat).add(this.tmpPos);
      const arrow = this.thrustArrows[i];
      const thrustN = state.motor_thrust_n[i] || 0;
      const len = (thrustN / (weightN * 0.25)) * baseLen * 0.65;
      arrow.visible = len > 0.015;
      if (arrow.visible) {
        arrow.position.copy(this.tmpVec);
        arrow.setDirection(this.tmpUp);
        arrow.setLength(Math.min(len, baseLen * 3.0), baseLen * 0.22, baseLen * 0.12);
      }
    }

    // Net Aerodynamic Drag Arrow (world frame)
    this.tmpVec2.set(state.drag_force_world[0], state.drag_force_world[1], state.drag_force_world[2]);
    const dragMag = this.tmpVec2.length();
    this.dragArrow.visible = dragMag > 0.01;
    if (this.dragArrow.visible) {
      this.dragArrow.position.copy(this.tmpPos);
      this.dragArrow.setDirection(this.tmpVec2.normalize());
      const len = Math.min((dragMag / weightN) * baseLen * 2.4, baseLen * 3.2);
      this.dragArrow.setLength(Math.max(0.05, len), baseLen * 0.22, baseLen * 0.12);
    }

    // World Velocity Arrow
    this.tmpVec2.set(state.velocity[0], state.velocity[1], state.velocity[2]);
    const velMag = this.tmpVec2.length();
    this.velocityArrow.visible = velMag > 0.12;
    if (this.velocityArrow.visible) {
      this.velocityArrow.position.copy(this.tmpPos);
      this.velocityArrow.setDirection(this.tmpVec2.normalize());
      const len = Math.min((velMag / 10) * baseLen * 2.2, baseLen * 3.5);
      this.velocityArrow.setLength(Math.max(0.06, len), baseLen * 0.22, baseLen * 0.12);
    }

    // Body Angular Velocity Arrow (rotated to world frame)
    this.tmpVec2
      .set(state.angular_velocity[0], state.angular_velocity[1], state.angular_velocity[2])
      .applyQuaternion(this.tmpQuat);
    const omegaMag = this.tmpVec2.length();
    this.omegaArrow.visible = omegaMag > 0.15;
    if (this.omegaArrow.visible) {
      this.omegaArrow.position.copy(this.tmpPos);
      this.omegaArrow.setDirection(this.tmpVec2.normalize());
      const len = Math.min((omegaMag / 6.0) * baseLen * 1.8, baseLen * 2.8);
      this.omegaArrow.setLength(Math.max(0.06, len), baseLen * 0.22, baseLen * 0.12);
    }
  }

  private updateDust(state: SimState, dt: number): void {
    const spawnActive = state.armed && state.altitude_agl < 2.2 && state.total_thrust_n > 0.05;
    if (spawnActive) {
      const groundY = groundHeightAt(this.envMeta.id, state.position[0], state.position[2]);
      const strength = Math.max(0.2, 1.0 - state.altitude_agl / 2.2);
      const toSpawn = Math.ceil(strength * 3);
      for (let s = 0; s < toSpawn; s++) {
        const dp = this.dustParticles[this.dustCursor];
        this.dustCursor = (this.dustCursor + 1) % DUST_COUNT;
        const angle = Math.random() * Math.PI * 2;
        const r = 0.08 + Math.random() * 0.22;
        const radialSpeed = (1.0 + Math.random() * 2.2) * strength;
        dp.x = state.position[0] + Math.cos(angle) * r;
        dp.y = groundY + 0.05;
        dp.z = state.position[2] + Math.sin(angle) * r;
        dp.vx = Math.cos(angle) * radialSpeed;
        dp.vy = 0.25 + Math.random() * 0.45 * strength;
        dp.vz = Math.sin(angle) * radialSpeed;
        dp.maxLife = 0.35 + Math.random() * 0.35;
        dp.life = dp.maxLife;
      }
    }

    for (let i = 0; i < DUST_COUNT; i++) {
      const dp = this.dustParticles[i];
      if (dp.life > 0) {
        dp.life -= dt;
        dp.x += dp.vx * dt;
        dp.y += dp.vy * dt;
        dp.z += dp.vz * dt;
        dp.vx *= 0.94;
        dp.vz *= 0.94;
        this.dustPositions[i * 3] = dp.x;
        this.dustPositions[i * 3 + 1] = dp.y;
        this.dustPositions[i * 3 + 2] = dp.z;
      } else {
        this.dustPositions[i * 3 + 1] = -999;
      }
    }
    (this.dustGeom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateSparks(state: SimState, dt: number): void {
    if (state.collided && state.impact_intensity > 0.15) {
      const burst = Math.min(SPARK_COUNT, Math.ceil(state.impact_intensity * 26));
      for (let i = 0; i < burst; i++) {
        const sp = this.sparkParticles[i];
        const theta = Math.random() * Math.PI * 2;
        const speed = (1.5 + Math.random() * 4.5) * (0.4 + state.impact_intensity);
        sp.x = state.position[0];
        sp.y = state.position[1];
        sp.z = state.position[2];
        sp.vx = Math.cos(theta) * speed;
        sp.vy = 1.2 + Math.random() * 3.8;
        sp.vz = Math.sin(theta) * speed;
        sp.life = 0.25 + Math.random() * 0.3;
      }
    }

    for (let i = 0; i < SPARK_COUNT; i++) {
      const sp = this.sparkParticles[i];
      if (sp.life > 0) {
        sp.life -= dt;
        sp.vy -= 9.81 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.z += sp.vz * dt;
        this.sparkPositions[i * 3] = sp.x;
        this.sparkPositions[i * 3 + 1] = sp.y;
        this.sparkPositions[i * 3 + 2] = sp.z;
      } else {
        this.sparkPositions[i * 3 + 1] = -999;
      }
    }
    (this.sparkGeom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateTrail(state: SimState): void {
    this.trailLine.visible = this.cameraMode === 'chase' || this.cameraMode === 'vectors';
    if (!state.armed || state.speed_ms < 0.25) return;

    if (this.trailCount < TRAIL_POINTS) {
      this.trailPositions[this.trailCount * 3] = state.position[0];
      this.trailPositions[this.trailCount * 3 + 1] = state.position[1];
      this.trailPositions[this.trailCount * 3 + 2] = state.position[2];
      this.trailCount++;
    } else {
      this.trailPositions.copyWithin(0, 3);
      const last = (TRAIL_POINTS - 1) * 3;
      this.trailPositions[last] = state.position[0];
      this.trailPositions[last + 1] = state.position[1];
      this.trailPositions[last + 2] = state.position[2];
    }
    this.trailGeom.setDrawRange(0, this.trailCount);
    (this.trailGeom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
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
    this.dustGeom.dispose();
    const dustMat = this.dustPoints.material as THREE.PointsMaterial;
    const sparkMat = this.sparkPoints.material as THREE.PointsMaterial;
    // Both particle systems share one soft-sprite CanvasTexture.
    dustMat.map?.dispose();
    if (sparkMat.map !== dustMat.map) sparkMat.map?.dispose();
    dustMat.dispose();
    this.sparkGeom.dispose();
    sparkMat.dispose();
    // ArrowHelper.dispose() releases its line + cone geometries and materials.
    for (const arrow of [...this.thrustArrows, this.dragArrow, this.velocityArrow, this.omegaArrow]) {
      this.vectorGroup.remove(arrow);
      arrow.dispose();
    }
    this.scene.remove(this.vectorGroup);
    this.trailGeom.dispose();
    (this.trailLine.material as THREE.LineBasicMaterial).dispose();

    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
