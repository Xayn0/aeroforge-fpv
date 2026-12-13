/**
 * In-browser flight solver. It is a TypeScript port of backend/app/physics (SimulationSession),
 * used when the WebSocket to the Python solver is down or too slow, and for the "local" solver
 * option. The physics modules live in ./physics; parity with the backend is checked by
 * src/sim/__tests__/backendParity.test.ts against reference runs exported from Python.
 *
 * Known differences: random sequences (gyro noise, wind gusts, propwash jitter) come from a
 * different PRNG, so noisy runs agree statistically, not sample by sample.
 */
import { OFFLINE_DRONES, OFFLINE_ENVIRONMENTS } from '../data/backendCatalog';
import type {
  ControlInput,
  EnvironmentMeta,
  FlightMode,
  PhysicsParams,
  PIDConfig,
  RatesConfig,
  SimState,
} from '../types/drone';
import { avionicsPowerW, ocvPerCell, solveBatteryLoad } from './physics/battery';
import { collisionRadii, resolveCollisions } from './physics/collisions';
import { GRAVITY, PHYSICS_SUBSTEP_HZ } from './physics/constants';
import { FlightController, type ControllerOutput } from './physics/controller';
import {
  clamp,
  eulerPilotDegFromRot,
  normalizeQuat,
  quatFromYaw,
  quatToRotMatrix,
  type Vec3,
  type Vec4,
} from './physics/math';
import { PropulsionSystem, type PropulsionOutput } from './physics/propulsion';
import { restingBody, rk4Step, type RigidBodyState } from './physics/rigidBody';
import { groundHeightAt } from './physics/terrain';
import { GustModel } from './physics/wind';

export { GRAVITY } from './physics/constants';
export { alpineTerrainY, groundHeightAt } from './physics/terrain';

export interface DronePhysicsBundle {
  id: string;
  physics: PhysicsParams;
  default_pid: PIDConfig;
  default_rates: RatesConfig;
}

export const FALLBACK_DRONE_CONFIGS: Record<string, DronePhysicsBundle> = Object.fromEntries(
  OFFLINE_DRONES.map((d) => [
    d.id,
    { id: d.id, physics: d.physics, default_pid: d.default_pid, default_rates: d.default_rates },
  ]),
);
export const FALLBACK_ENVIRONMENTS: Record<string, EnvironmentMeta> = { ...OFFLINE_ENVIRONMENTS };

export interface LocalSimConfigUpdate {
  pid?: PIDConfig;
  rates?: RatesConfig;
  wind_ms?: [number, number, number];
  flight_mode?: FlightMode;
  battery_soc?: number;
  payload_kg?: number;
  camera_tilt_deg?: number;
}

const clonePid = (pid: PIDConfig): PIDConfig => ({
  ...pid,
  roll: { ...pid.roll },
  pitch: { ...pid.pitch },
  yaw: { ...pid.yaw },
});
const cloneRates = (r: RatesConfig): RatesConfig => ({
  center_dps: [...r.center_dps],
  max_dps: [...r.max_dps],
  expo: [...r.expo],
});

export class LocalDroneSimulator {
  private physics!: PhysicsParams;
  private pid!: PIDConfig;
  private rates!: RatesConfig;
  private env: EnvironmentMeta;
  private flightMode: FlightMode = 'acro';
  private payloadKg = 0;

  private propulsion!: PropulsionSystem;
  private fc!: FlightController;
  private wind: GustModel;
  private body: RigidBodyState = restingBody([0, 0, 0], [0, 0, 0, 1]);

  private simTime = 0;
  private armed = false;
  private crashed = false;
  private collided = false;
  private impactIntensity = 0;
  private onGround = true;
  private lastProp: PropulsionOutput | null = null;
  private lastFc: ControllerOutput | null = null;

  constructor(drone: DronePhysicsBundle | string = 'freestyle_5', env: EnvironmentMeta | string = 'bando_park') {
    this.env = this.resolveEnv(env);
    this.wind = new GustModel(this.env.default_wind_ms);
    this.loadDrone(this.resolveDrone(drone));
    this.reset({ fresh_battery: true });
  }

  private resolveDrone(drone: DronePhysicsBundle | string): DronePhysicsBundle {
    if (typeof drone !== 'string') return drone;
    return FALLBACK_DRONE_CONFIGS[drone] ?? FALLBACK_DRONE_CONFIGS.freestyle_5;
  }

  private resolveEnv(env: EnvironmentMeta | string): EnvironmentMeta {
    if (typeof env !== 'string') return env;
    return FALLBACK_ENVIRONMENTS[env] ?? FALLBACK_ENVIRONMENTS.bando_park;
  }

  private loadDrone(b: DronePhysicsBundle): void {
    this.physics = { ...b.physics };
    this.pid = clonePid(b.default_pid);
    this.rates = cloneRates(b.default_rates);
    this.payloadKg = 0;
    this.propulsion = new PropulsionSystem(this.physics);
    this.fc = new FlightController(this.physics, this.pid, this.rates);
  }

  private get massKg(): number {
    return Math.max(0.01, this.physics.mass_kg + this.payloadKg);
  }

  /** Payload adds mass near the centre, so inertia grows more slowly than mass. */
  private get inertiaDiag(): Vec3 {
    const scale = 1 + 0.65 * (this.payloadKg / Math.max(this.physics.mass_kg, 0.01));
    return this.physics.inertia_diag.map((i) => i * scale) as Vec3;
  }

  /** Accepts a full DroneSpec (or just its physics and tune), or a catalog id. */
  public switchDrone(drone: DronePhysicsBundle | string): void {
    this.loadDrone(this.resolveDrone(drone));
    this.reset({ fresh_battery: true });
  }

  public switchEnvironment(env: EnvironmentMeta | string): void {
    this.env = this.resolveEnv(env);
    this.wind.setMeanWind(this.env.default_wind_ms);
    this.reset({ fresh_battery: true });
  }

  public updateConfig(cfg: LocalSimConfigUpdate): void {
    if (cfg.pid) {
      this.pid = clonePid(cfg.pid);
      this.fc.pid = this.pid;
    }
    if (cfg.rates) {
      this.rates = cloneRates(cfg.rates);
      this.fc.rates = this.rates;
    }
    if (cfg.wind_ms) this.wind.setMeanWind(cfg.wind_ms);
    if (cfg.flight_mode) this.flightMode = cfg.flight_mode;
    if (typeof cfg.battery_soc === 'number') this.propulsion.setSoc(cfg.battery_soc);
    if (typeof cfg.payload_kg === 'number') this.payloadKg = Math.max(0, cfg.payload_kg);
    if (typeof cfg.camera_tilt_deg === 'number') this.physics.camera_tilt_deg = cfg.camera_tilt_deg;
  }

  /** Throttle that holds altitude: hover motor speed, corrected for battery sag under hover load. */
  public getHoverThrottle(): number {
    const p = this.physics;
    const omegaH = Math.sqrt((this.massKg * GRAVITY) / Math.max(4 * p.motor_kt_thrust, 1e-12));
    const pShaft = 4 * p.motor_kq_torque * omegaH ** 3;
    const pElec = pShaft / Math.max(p.motor_efficiency, 0.1) + avionicsPowerW(p.battery_cells);
    const vOc = p.battery_cells * ocvPerCell(this.propulsion.soc, p.battery_chemistry);
    const vHover = solveBatteryLoad(vOc, p.battery_internal_r_ohm, pElec, p.battery_cells).vTerm;
    const omegaMax = this.propulsion.maxOmegaAtVoltage(vHover);
    const omegaIdle = Math.min(p.motor_omega_idle, omegaMax * 0.4);
    const uEff = clamp((omegaH - omegaIdle) / Math.max(omegaMax - omegaIdle, 1), 0, 1);
    const db = p.mosfet_deadband;
    return clamp(db > 0 ? db + uEff * (1 - db) : uEff, 0.05, 0.98);
  }

  public reset(opts?: { position?: [number, number, number]; yaw_rad?: number; fresh_battery?: boolean }): void {
    const pos: Vec3 = [...(opts?.position ?? this.env.spawn_position)];
    const { rVert } = collisionRadii(this.physics);
    const gY = groundHeightAt(this.env.id, pos[0], pos[2]);
    if (pos[1] < gY + rVert) pos[1] = gY + rVert;

    this.body = restingBody(pos, normalizeQuat(quatFromYaw(opts?.yaw_rad ?? this.env.spawn_yaw_rad)));
    this.simTime = 0;
    this.armed = false;
    this.crashed = false;
    this.collided = false;
    this.impactIntensity = 0;
    this.onGround = true;
    this.lastProp = null;
    this.lastFc = null;
    this.propulsion.reset(opts?.fresh_battery !== false);
    this.fc.reset();
    this.wind.reset();
  }

  /**
   * Continue from a snapshot of either solver (used on a Python -> local handoff). Controller
   * memory is re-seeded from the snapshot: I-term from pid_i and gyro/setpoint history.
   */
  public setState(state: SimState): void {
    const rpmToRad = (2 * Math.PI) / 60;
    this.body = {
      position: [...state.position],
      velocity: [...state.velocity],
      quaternion: normalizeQuat([...state.quaternion]),
      angularVelocity: [...state.angular_velocity],
      acceleration: [...state.acceleration],
      dragForceWorld: [...state.drag_force_world],
    };
    this.simTime = state.sim_time;
    this.armed = state.armed;
    this.crashed = state.crashed;
    this.collided = false;
    this.impactIntensity = 0;
    this.flightMode = state.flight_mode;
    this.onGround = state.altitude_agl < 0.06 && Math.abs(state.velocity[1]) < 0.5;

    const prop = this.propulsion;
    prop.omega = state.motor_rpm.map((r) => r * rpmToRad) as Vec4;
    prop.soc = clamp(state.battery_soc, 0, 1);
    prop.mahUsed = state.mah_used;
    prop.vTerm = state.battery_voltage;
    prop.currentA = state.current_a;
    prop.powerW = state.power_w;
    this.lastProp = {
      omega: [...prop.omega],
      motorRpm: [...state.motor_rpm],
      motorNorm: [...state.motor_norm],
      thrustN: [...state.motor_thrust_n],
      totalThrustN: state.total_thrust_n,
      bodyTorque: [0, 0, 0],
      propwashTorque: [0, 0, 0],
      propwashIntensity: state.propwash_intensity,
      groundEffect: state.ground_effect_factor,
    };
    this.fc.restore([...state.pid_i], [...state.gyro_dps], [...state.setpoint_dps]);
    this.lastFc = {
      motorCmd: [0, 0, 0, 0],
      setpointDps: [...state.setpoint_dps],
      gyroDps: [...state.gyro_dps],
      pidP: [...state.pid_p],
      pidI: [...state.pid_i],
      pidD: [...state.pid_d],
    };
  }

  public step(dt: number, control: ControlInput): SimState {
    const frameDt = clamp(dt, 1e-4, 0.1);
    this.flightMode = control.flight_mode;
    let armed = control.arm && !this.crashed;
    this.armed = armed;
    let ctrl: ControlInput = armed === control.arm ? control : { ...control, arm: armed };

    const nSub = Math.max(1, Math.ceil(frameDt * PHYSICS_SUBSTEP_HZ - 1e-9));
    const h = frameDt / nSub;
    const p = this.physics;
    const mass = this.massKg;
    const inertia = this.inertiaDiag;
    let frameCollided = false;
    let frameImpact = 0;

    for (let s = 0; s < nSub; s++) {
      const wind = this.wind.step(h);
      const fcOut = this.fc.step(ctrl, this.body.quaternion, this.body.angularVelocity, h, this.onGround);
      const zAgl = Math.max(
        0,
        this.body.position[1] - groundHeightAt(this.env.id, this.body.position[0], this.body.position[2]),
      );
      const prop = this.propulsion.step(fcOut.motorCmd, armed, h, zAgl, this.body.velocity, mass);
      const torque = prop.bodyTorque.map((t, i) => t + prop.propwashTorque[i]) as Vec3;

      this.body = rk4Step(
        this.body,
        {
          thrustN: prop.totalThrustN,
          bodyTorque: torque,
          windWorld: wind,
          massKg: mass,
          inertiaDiag: inertia,
          dragCoeffs: p.drag_coeffs,
          angularDragCoeffs: p.angular_drag_coeffs,
        },
        h,
      );

      const contact = resolveCollisions(this.body, this.env, p);
      this.onGround = contact.onGround;
      if (contact.crashed) this.crashed = true;
      if (contact.collided) {
        frameCollided = true;
        frameImpact = Math.max(frameImpact, contact.impact);
      }
      if (this.crashed) {
        armed = false;
        this.armed = false;
        ctrl = { ...ctrl, arm: false };
      }
      this.simTime += h;
      this.lastProp = prop;
      this.lastFc = fcOut;
    }

    this.collided = frameCollided;
    this.impactIntensity = frameImpact;
    return this.getState();
  }

  public getState(): SimState {
    const b = this.body;
    const R = quatToRotMatrix(b.quaternion);
    const agl = Math.max(0, b.position[1] - groundHeightAt(this.env.id, b.position[0], b.position[2]));
    const speed = Math.hypot(...b.velocity);
    // IMU proper acceleration: 1 g resting on the ground, 0 g in free fall.
    const gForce =
      this.onGround && speed < 0.05 && !this.armed
        ? 1.0
        : Math.hypot(b.acceleration[0], b.acceleration[1] + GRAVITY, b.acceleration[2]) / GRAVITY;
    const prop = this.propulsion;
    const lp = this.lastProp;
    const lf = this.lastFc;
    const zero3: Vec3 = [0, 0, 0];
    const zero4: Vec4 = [0, 0, 0, 0];

    return {
      sim_time: this.simTime,
      position: [...b.position],
      velocity: [...b.velocity],
      acceleration: [...b.acceleration],
      quaternion: [...b.quaternion],
      angular_velocity: [...b.angularVelocity],
      euler_deg: eulerPilotDegFromRot(R),
      motor_rpm: lp ? [...lp.motorRpm] : zero4,
      motor_norm: lp ? [...lp.motorNorm] : zero4,
      motor_thrust_n: lp ? [...lp.thrustN] : zero4,
      total_thrust_n: lp?.totalThrustN ?? 0,
      drag_force_world: [...b.dragForceWorld],
      battery_voltage: prop.vTerm,
      battery_cell_voltage: prop.vTerm / this.physics.battery_cells,
      battery_soc: prop.soc,
      current_a: prop.currentA,
      mah_used: prop.mahUsed,
      power_w: prop.powerW,
      g_force: gForce,
      ground_effect_factor: lp?.groundEffect ?? 1,
      propwash_intensity: lp?.propwashIntensity ?? 0,
      armed: this.armed,
      flight_mode: this.flightMode,
      crashed: this.crashed,
      collided: this.collided,
      impact_intensity: this.impactIntensity,
      altitude_agl: agl,
      speed_ms: speed,
      setpoint_dps: lf ? [...lf.setpointDps] : zero3,
      gyro_dps: lf ? [...lf.gyroDps] : zero3,
      pid_p: lf ? [...lf.pidP] : zero3,
      pid_i: lf ? [...lf.pidI] : zero3,
      pid_d: lf ? [...lf.pidD] : zero3,
    };
  }
}
