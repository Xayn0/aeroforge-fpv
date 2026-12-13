import { ControllerEngine } from '../input/controllerEngine';
import type {
  BatteryChemistry,
  ControlInput,
  DroneSpec,
  EnvironmentMeta,
  FlightMode,
  PIDConfig,
  PhysicsParams,
  RatesConfig,
  SimState,
} from '../types/drone';

export const GRAVITY = 9.80665;

// Betaflight 4.x normalized PID scales — mirror of backend/app/physics/flight_controller.py
const PTERM_SCALE = 3.2029e-5; // mixer_norm / (deg/s)
const ITERM_SCALE = 2.44381e-4; // mixer_norm / deg
const DTERM_SCALE = 5.29e-7; // mixer_norm / (deg/s^2)
const FFTERM_SCALE = 1.3754e-7; // mixer_norm / (deg/s^2)
const YAW_MULT = 2.2; // yaw torque authority compensation
const RAD2DEG = 180 / Math.PI;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Exact mirror of backend/app/environments_data.py::alpine_terrain_y
 */
export function alpineTerrainY(x: number, z: number): number {
  const raw = Math.max(
    0.0,
    12.0 * Math.exp(-Math.pow((z + 55.0) / 35.0, 2)) +
      4.5 * Math.sin(x * 0.035) * Math.cos(z * 0.025) +
      2.2 * Math.cos(x * 0.08 + z * 0.05) +
      18.0 * Math.exp(-Math.pow((x - 42.0) / 24.0, 2) - Math.pow((z + 40.0) / 28.0, 2)),
  );
  const padDist = Math.hypot(x, z - 45.0);
  if (padDist < 8.0) {
    const blend = Math.max(0.0, Math.min(1.0, (padDist - 4.0) / 4.0));
    return 2.0 * (1.0 - blend) + raw * blend;
  }
  return raw;
}

export function groundHeightAt(envId: string, x: number, z: number): number {
  if (envId === 'alpine_ridge') {
    return alpineTerrainY(x, z);
  }
  return 0.0;
}

export const FALLBACK_ENVIRONMENTS: Record<string, EnvironmentMeta> = {
  bando_park: {
    id: 'bando_park',
    name: 'Bando & Tech-Park Arena',
    subtitle: 'Sunlit concrete industrial playground with dive tower, shipping containers, and 10 race gates',
    indoor: false,
    recommended_drones: ['freestyle_5', 'toothpick_35', 'cinewhoop_3', 'longrange_7'],
    spawn_position: [0.0, 0.16, 22.0],
    spawn_yaw_rad: 0.0,
    default_wind_ms: [1.4, 0.0, -0.6],
    ceiling_y: null,
    colliders: [
      { name: 'Concrete Dive Tower', center: [0.0, 7.5, -28.0], half_extents: [3.0, 7.5, 3.0] },
      { name: 'Shipping Container West', center: [-14.0, 1.45, 4.0], half_extents: [1.5, 1.45, 4.5] },
      { name: 'Shipping Container East Low', center: [15.0, 1.45, -6.0], half_extents: [1.5, 1.45, 4.5] },
      { name: 'Shipping Container East High', center: [15.0, 4.35, -6.0], half_extents: [1.5, 1.45, 4.5] },
      { name: 'Warehouse Wall West', center: [-26.0, 3.5, -18.0], half_extents: [0.6, 3.5, 10.0] },
      { name: 'Warehouse Wall East', center: [26.0, 3.5, 12.0], half_extents: [0.6, 3.5, 10.0] },
      { name: 'Launchpad Platform', center: [0.0, 0.06, 22.0], half_extents: [1.8, 0.06, 1.8] },
    ],
    gates: [
      { index: 0, position: [0.0, 2.8, 12.0], yaw_rad: 0.0, radius_m: 2.2 },
      { index: 1, position: [-6.0, 3.2, 4.0], yaw_rad: 0.45, radius_m: 2.2 },
      { index: 2, position: [-14.0, 5.2, 4.0], yaw_rad: 1.57, radius_m: 2.2 },
      { index: 3, position: [-10.0, 3.5, -10.0], yaw_rad: -0.5, radius_m: 2.2 },
      { index: 4, position: [0.0, 11.5, -20.0], yaw_rad: 0.0, radius_m: 2.4 },
      { index: 5, position: [0.0, 3.2, -36.0], yaw_rad: 3.14159, radius_m: 2.4 },
      { index: 6, position: [12.0, 3.2, -22.0], yaw_rad: 2.6, radius_m: 2.2 },
      { index: 7, position: [15.0, 7.8, -6.0], yaw_rad: 3.14159, radius_m: 2.2 },
      { index: 8, position: [10.0, 2.8, 10.0], yaw_rad: 2.5, radius_m: 2.2 },
      { index: 9, position: [0.0, 2.8, 17.0], yaw_rad: 0.0, radius_m: 2.2 },
    ],
    medal_times_s: { bronze: 45.0, silver: 34.0, gold: 26.0, ace: 20.5 },
  },
  maker_loft: {
    id: 'maker_loft',
    name: 'Maker Loft & Garage',
    subtitle: 'Indoor micro-drone & Arduino workbench circuit with precision hoops, shelves, and zero wind',
    indoor: true,
    recommended_drones: ['nanobuzz_arduino', 'tinywhoop_65', 'cinewhoop_3'],
    spawn_position: [0.0, 0.12, 12.0],
    spawn_yaw_rad: 0.0,
    default_wind_ms: [0.0, 0.0, 0.0],
    ceiling_y: 7.5,
    colliders: [
      { name: 'Soldering Workbench', center: [-9.5, 0.48, 4.0], half_extents: [2.8, 0.48, 1.1] },
      { name: 'Parts Shelving West', center: [-12.5, 1.8, -6.0], half_extents: [0.9, 1.8, 3.6] },
      { name: 'Parts Shelving East', center: [12.0, 1.8, -4.0], half_extents: [0.9, 1.8, 4.0] },
      { name: 'Support Pillar West', center: [-4.5, 3.75, -2.0], half_extents: [0.45, 3.75, 0.45] },
      { name: 'Support Pillar East', center: [4.5, 3.75, -2.0], half_extents: [0.45, 3.75, 0.45] },
      { name: 'Assembly Desk East', center: [8.5, 0.42, 7.0], half_extents: [2.2, 0.42, 1.2] },
      { name: 'Launchpad Mat', center: [0.0, 0.03, 12.0], half_extents: [1.2, 0.03, 1.2] },
      { name: 'Loft Wall North', center: [0.0, 3.75, -18.5], half_extents: [17.0, 3.75, 0.5] },
      { name: 'Loft Wall South', center: [0.0, 3.75, 18.5], half_extents: [17.0, 3.75, 0.5] },
      { name: 'Loft Wall West', center: [-16.5, 3.75, 0.0], half_extents: [0.5, 3.75, 18.5] },
      { name: 'Loft Wall East', center: [16.5, 3.75, 0.0], half_extents: [0.5, 3.75, 18.5] },
    ],
    gates: [
      { index: 0, position: [0.0, 1.8, 6.0], yaw_rad: 0.0, radius_m: 1.2 },
      { index: 1, position: [-7.5, 1.9, 4.0], yaw_rad: 0.9, radius_m: 1.2 },
      { index: 2, position: [-8.5, 2.5, -5.0], yaw_rad: 0.2, radius_m: 1.2 },
      { index: 3, position: [-1.5, 4.0, -11.0], yaw_rad: -1.3, radius_m: 1.2 },
      { index: 4, position: [6.5, 2.8, -10.0], yaw_rad: -2.2, radius_m: 1.2 },
      { index: 5, position: [8.2, 2.2, 0.0], yaw_rad: 3.14159, radius_m: 1.2 },
      { index: 6, position: [8.2, 2.0, 7.0], yaw_rad: 2.7, radius_m: 1.2 },
      { index: 7, position: [0.0, 1.8, 9.0], yaw_rad: 1.57, radius_m: 1.2 },
    ],
    medal_times_s: { bronze: 42.0, silver: 31.0, gold: 23.0, ace: 17.5 },
  },
  alpine_ridge: {
    id: 'alpine_ridge',
    name: 'Alpine Ridge & Wind Valley',
    subtitle: 'High-altitude mountain ridge with cliff-dive gates, radio tower, and ridge wind shear',
    indoor: false,
    recommended_drones: ['longrange_7', 'freestyle_5', 'toothpick_35'],
    spawn_position: [0.0, 2.16, 45.0],
    spawn_yaw_rad: 0.0,
    default_wind_ms: [3.2, 0.2, -1.5],
    ceiling_y: null,
    colliders: [
      { name: 'Alpine Helipad', center: [0.0, 1.96, 45.0], half_extents: [2.6, 0.14, 2.6] },
      { name: 'Cliff Observation Deck', center: [0.0, 14.5, -52.0], half_extents: [4.0, 0.4, 3.0] },
      { name: 'Radio Relay Tower', center: [42.0, 26.0, -40.0], half_extents: [1.4, 8.0, 1.4] },
    ],
    gates: [
      { index: 0, position: [0.0, 8.5, 25.0], yaw_rad: 0.0, radius_m: 3.2 },
      { index: 1, position: [-18.0, 12.0, 5.0], yaw_rad: 0.5, radius_m: 3.2 },
      { index: 2, position: [-22.0, 15.0, -25.0], yaw_rad: -0.3, radius_m: 3.2 },
      { index: 3, position: [0.0, 20.5, -52.0], yaw_rad: -1.4, radius_m: 3.2 },
      { index: 4, position: [32.0, 36.5, -44.0], yaw_rad: -1.8, radius_m: 3.2 },
      { index: 5, position: [48.0, 26.5, -24.0], yaw_rad: -2.8, radius_m: 3.2 },
      { index: 6, position: [34.0, 14.0, 4.0], yaw_rad: 2.8, radius_m: 3.2 },
      { index: 7, position: [16.0, 9.0, 22.0], yaw_rad: 2.4, radius_m: 3.2 },
      { index: 8, position: [6.0, 7.5, 34.0], yaw_rad: 1.9, radius_m: 3.2 },
      { index: 9, position: [0.0, 7.0, 38.0], yaw_rad: 0.0, radius_m: 3.2 },
    ],
    medal_times_s: { bronze: 55.0, silver: 42.0, gold: 32.0, ace: 25.0 },
  },
};

export interface DronePhysicsBundle {
  id: string;
  physics: PhysicsParams;
  default_pid: PIDConfig;
  default_rates: RatesConfig;
}

export const FALLBACK_DRONE_CONFIGS: Record<string, DronePhysicsBundle> = {
  nanobuzz_arduino: {
    id: 'nanobuzz_arduino',
    physics: {
      mass_kg: 0.068,
      inertia_diag: [0.000054, 0.0001041, 0.000054],
      arm_lx_m: 0.03889,
      arm_lz_m: 0.03889,
      prop_radius_m: 0.0275,
      prop_pitch_in: 1.4,
      motor_kv: 13500,
      motor_kt_thrust: 2.135787417594242e-8,
      motor_kq_torque: 9.397464637414664e-11,
      motor_omega_idle: 0.0,
      motor_omega_max: 3800.07,
      motor_tau_s: 0.055,
      motor_efficiency: 0.55,
      drag_coeffs: [0.06261, 0.11895, 0.05322],
      angular_drag_coeffs: [0.0004, 0.0003, 0.0004],
      battery_cells: 1,
      battery_capacity_mah: 500,
      battery_internal_r_ohm: 0.065,
      battery_chemistry: 'lipo',
      controller_arch: 'arduino_ymfc',
      loop_hz: 250,
      gyro_noise_dps: 3.8,
      gyro_bias_dps: 1.4,
      mosfet_deadband: 0.05,
      ducted: false,
      ground_effect_strength: 1.15,
      propwash_sensitivity: 0.5,
      camera_tilt_deg: 5,
      hover_throttle_est: 0.7485,
      twr: 1.85,
      est_flight_time_min: 5.5,
      max_speed_ms: 9.0,
    },
    default_pid: {
      roll: { p: 36, i: 45, d: 24, ff: 0 },
      pitch: { p: 38, i: 48, d: 26, ff: 0 },
      yaw: { p: 55, i: 40, d: 0, ff: 0 },
      angle_gain: 4.0,
      angle_limit_deg: 40,
      d_lpf_hz: 60,
      tpa_rate: 0.2,
      tpa_breakpoint: 0.75,
    },
    default_rates: {
      center_dps: [150, 150, 120],
      max_dps: [420, 420, 300],
      expo: [0.3, 0.3, 0.2],
    },
  },
  tinywhoop_65: {
    id: 'tinywhoop_65',
    physics: {
      mass_kg: 0.031,
      inertia_diag: [0.000008, 0.0000153, 0.000008],
      arm_lx_m: 0.02298,
      arm_lz_m: 0.02298,
      prop_radius_m: 0.0155,
      prop_pitch_in: 0.9,
      motor_kv: 19500,
      motor_kt_thrust: 1.1289202155606437e-8,
      motor_kq_torque: 3.849617935061795e-11,
      motor_omega_idle: 531.75,
      motor_omega_max: 5317.46,
      motor_tau_s: 0.018,
      motor_efficiency: 0.66,
      drag_coeffs: [0.03645, 0.06925, 0.03098],
      angular_drag_coeffs: [0.00012, 0.0001, 0.00012],
      battery_cells: 1,
      battery_capacity_mah: 300,
      battery_internal_r_ohm: 0.09,
      battery_chemistry: 'lipo',
      controller_arch: 'betaflight',
      loop_hz: 480,
      gyro_noise_dps: 1.6,
      gyro_bias_dps: 0.0,
      mosfet_deadband: 0.0,
      ducted: true,
      ground_effect_strength: 1.35,
      propwash_sensitivity: 0.45,
      camera_tilt_deg: 15,
      hover_throttle_est: 0.4311,
      twr: 4.2,
      est_flight_time_min: 3.8,
      max_speed_ms: 13.0,
    },
    default_pid: {
      roll: { p: 60, i: 85, d: 50, ff: 90 },
      pitch: { p: 64, i: 90, d: 55, ff: 95 },
      yaw: { p: 60, i: 90, d: 0, ff: 90 },
      angle_gain: 5.0,
      angle_limit_deg: 55,
      d_lpf_hz: 90,
      tpa_rate: 0.4,
      tpa_breakpoint: 0.6,
    },
    default_rates: {
      center_dps: [200, 200, 180],
      max_dps: [780, 780, 600],
      expo: [0.45, 0.45, 0.35],
    },
  },
  cinewhoop_3: {
    id: 'cinewhoop_3',
    physics: {
      mass_kg: 0.255,
      inertia_diag: [0.0002061, 0.0003874, 0.0002061],
      arm_lx_m: 0.0449,
      arm_lz_m: 0.0449,
      prop_radius_m: 0.0381,
      prop_pitch_in: 1.8,
      motor_kv: 3800,
      motor_kt_thrust: 1.7466895839700322e-7,
      motor_kq_torque: 1.730270701880714e-9,
      motor_omega_idle: 414.49,
      motor_omega_max: 4144.89,
      motor_tau_s: 0.028,
      motor_efficiency: 0.7,
      drag_coeffs: [0.12246, 0.23267, 0.10409],
      angular_drag_coeffs: [0.0008, 0.0006, 0.0008],
      battery_cells: 4,
      battery_capacity_mah: 850,
      battery_internal_r_ohm: 0.06,
      battery_chemistry: 'lipo',
      controller_arch: 'betaflight',
      loop_hz: 480,
      gyro_noise_dps: 1.4,
      gyro_bias_dps: 0.0,
      mosfet_deadband: 0.0,
      ducted: true,
      ground_effect_strength: 1.2,
      propwash_sensitivity: 0.65,
      camera_tilt_deg: 10,
      hover_throttle_est: 0.396,
      twr: 4.8,
      est_flight_time_min: 5.0,
      max_speed_ms: 24.0,
    },
    default_pid: {
      roll: { p: 52, i: 95, d: 46, ff: 80 },
      pitch: { p: 56, i: 100, d: 50, ff: 85 },
      yaw: { p: 50, i: 90, d: 0, ff: 80 },
      angle_gain: 5.5,
      angle_limit_deg: 50,
      d_lpf_hz: 100,
      tpa_rate: 0.45,
      tpa_breakpoint: 0.55,
    },
    default_rates: {
      center_dps: [170, 170, 150],
      max_dps: [560, 560, 420],
      expo: [0.35, 0.35, 0.3],
    },
  },
  toothpick_35: {
    id: 'toothpick_35',
    physics: {
      mass_kg: 0.178,
      inertia_diag: [0.0002263, 0.0004305, 0.0002263],
      arm_lx_m: 0.05303,
      arm_lz_m: 0.05303,
      prop_radius_m: 0.04445,
      prop_pitch_in: 2.0,
      motor_kv: 3500,
      motor_kt_thrust: 1.9817195361994802e-7,
      motor_kq_torque: 1.761748667681338e-9,
      motor_omega_idle: 406.4,
      motor_omega_max: 4063.96,
      motor_tau_s: 0.022,
      motor_efficiency: 0.74,
      drag_coeffs: [0.07599, 0.14437, 0.06459],
      angular_drag_coeffs: [0.0005, 0.0004, 0.0005],
      battery_cells: 4,
      battery_capacity_mah: 650,
      battery_internal_r_ohm: 0.075,
      battery_chemistry: 'lipo',
      controller_arch: 'betaflight',
      loop_hz: 480,
      gyro_noise_dps: 1.3,
      gyro_bias_dps: 0.0,
      mosfet_deadband: 0.0,
      ducted: false,
      ground_effect_strength: 1.0,
      propwash_sensitivity: 0.4,
      camera_tilt_deg: 25,
      hover_throttle_est: 0.2946,
      twr: 7.5,
      est_flight_time_min: 5.5,
      max_speed_ms: 33.0,
    },
    default_pid: {
      roll: { p: 45, i: 80, d: 38, ff: 110 },
      pitch: { p: 48, i: 84, d: 42, ff: 115 },
      yaw: { p: 45, i: 80, d: 0, ff: 110 },
      angle_gain: 5.0,
      angle_limit_deg: 55,
      d_lpf_hz: 110,
      tpa_rate: 0.4,
      tpa_breakpoint: 0.6,
    },
    default_rates: {
      center_dps: [200, 200, 180],
      max_dps: [720, 720, 560],
      expo: [0.5, 0.5, 0.4],
    },
  },
  freestyle_5: {
    id: 'freestyle_5',
    physics: {
      mass_kg: 0.645,
      inertia_diag: [0.0018153, 0.0034482, 0.0018153],
      arm_lx_m: 0.07955,
      arm_lz_m: 0.07955,
      prop_radius_m: 0.06477,
      prop_pitch_in: 4.3,
      motor_kv: 1950,
      motor_kt_thrust: 1.2210507959341308e-6,
      motor_kq_torque: 1.581749201053073e-8,
      motor_omega_idle: 444.61,
      motor_omega_max: 3705.07,
      motor_tau_s: 0.026,
      motor_efficiency: 0.78,
      drag_coeffs: [0.25109, 0.47706, 0.21342],
      angular_drag_coeffs: [0.002, 0.001, 0.002],
      battery_cells: 6,
      battery_capacity_mah: 1300,
      battery_internal_r_ohm: 0.045,
      battery_chemistry: 'lipo',
      controller_arch: 'betaflight',
      loop_hz: 480,
      gyro_noise_dps: 1.0,
      gyro_bias_dps: 0.0,
      mosfet_deadband: 0.0,
      ducted: false,
      ground_effect_strength: 1.0,
      propwash_sensitivity: 0.35,
      camera_tilt_deg: 30,
      hover_throttle_est: 0.2127,
      twr: 10.6,
      est_flight_time_min: 4.2,
      max_speed_ms: 42.0,
    },
    default_pid: {
      roll: { p: 45, i: 80, d: 40, ff: 120 },
      pitch: { p: 47, i: 84, d: 46, ff: 125 },
      yaw: { p: 45, i: 80, d: 0, ff: 120 },
      angle_gain: 5.0,
      angle_limit_deg: 60,
      d_lpf_hz: 120,
      tpa_rate: 0.65,
      tpa_breakpoint: 0.35,
    },
    default_rates: {
      center_dps: [220, 220, 200],
      max_dps: [820, 820, 640],
      expo: [0.55, 0.55, 0.45],
    },
  },
  longrange_7: {
    id: 'longrange_7',
    physics: {
      mass_kg: 1.16,
      inertia_diag: [0.0063993, 0.0114986, 0.0057676],
      arm_lx_m: 0.10539,
      arm_lz_m: 0.11705,
      prop_radius_m: 0.0889,
      prop_pitch_in: 3.5,
      motor_kv: 1300,
      motor_kt_thrust: 2.51711129411959e-6,
      motor_kq_torque: 4.475423880944631e-8,
      motor_omega_idle: 247.0,
      motor_omega_max: 2470.05,
      motor_tau_s: 0.042,
      motor_efficiency: 0.82,
      drag_coeffs: [0.33787, 0.64196, 0.28719],
      angular_drag_coeffs: [0.006, 0.004, 0.006],
      battery_cells: 6,
      battery_capacity_mah: 4000,
      battery_internal_r_ohm: 0.11,
      battery_chemistry: 'liion',
      controller_arch: 'betaflight',
      loop_hz: 480,
      gyro_noise_dps: 0.9,
      gyro_bias_dps: 0.0,
      mosfet_deadband: 0.0,
      ducted: false,
      ground_effect_strength: 1.0,
      propwash_sensitivity: 0.5,
      camera_tilt_deg: 18,
      hover_throttle_est: 0.367,
      twr: 5.4,
      est_flight_time_min: 16.0,
      max_speed_ms: 34.0,
    },
    default_pid: {
      roll: { p: 40, i: 75, d: 36, ff: 100 },
      pitch: { p: 44, i: 80, d: 40, ff: 105 },
      yaw: { p: 40, i: 75, d: 0, ff: 100 },
      angle_gain: 4.5,
      angle_limit_deg: 50,
      d_lpf_hz: 90,
      tpa_rate: 0.4,
      tpa_breakpoint: 0.5,
    },
    default_rates: {
      center_dps: [180, 180, 150],
      max_dps: [600, 600, 450],
      expo: [0.45, 0.45, 0.35],
    },
  },
};

function cellOcvVoltage(soc: number, chemistry: BatteryChemistry): number {
  const s = clamp(soc, 0, 1);
  if (chemistry === 'liion') {
    // 21700 Li-Ion discharge curve: 4.20V -> 3.60V nominal -> 2.85V empty
    if (s > 0.15) {
      return 3.25 + 0.95 * Math.pow((s - 0.15) / 0.85, 0.85);
    }
    return 2.85 + (s / 0.15) * 0.4;
  }
  // High-discharge LiPo curve: 4.20V -> 3.80V plateau -> 3.30V empty
  if (s > 0.2) {
    return 3.68 + 0.52 * Math.pow((s - 0.2) / 0.8, 1.15);
  }
  return 3.3 + (s / 0.2) * 0.38;
}

interface RigidBodyState {
  pos: [number, number, number];
  vel: [number, number, number];
  quat: [number, number, number, number]; // [qx, qy, qz, qw]
  omega: [number, number, number]; // body [wx, wy, wz]
  motorOmega: [number, number, number, number];
}

interface RigidBodyDeriv {
  dPos: [number, number, number];
  dVel: [number, number, number];
  dQuat: [number, number, number, number];
  dOmega: [number, number, number];
  dMotorOmega: [number, number, number, number];
}

function normalizeQuat(q: [number, number, number, number]): [number, number, number, number] {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len < 1e-12) return [0, 0, 0, 1];
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

function quatFromYaw(yawRad: number): [number, number, number, number] {
  const half = yawRad * 0.5;
  return [0, Math.sin(half), 0, Math.cos(half)];
}

/**
 * 3x3 rotation matrix R(q) mapping body vector -> world vector (row-major 9 floats)
 */
function quatToRotMatrix(q: [number, number, number, number]): [
  number, number, number,
  number, number, number,
  number, number, number,
] {
  const [x, y, z, w] = q;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  return [
    1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
    2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
    2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy),
  ];
}

function rotBodyToWorld(
  R: readonly number[],
  v: readonly [number, number, number],
): [number, number, number] {
  return [
    R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
    R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
    R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
  ];
}

function rotWorldToBody(
  R: readonly number[],
  v: readonly [number, number, number],
): [number, number, number] {
  return [
    R[0] * v[0] + R[3] * v[1] + R[6] * v[2],
    R[1] * v[0] + R[4] * v[1] + R[7] * v[2],
    R[2] * v[0] + R[5] * v[1] + R[8] * v[2],
  ];
}

/**
 * Extract pilot-convention Euler angles [roll_deg (+right), pitch_deg (+noseUp), yaw_deg (+yawRight)]
 */
function eulerPilotDegFromRot(R: readonly number[]): [number, number, number] {
  // Body forward (-Z_b) in world is [-R02, -R12, -R22]
  // Body right (+X_b) in world is [R00, R10, R20]
  // Body up (+Y_b) in world is [R01, R11, R21]
  const pitchRad = Math.asin(clamp(-R[5], -1, 1));
  const rollRad = Math.atan2(-R[3], R[4]);
  const yawRad = Math.atan2(-R[2], R[8]);
  return [rollRad * RAD2DEG, pitchRad * RAD2DEG, yawRad * RAD2DEG];
}

/**
 * Quad-X mixer with optional AirMode desaturation (mirror of flight_controller.mix_quad_x).
 */
function mixQuadX(
  throttle: number,
  rollCmd: number,
  pitchCmd: number,
  yawCmd: number,
  airmode: boolean,
): [number, number, number, number] {
  const mix: [number, number, number, number] = [
    -rollCmd - pitchCmd - yawCmd,
    -rollCmd + pitchCmd + yawCmd,
    rollCmd - pitchCmd + yawCmd,
    rollCmd + pitchCmd - yawCmd,
  ];
  if (!airmode) {
    return [
      clamp(throttle + mix[0], 0, 1),
      clamp(throttle + mix[1], 0, 1),
      clamp(throttle + mix[2], 0, 1),
      clamp(throttle + mix[3], 0, 1),
    ];
  }
  const span = Math.max(...mix) - Math.min(...mix);
  const k = span > 1.0 ? 1.0 / span : 1.0;
  const u: [number, number, number, number] = [
    throttle + mix[0] * k,
    throttle + mix[1] * k,
    throttle + mix[2] * k,
    throttle + mix[3] * k,
  ];
  const uMax = Math.max(...u);
  if (uMax > 1.0) for (let i = 0; i < 4; i++) u[i] -= uMax - 1.0;
  const uMin = Math.min(...u);
  if (uMin < 0.0) for (let i = 0; i < 4; i++) u[i] -= uMin;
  return [clamp(u[0], 0, 1), clamp(u[1], 0, 1), clamp(u[2], 0, 1), clamp(u[3], 0, 1)];
}

function clonePid(pid: PIDConfig): PIDConfig {
  return {
    roll: { ...pid.roll },
    pitch: { ...pid.pitch },
    yaw: { ...pid.yaw },
    angle_gain: pid.angle_gain,
    angle_limit_deg: pid.angle_limit_deg,
    d_lpf_hz: pid.d_lpf_hz,
    tpa_rate: pid.tpa_rate,
    tpa_breakpoint: pid.tpa_breakpoint,
  };
}

function cloneRates(rates: RatesConfig): RatesConfig {
  return {
    center_dps: [...rates.center_dps] as [number, number, number],
    max_dps: [...rates.max_dps] as [number, number, number],
    expo: [...rates.expo] as [number, number, number],
  };
}

export interface LocalSimConfigUpdate {
  pid?: PIDConfig;
  rates?: RatesConfig;
  wind_ms?: [number, number, number];
  flight_mode?: FlightMode;
  battery_soc?: number;
  payload_kg?: number;
  camera_tilt_deg?: number;
}

export class LocalDroneSimulator {
  private physics: PhysicsParams;
  private pid: PIDConfig;
  private rates: RatesConfig;
  private env: EnvironmentMeta;
  private windMs: [number, number, number];
  private flightMode: FlightMode = 'angle';
  private payloadKg = 0;

  private simTime = 0;
  private body: RigidBodyState;
  private lastAccel: [number, number, number] = [0, 0, 0];
  private lastDragWorld: [number, number, number] = [0, 0, 0];
  private lastMotorNorm: [number, number, number, number] = [0, 0, 0, 0];
  private lastMotorThrust: [number, number, number, number] = [0, 0, 0, 0];
  private lastTotalThrust = 0;
  private lastGroundEffect = 1.0;
  private lastPropwash = 0.0;

  private batterySoc = 1.0;
  private batteryVoltage = 0;
  private batteryCellVoltage = 4.2;
  private currentA = 0;
  private mahUsed = 0;
  private powerW = 0;

  private armed = false;
  private crashed = false;
  private collided = false;
  private impactIntensity = 0;

  // Flight controller internal state
  private pidIntegral: [number, number, number] = [0, 0, 0];
  private prevGyroDps: [number, number, number] = [0, 0, 0];
  private filteredDGyro: [number, number, number] = [0, 0, 0];
  private filteredFF: [number, number, number] = [0, 0, 0];
  private loopAccumS = 0;
  private onGround = true;
  private prevSetpointDps: [number, number, number] = [0, 0, 0];
  private lastSetpointDps: [number, number, number] = [0, 0, 0];
  private lastGyroDps: [number, number, number] = [0, 0, 0];
  private lastPidP: [number, number, number] = [0, 0, 0];
  private lastPidI: [number, number, number] = [0, 0, 0];
  private lastPidD: [number, number, number] = [0, 0, 0];

  constructor(drone: DroneSpec | string = 'freestyle_5', env: EnvironmentMeta | string = 'bando_park') {
    const resolvedDrone = this.resolveDrone(drone);
    const resolvedEnv = this.resolveEnv(env);
    this.physics = { ...resolvedDrone.physics };
    this.pid = clonePid(resolvedDrone.default_pid);
    this.rates = cloneRates(resolvedDrone.default_rates);
    this.env = resolvedEnv;
    this.windMs = [...resolvedEnv.default_wind_ms] as [number, number, number];
    this.body = {
      pos: [...resolvedEnv.spawn_position] as [number, number, number],
      vel: [0, 0, 0],
      quat: quatFromYaw(resolvedEnv.spawn_yaw_rad),
      omega: [0, 0, 0],
      motorOmega: [0, 0, 0, 0],
    };
    this.reset({ fresh_battery: true });
  }

  private resolveDrone(drone: DroneSpec | string): DronePhysicsBundle {
    if (typeof drone !== 'string') {
      return {
        id: drone.id,
        physics: drone.physics,
        default_pid: drone.default_pid,
        default_rates: drone.default_rates,
      };
    }
    return FALLBACK_DRONE_CONFIGS[drone] ?? FALLBACK_DRONE_CONFIGS.freestyle_5;
  }

  private resolveEnv(env: EnvironmentMeta | string): EnvironmentMeta {
    if (typeof env !== 'string') return env;
    return FALLBACK_ENVIRONMENTS[env] ?? FALLBACK_ENVIRONMENTS.bando_park;
  }

  public switchDrone(drone: DroneSpec | string): void {
    const resolved = this.resolveDrone(drone);
    this.physics = { ...resolved.physics };
    this.pid = clonePid(resolved.default_pid);
    this.rates = cloneRates(resolved.default_rates);
    this.payloadKg = 0;
    this.reset({ fresh_battery: true });
  }

  public switchEnvironment(env: EnvironmentMeta | string): void {
    const resolved = this.resolveEnv(env);
    this.env = resolved;
    this.windMs = [...resolved.default_wind_ms] as [number, number, number];
    this.reset({ fresh_battery: true });
  }

  public updateConfig(cfg: LocalSimConfigUpdate): void {
    if (cfg.pid) this.pid = clonePid(cfg.pid);
    if (cfg.rates) this.rates = cloneRates(cfg.rates);
    if (cfg.wind_ms) this.windMs = [...cfg.wind_ms] as [number, number, number];
    if (cfg.flight_mode) this.flightMode = cfg.flight_mode;
    if (typeof cfg.battery_soc === 'number') {
      this.batterySoc = clamp(cfg.battery_soc, 0.02, 1.0);
      this.updateBatteryTelemetry(this.currentA, 0);
    }
    if (typeof cfg.payload_kg === 'number') {
      this.payloadKg = Math.max(0, cfg.payload_kg);
    }
    if (typeof cfg.camera_tilt_deg === 'number') {
      this.physics.camera_tilt_deg = clamp(cfg.camera_tilt_deg, 0, 65);
    }
  }

  public getHoverThrottle(): number {
    const p = this.physics;
    const totalMass = p.mass_kg + this.payloadKg;
    const thrustPerMotor = (totalMass * GRAVITY) / 4.0;
    const omegaHover = Math.sqrt(Math.max(0, thrustPerMotor / p.motor_kt_thrust));
    const pShaftH = 4.0 * p.motor_kq_torque * omegaHover * omegaHover * omegaHover;
    const pElecH = pShaftH / Math.max(0.1, p.motor_efficiency) + (1.0 + 0.55 * p.battery_cells);
    const vOcv = p.battery_cells * cellOcvVoltage(this.batterySoc, p.battery_chemistry);
    const rEff = Math.max(1e-4, p.battery_internal_r_ohm);
    const vMin = p.battery_cells * 2.6;
    const disc = vOcv * vOcv - 4.0 * rEff * pElecH;
    const iHover = disc >= 0 ? (vOcv - Math.sqrt(disc)) / (2.0 * rEff) : (vOcv - vMin) / rEff;
    const vHover = Math.max(vMin, vOcv - iHover * rEff);

    const vFull = p.battery_cells * 4.2;
    const vRatio = clamp(vHover / Math.max(1, vFull), 0.5, 1.05);
    const omegaMaxEff = p.motor_omega_max * vRatio;
    const omegaIdleEff = Math.min(p.motor_omega_idle, omegaMaxEff * 0.4);
    const span = Math.max(1, omegaMaxEff - omegaIdleEff);
    const uEff = clamp((omegaHover - omegaIdleEff) / span, 0, 1);
    const db = p.mosfet_deadband;
    const uHover = db > 0 ? db + uEff * (1 - db) : uEff;
    return clamp(uHover, 0.05, 0.98);
  }

  public reset(opts?: {
    position?: [number, number, number];
    yaw_rad?: number;
    fresh_battery?: boolean;
  }): void {
    const pos: [number, number, number] = opts?.position
      ? [opts.position[0], opts.position[1], opts.position[2]]
      : [this.env.spawn_position[0], this.env.spawn_position[1], this.env.spawn_position[2]];
    const yaw = opts?.yaw_rad ?? this.env.spawn_yaw_rad;

    this.body = {
      pos,
      vel: [0, 0, 0],
      quat: quatFromYaw(yaw),
      omega: [0, 0, 0],
      motorOmega: [0, 0, 0, 0],
    };
    this.lastAccel = [0, 0, 0];
    this.lastDragWorld = [0, 0, 0];
    this.lastMotorNorm = [0, 0, 0, 0];
    this.lastMotorThrust = [0, 0, 0, 0];
    this.lastTotalThrust = 0;
    this.lastGroundEffect = 1.0;
    this.lastPropwash = 0.0;
    this.crashed = false;
    this.collided = false;
    this.impactIntensity = 0;

    this.pidIntegral = [0, 0, 0];
    this.prevGyroDps = [0, 0, 0];
    this.filteredDGyro = [0, 0, 0];
    this.filteredFF = [0, 0, 0];
    this.loopAccumS = 0;
    this.onGround = true;
    this.prevSetpointDps = [0, 0, 0];
    this.lastSetpointDps = [0, 0, 0];
    this.lastGyroDps = [0, 0, 0];
    this.lastPidP = [0, 0, 0];
    this.lastPidI = [0, 0, 0];
    this.lastPidD = [0, 0, 0];

    if (opts?.fresh_battery !== false) {
      this.batterySoc = 1.0;
      this.mahUsed = 0;
    }
    this.currentA = 0.25;
    this.updateBatteryTelemetry(this.currentA, 0);
  }

  /**
   * Restore full rigid-body + electrical state from a SimState snapshot (e.g. a Python-solver frame)
   * so a solver handoff continues the flight without freezing or jumping. Controller memory is
   * re-seeded from the snapshot: I-term from pid_i, D/FF filters cleared, gyro history = last gyro.
   */
  public setState(state: SimState): void {
    const rpmToRad = (2 * Math.PI) / 60;
    this.body = {
      pos: [state.position[0], state.position[1], state.position[2]],
      vel: [state.velocity[0], state.velocity[1], state.velocity[2]],
      quat: normalizeQuat([state.quaternion[0], state.quaternion[1], state.quaternion[2], state.quaternion[3]]),
      omega: [state.angular_velocity[0], state.angular_velocity[1], state.angular_velocity[2]],
      motorOmega: [
        state.motor_rpm[0] * rpmToRad,
        state.motor_rpm[1] * rpmToRad,
        state.motor_rpm[2] * rpmToRad,
        state.motor_rpm[3] * rpmToRad,
      ],
    };
    this.simTime = state.sim_time;
    this.batterySoc = clamp(state.battery_soc, 0.01, 1.0);
    this.mahUsed = state.mah_used;
    this.batteryVoltage = state.battery_voltage;
    this.batteryCellVoltage = state.battery_cell_voltage;
    this.currentA = state.current_a;
    this.powerW = state.power_w;
    this.armed = state.armed;
    this.crashed = state.crashed;
    this.collided = false;
    this.impactIntensity = 0;
    this.flightMode = state.flight_mode;

    this.lastAccel = [state.acceleration[0], state.acceleration[1], state.acceleration[2]];
    this.lastDragWorld = [state.drag_force_world[0], state.drag_force_world[1], state.drag_force_world[2]];
    this.lastMotorNorm = [...state.motor_norm] as [number, number, number, number];
    this.lastMotorThrust = [...state.motor_thrust_n] as [number, number, number, number];
    this.lastTotalThrust = state.total_thrust_n;
    this.lastGroundEffect = state.ground_effect_factor;
    this.lastPropwash = state.propwash_intensity;

    this.lastSetpointDps = [...state.setpoint_dps] as [number, number, number];
    this.lastGyroDps = [...state.gyro_dps] as [number, number, number];
    this.prevSetpointDps = [...state.setpoint_dps] as [number, number, number];
    this.prevGyroDps = [...state.gyro_dps] as [number, number, number];
    this.pidIntegral = [
      clamp(state.pid_i[0], -0.35, 0.35),
      clamp(state.pid_i[1], -0.35, 0.35),
      clamp(state.pid_i[2], -0.35, 0.35),
    ];
    this.lastPidP = [...state.pid_p] as [number, number, number];
    this.lastPidI = [...state.pid_i] as [number, number, number];
    this.lastPidD = [...state.pid_d] as [number, number, number];
    this.filteredDGyro = [0, 0, 0];
    this.filteredFF = [0, 0, 0];
    this.loopAccumS = 0;
    this.onGround = state.altitude_agl < 0.06 && Math.abs(state.velocity[1]) < 0.5;
  }

  public step(dt: number, control: ControlInput): SimState {
    const frameDt = clamp(dt, 0.0005, 0.05);
    this.flightMode = control.flight_mode;
    this.armed = control.arm && !this.crashed;

    // Sub-step at >= 480 Hz (same as the Python solver); Arduino's slower loop is a zero-order hold below.
    const steps = Math.max(1, Math.ceil(frameDt * 480 - 1e-9));
    const h = frameDt / steps;

    this.collided = false;
    this.impactIntensity = 0;

    for (let s = 0; s < steps; s++) {
      this.stepSub(h, control);
    }

    return this.getState();
  }

  private stepSub(dt: number, control: ControlInput): void {
    this.simTime += dt;
    const p = this.physics;
    const totalMass = p.mass_kg + this.payloadKg;

    const R = quatToRotMatrix(this.body.quat);
    const eulerDeg = eulerPilotDegFromRot(R);

    // True pilot-convention gyro rates (deg/s) from Contract Section 1:
    // pilot_roll_dps = -deg(wz), pilot_pitch_dps = +deg(wx), pilot_yaw_dps = -deg(wy)
    const trueGyroDps: [number, number, number] = [
      -this.body.omega[2] * RAD2DEG,
      this.body.omega[0] * RAD2DEG,
      -this.body.omega[1] * RAD2DEG,
    ];

    // Simulated IMU noise & Arduino MPU-6050 bias drift (deterministic multi-tone for reproducibility)
    const isArduino = p.controller_arch === 'arduino_ymfc';
    const t = this.simTime;
    const noiseScale = (isArduino ? Math.max(p.gyro_noise_dps, 2.8) : p.gyro_noise_dps) * (this.armed ? 0.45 : 0.12);
    const driftRoll = isArduino ? p.gyro_bias_dps + 1.6 * Math.sin(t * 0.43 + 0.4) : p.gyro_bias_dps;
    const driftPitch = isArduino ? p.gyro_bias_dps + 1.6 * Math.cos(t * 0.37 + 1.1) : p.gyro_bias_dps;
    const driftYaw = isArduino ? p.gyro_bias_dps + 1.9 * Math.sin(t * 0.29 + 2.3) : p.gyro_bias_dps;
    // MPU-6050 complementary-filter attitude estimate drift (Arduino only)
    const estBiasRoll = isArduino ? 1.2 * Math.sin(t * 0.21 + 0.3) : 0;
    const estBiasPitch = isArduino ? 1.2 * Math.cos(t * 0.17 + 0.9) : 0;

    const measuredGyroDps: [number, number, number] = [
      trueGyroDps[0] + driftRoll + noiseScale * Math.sin(t * 173.1 + 0.7),
      trueGyroDps[1] + driftPitch + noiseScale * Math.sin(t * 211.7 + 1.9),
      trueGyroDps[2] + driftYaw + noiseScale * Math.sin(t * 149.3 + 3.1),
    ];

    // Arduino YMFC runs its control update at loop_hz with a zero-order hold in between.
    let runController = true;
    let effDt = dt;
    if (isArduino && this.armed) {
      this.loopAccumS += dt;
      if (this.loopAccumS < 1.0 / Math.max(p.loop_hz, 50)) {
        runController = false;
      } else {
        effDt = this.loopAccumS;
        this.loopAccumS = 0;
      }
    }

    // 1. Flight Controller Setpoint (Betaflight Actual Rates + Angle/Horizon/Acro)
    const stickRoll = clamp(control.roll, -1, 1);
    const stickPitch = clamp(control.pitch, -1, 1);
    const stickYaw = clamp(control.yaw, -1, 1);

    const acroRoll = ControllerEngine.applyActualRates(
      stickRoll,
      this.rates.center_dps[0],
      this.rates.max_dps[0],
      this.rates.expo[0],
    );
    // Contract Section 1: control.pitch = +1 (forward) targets nose DOWN (pilot_pitch_dps < 0)
    const acroPitch = -ControllerEngine.applyActualRates(
      stickPitch,
      this.rates.center_dps[1],
      this.rates.max_dps[1],
      this.rates.expo[1],
    );
    const acroYaw = ControllerEngine.applyActualRates(
      stickYaw,
      this.rates.center_dps[2],
      this.rates.max_dps[2],
      this.rates.expo[2],
    );

    let spRoll = acroRoll;
    let spPitch = acroPitch;
    const spYaw = acroYaw;

    if (this.flightMode === 'angle' || this.flightMode === 'horizon') {
      const targetRollDeg = stickRoll * this.pid.angle_limit_deg;
      const targetPitchDeg = -stickPitch * this.pid.angle_limit_deg;
      const angleRollDps = clamp(
        (targetRollDeg - (eulerDeg[0] + estBiasRoll)) * this.pid.angle_gain,
        -this.rates.max_dps[0],
        this.rates.max_dps[0],
      );
      const anglePitchDps = clamp(
        (targetPitchDeg - (eulerDeg[1] + estBiasPitch)) * this.pid.angle_gain,
        -this.rates.max_dps[1],
        this.rates.max_dps[1],
      );

      if (this.flightMode === 'angle') {
        spRoll = angleRollDps;
        spPitch = anglePitchDps;
      } else {
        const deflection = Math.max(Math.abs(stickRoll), Math.abs(stickPitch));
        const h = Math.max(0, Math.min(1, 1 - deflection / 0.75));
        spRoll = angleRollDps * h + acroRoll * (1 - h);
        spPitch = anglePitchDps * h + acroPitch * (1 - h);
      }
    }
    const setpoint: [number, number, number] = [spRoll, spPitch, spYaw];

    // 2. PID Controller
    const throttle = this.armed ? clamp(control.throttle, 0, 1) : 0;
    let motorCmd: [number, number, number, number] = [0, 0, 0, 0];

    if (this.armed && !runController) {
      // Held between Arduino loop ticks: previous motor command / telemetry stay latched.
      motorCmd = [...this.lastMotorNorm] as [number, number, number, number];
    } else if (this.armed) {
      this.lastGyroDps = measuredGyroDps;
      this.lastSetpointDps = setpoint;
      const freezeI = this.onGround && throttle < 0.06;

      // TPA (Throttle PID Attenuation)
      const tpaFactor =
        throttle > this.pid.tpa_breakpoint
          ? Math.max(
              0.2,
              1.0 - this.pid.tpa_rate * ((throttle - this.pid.tpa_breakpoint) / Math.max(1.0 - this.pid.tpa_breakpoint, 1e-4)),
            )
          : 1.0;

      // PT1 D-term low-pass (MPU-6050 DLPF caps Arduino at ~45 Hz) and ~65 Hz PT1 on the FF derivative
      const dLpfHz = isArduino ? Math.min(this.pid.d_lpf_hz, 45) : this.pid.d_lpf_hz;
      const rcD = 1.0 / (2 * Math.PI * Math.max(dLpfHz, 1));
      const dAlpha = effDt / (rcD + effDt);
      const rcFF = 1.0 / (2 * Math.PI * 65);
      const ffAlpha = effDt / (rcFF + effDt);
      const invDt = 1.0 / Math.max(effDt, 1e-5);
      const ffMult = isArduino ? 0.25 : 1.0;

      const axesPid = [this.pid.roll, this.pid.pitch, this.pid.yaw] as const;
      const axisCmd: [number, number, number] = [0, 0, 0];
      const pidPOut: [number, number, number] = [0, 0, 0];
      const pidIOut: [number, number, number] = [0, 0, 0];
      const pidDOut: [number, number, number] = [0, 0, 0];

      for (let k = 0; k < 3; k++) {
        const gains = axesPid[k];
        const err = setpoint[k] - measuredGyroDps[k];
        const mult = k === 2 ? YAW_MULT : 1.0;
        const kp = gains.p * PTERM_SCALE * mult;
        const ki = gains.i * ITERM_SCALE * mult;
        const kd = gains.d * DTERM_SCALE * mult;
        const kff = gains.ff * FFTERM_SCALE * mult;

        const pVal = kp * err * tpaFactor;

        // I-term with anti-windup and stick-transient relax
        const spDeriv = (setpoint[k] - this.prevSetpointDps[k]) * invDt;
        if (freezeI) {
          this.pidIntegral[k] *= 0.92;
        } else {
          const relax = Math.max(0, 1.0 - Math.abs(spDeriv) / 8000.0);
          this.pidIntegral[k] = clamp(this.pidIntegral[k] + ki * err * effDt * relax, -0.35, 0.35);
        }
        const iVal = this.pidIntegral[k];

        // D-term on gyro measurement (no setpoint kick) + PT1 + TPA
        const rawD = -(measuredGyroDps[k] - this.prevGyroDps[k]) * invDt;
        this.filteredDGyro[k] += dAlpha * (rawD - this.filteredDGyro[k]);
        const dVal = kd * this.filteredDGyro[k] * tpaFactor;

        // Feed-forward (attenuated on Arduino YMFC)
        this.filteredFF[k] += ffAlpha * (spDeriv - this.filteredFF[k]);
        const ffVal = kff * this.filteredFF[k] * ffMult;

        pidPOut[k] = pVal;
        pidIOut[k] = iVal;
        pidDOut[k] = dVal;
        const sum = pVal + iVal + dVal + ffVal;
        axisCmd[k] = isArduino ? clamp(sum, -0.55, 0.55) : sum;
      }

      this.lastPidP = pidPOut;
      this.lastPidI = pidIOut;
      this.lastPidD = pidDOut;
      this.prevGyroDps = [...measuredGyroDps] as [number, number, number];
      this.prevSetpointDps = [...setpoint] as [number, number, number];

      // Quad-X mixer (Contract Section 2); AirMode off on Arduino and while idling on the ground
      const useAirmode = !isArduino && !(this.onGround && throttle < 0.04);
      motorCmd = mixQuadX(throttle, axisCmd[0], axisCmd[1], axisCmd[2], useAirmode);

      if (isArduino) {
        // 8-bit ATmega328P timer PWM quantization (255 steps)
        for (let i = 0; i < 4; i++) motorCmd[i] = Math.round(motorCmd[i] * 255) / 255;
      }
    } else {
      this.lastGyroDps = measuredGyroDps;
      this.lastSetpointDps = setpoint;
      this.pidIntegral = [0, 0, 0];
      this.filteredDGyro = [0, 0, 0];
      this.filteredFF = [0, 0, 0];
      this.loopAccumS = 0;
      this.lastPidP = [0, 0, 0];
      this.lastPidI = [0, 0, 0];
      this.lastPidD = [0, 0, 0];
      this.prevGyroDps = [...measuredGyroDps] as [number, number, number];
      this.prevSetpointDps = [...setpoint] as [number, number, number];
    }

    this.lastMotorNorm = motorCmd;

    // 3. Target Motor Omega with Battery Voltage Scaling & MOSFET Deadband
    const vFull = p.battery_cells * 4.2;
    const vRatio = clamp(this.batteryVoltage / Math.max(1, vFull), 0.5, 1.05);
    const omegaTarget: [number, number, number, number] = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      if (!this.armed) {
        omegaTarget[i] = 0;
      } else {
        const db = p.mosfet_deadband;
        const effectiveCmd =
          db > 0
            ? motorCmd[i] < db
              ? 0
              : (motorCmd[i] - db) / Math.max(1 - db, 1e-4)
            : motorCmd[i];
        const maxEff = p.motor_omega_max * vRatio;
        const idleEff = Math.min(p.motor_omega_idle, maxEff * 0.4);
        omegaTarget[i] =
          db > 0 && effectiveCmd <= 0
            ? idleEff * 0.4
            : idleEff + effectiveCmd * Math.max(0, maxEff - idleEff);
      }
    }

    // 4. Environment Aerodynamic Factors (Ground Effect + Propwash + Wind)
    const groundY = groundHeightAt(this.env.id, this.body.pos[0], this.body.pos[2]);
    const agl = Math.max(0.03, this.body.pos[1] - groundY);
    let geFactor = 1.0;
    if (agl < 4.5 * p.prop_radius_m && R[4] > 0.35) {
      const ratio = p.prop_radius_m / (4.0 * Math.max(agl, p.prop_radius_m * 0.65));
      const rawGe = 1.0 / Math.max(0.76, 1.0 - ratio * ratio);
      geFactor = clamp(1.0 + (rawGe - 1.0) * p.ground_effect_strength, 1.0, 1.28);
    }
    this.lastGroundEffect = geFactor;

    const horizSpeed = Math.hypot(this.body.vel[0], this.body.vel[2]);
    const descentRate = Math.max(0, -this.body.vel[1]);
    const rawPropwash =
      this.armed && descentRate > 1.2
        ? clamp(((descentRate - 1.2) / 7.0) * (1.0 / (1.0 + horizSpeed * 0.28)) * p.propwash_sensitivity * 2.2, 0, 1)
        : 0;
    this.lastPropwash = rawPropwash;

    const wind = this.sampleWind(this.body.pos);

    // 5. RK4 Integration of 6-DOF Rigid Body + First-Order Motor Spool
    const evalDeriv = (st: RigidBodyState): RigidBodyDeriv => {
      const Rm = quatToRotMatrix(st.quat);
      const thrusts: [number, number, number, number] = [0, 0, 0, 0];
      const torquesQ: [number, number, number, number] = [0, 0, 0, 0];
      const propwashLoss = 1.0 - 0.14 * rawPropwash;
      let totalT = 0;

      for (let i = 0; i < 4; i++) {
        const w2 = st.motorOmega[i] * st.motorOmega[i];
        thrusts[i] = p.motor_kt_thrust * w2 * geFactor * propwashLoss;
        torquesQ[i] = p.motor_kq_torque * w2;
        totalT += thrusts[i];
      }

      // Thrust force in world along body +Y_b
      const thrustWorld = rotBodyToWorld(Rm, [0, totalT, 0]);

      // Relative airspeed & aerodynamic drag
      const vRelWorld: [number, number, number] = [
        st.vel[0] - wind[0],
        st.vel[1] - wind[1],
        st.vel[2] - wind[2],
      ];
      const vRelBody = rotWorldToBody(Rm, vRelWorld);
      const dragBody: [number, number, number] = [
        -p.drag_coeffs[0] * vRelBody[0] * (1 + 0.12 * Math.abs(vRelBody[0])),
        -p.drag_coeffs[1] * vRelBody[1] * (1 + 0.12 * Math.abs(vRelBody[1])),
        -p.drag_coeffs[2] * vRelBody[2] * (1 + 0.12 * Math.abs(vRelBody[2])),
      ];
      const dragWorld = rotBodyToWorld(Rm, dragBody);

      const dVel: [number, number, number] = [
        (thrustWorld[0] + dragWorld[0]) / totalMass,
        (thrustWorld[1] + dragWorld[1]) / totalMass - GRAVITY,
        (thrustWorld[2] + dragWorld[2]) / totalMass,
      ];

      // Motor Torques (Contract Section 2):
      // tau_x (+nose UP):   Lz * (T1 + T3 - T0 - T2)
      // tau_y (+yaw LEFT):  Q0 + Q3 - Q1 - Q2
      // tau_z (+roll LEFT): Lx * (T0 + T1 - T2 - T3)
      const pwDisturbX = rawPropwash * 0.08 * totalT * p.arm_lz_m * Math.sin(this.simTime * 53.0);
      const pwDisturbZ = rawPropwash * 0.08 * totalT * p.arm_lx_m * Math.cos(this.simTime * 61.0);

      const tauX =
        p.arm_lz_m * (thrusts[1] + thrusts[3] - thrusts[0] - thrusts[2]) -
        p.angular_drag_coeffs[0] * st.omega[0] +
        pwDisturbX;
      const tauY =
        torquesQ[0] +
        torquesQ[3] -
        torquesQ[1] -
        torquesQ[2] -
        p.angular_drag_coeffs[1] * st.omega[1];
      const tauZ =
        p.arm_lx_m * (thrusts[0] + thrusts[1] - thrusts[2] - thrusts[3]) -
        p.angular_drag_coeffs[2] * st.omega[2] +
        pwDisturbZ;

      // Euler rigid body equations: I * dOmega = tau - omega x (I * omega)
      const [Ix, Iy, Iz] = p.inertia_diag;
      const [wx, wy, wz] = st.omega;
      const dOmega: [number, number, number] = [
        (tauX - (Iz - Iy) * wy * wz) / Ix,
        (tauY - (Ix - Iz) * wz * wx) / Iy,
        (tauZ - (Iy - Ix) * wx * wy) / Iz,
      ];

      // Quaternion derivative: dq/dt = 0.5 * q ⊗ [wx, wy, wz, 0]
      const [qx, qy, qz, qw] = st.quat;
      const dQuat: [number, number, number, number] = [
        0.5 * (qw * wx + qy * wz - qz * wy),
        0.5 * (qw * wy + qz * wx - qx * wz),
        0.5 * (qw * wz + qx * wy - qy * wx),
        0.5 * (-qx * wx - qy * wy - qz * wz),
      ];

      // First-order motor spool dynamics
      const invTau = 1.0 / Math.max(0.005, p.motor_tau_s);
      const dMotorOmega: [number, number, number, number] = [
        (omegaTarget[0] - st.motorOmega[0]) * invTau,
        (omegaTarget[1] - st.motorOmega[1]) * invTau,
        (omegaTarget[2] - st.motorOmega[2]) * invTau,
        (omegaTarget[3] - st.motorOmega[3]) * invTau,
      ];

      return {
        dPos: [st.vel[0], st.vel[1], st.vel[2]],
        dVel,
        dQuat,
        dOmega,
        dMotorOmega,
      };
    };

    const addScaled = (base: RigidBodyState, k: RigidBodyDeriv, scale: number): RigidBodyState => ({
      pos: [
        base.pos[0] + k.dPos[0] * scale,
        base.pos[1] + k.dPos[1] * scale,
        base.pos[2] + k.dPos[2] * scale,
      ],
      vel: [
        base.vel[0] + k.dVel[0] * scale,
        base.vel[1] + k.dVel[1] * scale,
        base.vel[2] + k.dVel[2] * scale,
      ],
      quat: normalizeQuat([
        base.quat[0] + k.dQuat[0] * scale,
        base.quat[1] + k.dQuat[1] * scale,
        base.quat[2] + k.dQuat[2] * scale,
        base.quat[3] + k.dQuat[3] * scale,
      ]),
      omega: [
        base.omega[0] + k.dOmega[0] * scale,
        base.omega[1] + k.dOmega[1] * scale,
        base.omega[2] + k.dOmega[2] * scale,
      ],
      motorOmega: [
        Math.max(0, base.motorOmega[0] + k.dMotorOmega[0] * scale),
        Math.max(0, base.motorOmega[1] + k.dMotorOmega[1] * scale),
        Math.max(0, base.motorOmega[2] + k.dMotorOmega[2] * scale),
        Math.max(0, base.motorOmega[3] + k.dMotorOmega[3] * scale),
      ],
    });

    const k1 = evalDeriv(this.body);
    const k2 = evalDeriv(addScaled(this.body, k1, dt * 0.5));
    const k3 = evalDeriv(addScaled(this.body, k2, dt * 0.5));
    const k4 = evalDeriv(addScaled(this.body, k3, dt));

    const dt6 = dt / 6.0;
    for (let i = 0; i < 3; i++) {
      this.body.pos[i] += dt6 * (k1.dPos[i] + 2 * k2.dPos[i] + 2 * k3.dPos[i] + k4.dPos[i]);
      this.body.vel[i] += dt6 * (k1.dVel[i] + 2 * k2.dVel[i] + 2 * k3.dVel[i] + k4.dVel[i]);
      this.body.omega[i] += dt6 * (k1.dOmega[i] + 2 * k2.dOmega[i] + 2 * k3.dOmega[i] + k4.dOmega[i]);
    }
    this.body.quat = normalizeQuat([
      this.body.quat[0] + dt6 * (k1.dQuat[0] + 2 * k2.dQuat[0] + 2 * k3.dQuat[0] + k4.dQuat[0]),
      this.body.quat[1] + dt6 * (k1.dQuat[1] + 2 * k2.dQuat[1] + 2 * k3.dQuat[1] + k4.dQuat[1]),
      this.body.quat[2] + dt6 * (k1.dQuat[2] + 2 * k2.dQuat[2] + 2 * k3.dQuat[2] + k4.dQuat[2]),
      this.body.quat[3] + dt6 * (k1.dQuat[3] + 2 * k2.dQuat[3] + 2 * k3.dQuat[3] + k4.dQuat[3]),
    ]);
    for (let i = 0; i < 4; i++) {
      this.body.motorOmega[i] = Math.max(
        0,
        this.body.motorOmega[i] +
          dt6 * (k1.dMotorOmega[i] + 2 * k2.dMotorOmega[i] + 2 * k3.dMotorOmega[i] + k4.dMotorOmega[i]),
      );
    }

    // Update thrust & drag telemetry from integrated state
    const Rnew = quatToRotMatrix(this.body.quat);
    let totalT = 0;
    let mechPowerW = 0;
    const propwashLoss = 1.0 - 0.14 * rawPropwash;
    for (let i = 0; i < 4; i++) {
      const w = this.body.motorOmega[i];
      const ti = p.motor_kt_thrust * w * w * geFactor * propwashLoss;
      const qi = p.motor_kq_torque * w * w;
      this.lastMotorThrust[i] = ti;
      totalT += ti;
      mechPowerW += qi * w;
    }
    this.lastTotalThrust = totalT;

    const vRelWorld: [number, number, number] = [
      this.body.vel[0] - wind[0],
      this.body.vel[1] - wind[1],
      this.body.vel[2] - wind[2],
    ];
    const vRelBody = rotWorldToBody(Rnew, vRelWorld);
    this.lastDragWorld = rotBodyToWorld(Rnew, [
      -p.drag_coeffs[0] * vRelBody[0] * (1 + 0.12 * Math.abs(vRelBody[0])),
      -p.drag_coeffs[1] * vRelBody[1] * (1 + 0.12 * Math.abs(vRelBody[1])),
      -p.drag_coeffs[2] * vRelBody[2] * (1 + 0.12 * Math.abs(vRelBody[2])),
    ]);
    this.lastAccel = [...k1.dVel] as [number, number, number];

    // 6. Battery Electrical Model (OCV - I*R_int sag + mAh integration)
    const elecPowerW = mechPowerW / Math.max(0.25, p.motor_efficiency) + (this.armed ? 2.5 : 0.8);
    const vOcv = p.battery_cells * cellOcvVoltage(this.batterySoc, p.battery_chemistry);
    // Solve V * I = P where V = V_ocv - I * R_int  => R_int * I^2 - V_ocv * I + P = 0
    const disc = Math.max(0, vOcv * vOcv - 4 * p.battery_internal_r_ohm * elecPowerW);
    const current = (vOcv - Math.sqrt(disc)) / Math.max(0.004, 2 * p.battery_internal_r_ohm);
    this.updateBatteryTelemetry(clamp(current, 0.1, 180), dt);

    // 7. World & Obstacle Collisions
    this.resolveCollisions();
    if (this.crashed) this.armed = false;
  }

  private sampleWind(pos: readonly [number, number, number]): [number, number, number] {
    if (this.env.indoor) return [0, 0, 0];
    let scale = 1.0;
    if (this.env.id === 'alpine_ridge') {
      // Ridge wind shear strengthens with altitude
      scale = 1.0 + clamp((pos[1] - 4.0) / 25.0, 0, 0.85);
    }
    const gust = 1.0 + 0.12 * Math.sin(this.simTime * 0.8 + pos[0] * 0.05);
    return [
      this.windMs[0] * scale * gust,
      this.windMs[1] * scale,
      this.windMs[2] * scale * gust,
    ];
  }

  private updateBatteryTelemetry(currentA: number, dt: number): void {
    const p = this.physics;
    this.currentA = currentA;
    if (dt > 0) {
      const dMah = (currentA * 1000 * dt) / 3600;
      this.mahUsed += dMah;
      this.batterySoc = clamp(this.batterySoc - dMah / p.battery_capacity_mah, 0.01, 1.0);
    }
    const vOcv = p.battery_cells * cellOcvVoltage(this.batterySoc, p.battery_chemistry);
    const minPackV = p.battery_cells * (p.battery_chemistry === 'liion' ? 2.6 : 2.95);
    this.batteryVoltage = Math.max(minPackV, vOcv - currentA * p.battery_internal_r_ohm);
    this.batteryCellVoltage = this.batteryVoltage / p.battery_cells;
    this.powerW = this.batteryVoltage * currentA;
  }

  private resolveCollisions(): void {
    const p = this.physics;
    const droneRadius = Math.max(0.05, Math.min(0.24, p.arm_lx_m + p.prop_radius_m * 0.65));
    const groundClearance = 0.04;
    const crashThreshold = p.ducted ? 10.0 : 6.5;
    const upsideDown = quatToRotMatrix(this.body.quat)[4] < 0.1;
    this.onGround = false;

    // Terrain / Ground plane
    const gY = groundHeightAt(this.env.id, this.body.pos[0], this.body.pos[2]) + groundClearance;
    if (this.body.pos[1] < gY) {
      const impactSpeed = Math.max(0, -this.body.vel[1]);
      this.body.pos[1] = gY;
      this.onGround = true;
      if (impactSpeed > 0.35) {
        this.collided = true;
        this.impactIntensity = Math.max(this.impactIntensity, clamp(impactSpeed / 12.0, 0, 1));
        if (impactSpeed > crashThreshold || (upsideDown && impactSpeed > 2.2)) {
          this.crashed = true;
        }
      }
      this.body.vel[1] = Math.max(0, -this.body.vel[1] * 0.15);
      // Ground friction damps horizontal sliding & spinning
      this.body.vel[0] *= 0.86;
      this.body.vel[2] *= 0.86;
      this.body.omega[0] *= 0.8;
      this.body.omega[1] *= 0.8;
      this.body.omega[2] *= 0.8;
    }

    // Indoor ceiling
    if (this.env.ceiling_y !== null && this.env.ceiling_y !== undefined) {
      const maxY = this.env.ceiling_y - groundClearance;
      if (this.body.pos[1] > maxY) {
        const impactSpeed = Math.max(0, this.body.vel[1]);
        this.body.pos[1] = maxY;
        this.body.vel[1] = -Math.abs(this.body.vel[1]) * 0.25;
        if (impactSpeed > 0.5) {
          this.collided = true;
          this.impactIntensity = Math.max(this.impactIntensity, clamp(impactSpeed / 12.0, 0, 1));
        }
      }
    }

    // AABB obstacles (sphere-vs-AABB)
    for (const col of this.env.colliders) {
      const cx = col.center[0];
      const cy = col.center[1];
      const cz = col.center[2];
      const hx = col.half_extents[0];
      const hy = col.half_extents[1];
      const hz = col.half_extents[2];

      const closestX = clamp(this.body.pos[0], cx - hx, cx + hx);
      const closestY = clamp(this.body.pos[1], cy - hy, cy + hy);
      const closestZ = clamp(this.body.pos[2], cz - hz, cz + hz);

      const dx = this.body.pos[0] - closestX;
      const dy = this.body.pos[1] - closestY;
      const dz = this.body.pos[2] - closestZ;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq < droneRadius * droneRadius) {
        let nx = 0;
        let ny = 1;
        let nz = 0;
        let penetration = droneRadius;

        if (distSq > 1e-10) {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          ny = dy / dist;
          nz = dz / dist;
          penetration = droneRadius - dist;
        } else {
          // Center inside AABB: push out along shallowest axis
          const ox = hx - Math.abs(this.body.pos[0] - cx);
          const oy = hy - Math.abs(this.body.pos[1] - cy);
          const oz = hz - Math.abs(this.body.pos[2] - cz);
          if (oy <= ox && oy <= oz) {
            ny = this.body.pos[1] >= cy ? 1 : -1;
            penetration = oy + droneRadius;
          } else if (ox <= oz) {
            nx = this.body.pos[0] >= cx ? 1 : -1;
            penetration = ox + droneRadius;
          } else {
            nz = this.body.pos[2] >= cz ? 1 : -1;
            penetration = oz + droneRadius;
          }
        }

        this.body.pos[0] += nx * penetration;
        this.body.pos[1] += ny * penetration;
        this.body.pos[2] += nz * penetration;

        const vn = this.body.vel[0] * nx + this.body.vel[1] * ny + this.body.vel[2] * nz;
        if (vn < 0) {
          const impactSpeed = -vn;
          const restitution = p.ducted ? 0.35 : 0.22;
          this.body.vel[0] -= (1 + restitution) * vn * nx;
          this.body.vel[1] -= (1 + restitution) * vn * ny;
          this.body.vel[2] -= (1 + restitution) * vn * nz;

          // Surface landing friction if hitting top of platform/launchpad
          if (ny > 0.7) {
            this.onGround = true;
            this.body.vel[0] *= 0.88;
            this.body.vel[2] *= 0.88;
          }

          if (impactSpeed > 0.45) {
            this.collided = true;
            this.impactIntensity = Math.max(this.impactIntensity, clamp(impactSpeed / 12.0, 0, 1));
            if (impactSpeed > crashThreshold || (upsideDown && impactSpeed > 2.2)) {
              this.crashed = true;
            }
          }
        }
      }
    }
  }

  public getState(): SimState {
    const R = quatToRotMatrix(this.body.quat);
    const eulerDeg = eulerPilotDegFromRot(R);
    const groundY = groundHeightAt(this.env.id, this.body.pos[0], this.body.pos[2]);
    const agl = Math.max(0, this.body.pos[1] - groundY);
    const speedMs = Math.hypot(this.body.vel[0], this.body.vel[1], this.body.vel[2]);

    // Specific acceleration felt by IMU (g-force): |(a - g)| / g
    const ax = this.lastAccel[0];
    const ay = this.lastAccel[1] + GRAVITY;
    const az = this.lastAccel[2];
    const gForce = Math.hypot(ax, ay, az) / GRAVITY;

    const rpmFactor = 60 / (2 * Math.PI);
    const motorRpm: [number, number, number, number] = [
      this.body.motorOmega[0] * rpmFactor,
      this.body.motorOmega[1] * rpmFactor,
      this.body.motorOmega[2] * rpmFactor,
      this.body.motorOmega[3] * rpmFactor,
    ];

    return {
      sim_time: this.simTime,
      position: [this.body.pos[0], this.body.pos[1], this.body.pos[2]],
      velocity: [this.body.vel[0], this.body.vel[1], this.body.vel[2]],
      acceleration: [this.lastAccel[0], this.lastAccel[1], this.lastAccel[2]],
      quaternion: [this.body.quat[0], this.body.quat[1], this.body.quat[2], this.body.quat[3]],
      angular_velocity: [this.body.omega[0], this.body.omega[1], this.body.omega[2]],
      euler_deg: eulerDeg,
      motor_rpm: motorRpm,
      motor_norm: [...this.lastMotorNorm] as [number, number, number, number],
      motor_thrust_n: [...this.lastMotorThrust] as [number, number, number, number],
      total_thrust_n: this.lastTotalThrust,
      drag_force_world: [this.lastDragWorld[0], this.lastDragWorld[1], this.lastDragWorld[2]],
      battery_voltage: this.batteryVoltage,
      battery_cell_voltage: this.batteryCellVoltage,
      battery_soc: this.batterySoc,
      current_a: this.currentA,
      mah_used: this.mahUsed,
      power_w: this.powerW,
      g_force: gForce,
      ground_effect_factor: this.lastGroundEffect,
      propwash_intensity: this.lastPropwash,
      armed: this.armed,
      flight_mode: this.flightMode,
      crashed: this.crashed,
      collided: this.collided,
      impact_intensity: this.impactIntensity,
      altitude_agl: agl,
      speed_ms: speedMs,
      setpoint_dps: [...this.lastSetpointDps] as [number, number, number],
      gyro_dps: [...this.lastGyroDps] as [number, number, number],
      pid_p: [...this.lastPidP] as [number, number, number],
      pid_i: [...this.lastPidI] as [number, number, number],
      pid_d: [...this.lastPidD] as [number, number, number],
    };
  }
}
