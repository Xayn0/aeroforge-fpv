/** Visual effects that follow the drone: downwash dust near the ground, impact sparks and a flight trail. */
import * as THREE from 'three';
import { groundHeightAt } from '../../sim/physics/terrain';
import type { SimState } from '../../types/drone';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

const DUST_COUNT = 72;
const SPARK_COUNT = 48;
const TRAIL_POINTS = 90;
const HIDDEN_Y = -999;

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

function makePoints(count: number, positions: Float32Array, material: THREE.PointsMaterial): THREE.Points {
  for (let i = 0; i < count; i++) positions[i * 3 + 1] = HIDDEN_Y;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geom, material);
  points.frustumCulled = false;
  return points;
}

export class FlightParticles {
  private readonly dust: Particle[] = [];
  private readonly dustPositions = new Float32Array(DUST_COUNT * 3);
  private readonly dustPoints: THREE.Points;
  private dustCursor = 0;

  private readonly sparks: Particle[] = [];
  private readonly sparkPositions = new Float32Array(SPARK_COUNT * 3);
  private readonly sparkPoints: THREE.Points;

  private readonly trailPositions = new Float32Array(TRAIL_POINTS * 3);
  private readonly trailGeom = new THREE.BufferGeometry();
  private readonly trailLine: THREE.Line;
  private trailCount = 0;

  constructor(
    private readonly scene: THREE.Scene,
    accentHex: string,
  ) {
    const tex = createSoftParticleTexture();
    const blank = (): Particle => ({ x: 0, y: HIDDEN_Y, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.6 });
    for (let i = 0; i < DUST_COUNT; i++) this.dust.push(blank());
    for (let i = 0; i < SPARK_COUNT; i++) this.sparks.push(blank());

    this.dustPoints = makePoints(
      DUST_COUNT,
      this.dustPositions,
      new THREE.PointsMaterial({
        color: 0xd6d3d1,
        map: tex ?? undefined,
        size: 0.22,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );
    this.sparkPoints = makePoints(
      SPARK_COUNT,
      this.sparkPositions,
      new THREE.PointsMaterial({
        color: 0xfbbf24,
        map: tex ?? undefined,
        size: 0.14,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    this.trailGeom.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    this.trailGeom.setDrawRange(0, 0);
    this.trailLine = new THREE.Line(
      this.trailGeom,
      new THREE.LineBasicMaterial({ color: new THREE.Color(accentHex), transparent: true, opacity: 0.55 }),
    );
    this.trailLine.frustumCulled = false;
    scene.add(this.dustPoints, this.sparkPoints, this.trailLine);
  }

  update(state: SimState, envId: string, dt: number, showTrail: boolean): void {
    this.updateDust(state, envId, dt);
    this.updateSparks(state, dt);
    this.updateTrail(state, showTrail);
  }

  resetTrail(accentHex?: string): void {
    this.trailCount = 0;
    this.trailGeom.setDrawRange(0, 0);
    if (accentHex) (this.trailLine.material as THREE.LineBasicMaterial).color.set(accentHex);
  }

  private updateDust(state: SimState, envId: string, dt: number): void {
    if (state.armed && state.altitude_agl < 2.2 && state.total_thrust_n > 0.05) {
      const groundY = groundHeightAt(envId, state.position[0], state.position[2]);
      const strength = Math.max(0.2, 1.0 - state.altitude_agl / 2.2);
      const toSpawn = Math.ceil(strength * 3);
      for (let s = 0; s < toSpawn; s++) {
        const dp = this.dust[this.dustCursor];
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
      const dp = this.dust[i];
      if (dp.life > 0) {
        dp.life -= dt;
        dp.x += dp.vx * dt;
        dp.y += dp.vy * dt;
        dp.z += dp.vz * dt;
        dp.vx *= 0.94;
        dp.vz *= 0.94;
        this.dustPositions.set([dp.x, dp.y, dp.z], i * 3);
      } else {
        this.dustPositions[i * 3 + 1] = HIDDEN_Y;
      }
    }
    (this.dustPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateSparks(state: SimState, dt: number): void {
    if (state.collided && state.impact_intensity > 0.15) {
      const burst = Math.min(SPARK_COUNT, Math.ceil(state.impact_intensity * 26));
      for (let i = 0; i < burst; i++) {
        const sp = this.sparks[i];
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
      const sp = this.sparks[i];
      if (sp.life > 0) {
        sp.life -= dt;
        sp.vy -= 9.81 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.z += sp.vz * dt;
        this.sparkPositions.set([sp.x, sp.y, sp.z], i * 3);
      } else {
        this.sparkPositions[i * 3 + 1] = HIDDEN_Y;
      }
    }
    (this.sparkPoints.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateTrail(state: SimState, visible: boolean): void {
    this.trailLine.visible = visible;
    if (!state.armed || state.speed_ms < 0.25) return;
    if (this.trailCount < TRAIL_POINTS) {
      this.trailPositions.set([state.position[0], state.position[1], state.position[2]], this.trailCount * 3);
      this.trailCount++;
    } else {
      this.trailPositions.copyWithin(0, 3);
      this.trailPositions.set([state.position[0], state.position[1], state.position[2]], (TRAIL_POINTS - 1) * 3);
    }
    this.trailGeom.setDrawRange(0, this.trailCount);
    (this.trailGeom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.dustPoints, this.sparkPoints, this.trailLine);
    const dustMat = this.dustPoints.material as THREE.PointsMaterial;
    const sparkMat = this.sparkPoints.material as THREE.PointsMaterial;
    // Both particle systems share one soft-sprite texture.
    dustMat.map?.dispose();
    if (sparkMat.map !== dustMat.map) sparkMat.map?.dispose();
    for (const obj of [this.dustPoints, this.sparkPoints]) obj.geometry.dispose();
    dustMat.dispose();
    sparkMat.dispose();
    this.trailGeom.dispose();
    (this.trailLine.material as THREE.LineBasicMaterial).dispose();
  }
}
