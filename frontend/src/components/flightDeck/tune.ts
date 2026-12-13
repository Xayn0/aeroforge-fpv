/** Flight-deck tune state (PID, wind, camera tilt, mode, payload) and cycling orders for the HUD buttons. */
import type { CameraMode, DroneSpec, EnvironmentMeta, FlightMode, OsdStyle, PIDConfig } from '../../types/drone';

export interface Tune {
  droneId: string;
  pid: PIDConfig;
  windMs: number;
  tilt: number;
  flightMode: FlightMode;
  payloadKg: number;
}

export const CAMERA_ORDER: CameraMode[] = ['fpv', 'chase', 'los', 'vectors'];
export const MODE_ORDER: FlightMode[] = ['angle', 'horizon', 'acro'];
export const OSD_ORDER: OsdStyle[] = ['digital', 'analog', 'minimal'];

export function windVector(env: EnvironmentMeta, speed: number): [number, number, number] {
  const [x, y, z] = env.default_wind_ms;
  const mag = Math.hypot(x, y, z);
  if (mag < 1e-6) return [speed, 0, -speed * 0.4];
  const f = speed / mag;
  return [x * f, y * f, z * f];
}

export function freshTune(drone: DroneSpec, env: EnvironmentMeta): Tune {
  return {
    droneId: drone.id,
    pid: structuredClone(drone.default_pid),
    windMs: Math.hypot(...env.default_wind_ms),
    tilt: drone.physics.camera_tilt_deg,
    flightMode: 'angle',
    payloadKg: 0,
  };
}
