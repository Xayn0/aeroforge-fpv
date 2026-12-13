export type FlightMode = 'acro' | 'angle' | 'horizon';
export type ControllerArch = 'betaflight' | 'arduino_ymfc';
export type BatteryChemistry = 'lipo' | 'liion';
export type BusType =
  | 'power_vbat'
  | 'power_5v'
  | 'power_3v3'
  | 'signal_pwm'
  | 'signal_dshot'
  | 'bus_i2c'
  | 'bus_uart'
  | 'video_analog'
  | 'video_digital';

export type DroneCategory =
  | 'diy_arduino'
  | 'tinywhoop'
  | 'cinewhoop'
  | 'toothpick'
  | 'freestyle'
  | 'longrange';

export type DifficultyTier = 'beginner' | 'intermediate' | 'advanced';
export type CameraMode = 'fpv' | 'chase' | 'los' | 'vectors';
export type OsdStyle = 'digital' | 'analog' | 'minimal';
export type ThrottleMode = 'smart_hover' | 'trigger_assist' | 'raw_mode2';
export type StickMode = 1 | 2 | 3 | 4;
export type InputDeviceKind = 'dualsense' | 'xbox' | 'gamepad' | 'keyboard';

export interface AxisPID {
  p: number;
  i: number;
  d: number;
  ff: number;
}

export interface PIDConfig {
  roll: AxisPID;
  pitch: AxisPID;
  yaw: AxisPID;
  angle_gain: number;
  angle_limit_deg: number;
  d_lpf_hz: number;
  tpa_rate: number;
  tpa_breakpoint: number;
}

export interface RatesConfig {
  center_dps: [number, number, number];
  max_dps: [number, number, number];
  expo: [number, number, number];
}

export interface PhysicsParams {
  mass_kg: number;
  inertia_diag: [number, number, number];
  arm_lx_m: number;
  arm_lz_m: number;
  prop_radius_m: number;
  prop_pitch_in: number;
  motor_kv: number;
  motor_kt_thrust: number;
  motor_kq_torque: number;
  motor_omega_idle: number;
  motor_omega_max: number;
  motor_tau_s: number;
  motor_efficiency: number;
  drag_coeffs: [number, number, number];
  angular_drag_coeffs: [number, number, number];
  battery_cells: number;
  battery_capacity_mah: number;
  battery_internal_r_ohm: number;
  battery_chemistry: BatteryChemistry;
  controller_arch: ControllerArch;
  loop_hz: number;
  gyro_noise_dps: number;
  gyro_bias_dps: number;
  mosfet_deadband: number;
  ducted: boolean;
  ground_effect_strength: number;
  propwash_sensitivity: number;
  camera_tilt_deg: number;
  hover_throttle_est: number;
  twr: number;
  est_flight_time_min: number;
  max_speed_ms: number;
}

export interface BOMItem {
  id: string;
  category: 'frame' | 'fc' | 'esc_mosfet' | 'motor' | 'prop' | 'battery' | 'rx' | 'vtx_cam' | 'misc';
  name: string;
  spec: string;
  qty: number;
  unit_price_usd: number;
  unit_weight_g: number;
  purpose: string;
  url: string;
}

export interface WiringNode {
  id: string;
  label: string;
  subtitle: string;
  category: 'mcu' | 'imu' | 'power' | 'esc' | 'motor' | 'rx' | 'vtx' | 'misc';
  x: number;
  y: number;
  width: number;
  height: number;
  voltage: string;
  pins: string[];
  plain_explanation: string;
  engineer_detail: string;
}

export interface WiringEdge {
  id: string;
  source: string;
  target: string;
  source_pin: string;
  target_pin: string;
  bus_type: BusType;
  label: string;
  max_current_a?: number | null;
  notes: string;
}

export interface PcbPad {
  id: string;
  ref: string;
  label: string;
  x_mm: number;
  y_mm: number;
  w_mm: number;
  h_mm: number;
  layer: 'top' | 'bottom' | 'through';
  component_type: 'ic' | 'mosfet' | 'diode' | 'resistor' | 'cap' | 'header' | 'pad' | 'hole';
  net: string;
  bom_ref?: string | null;
  tooltip: string;
}

export interface PcbTrace {
  id: string;
  net: string;
  layer: 'top' | 'bottom';
  width_mm: number;
  points_mm: [number, number][];
  bus_type: BusType;
}

export interface PcbSpec {
  board_name: string;
  board_dims_mm: [number, number];
  mounting_pattern_mm: string;
  layers: number;
  copper_oz: number;
  summary: string;
  schematic_notes: string[];
  pads: PcbPad[];
  traces: PcbTrace[];
  open_source_url: string;
}

export interface AssemblyStep {
  step: number;
  title: string;
  summary: string;
  details: string[];
  safety_warning?: string | null;
  tools_needed: string[];
  verify_check: string;
}

export interface LearningPattern {
  title: string;
  takeaway: string;
  why_it_matters: string;
}

export interface ExternalResource {
  title: string;
  kind: 'docs' | 'pcb' | 'firmware' | 'parts' | 'guide';
  url: string;
  description: string;
}

export interface DroneSpec {
  id: string;
  name: string;
  tagline: string;
  category: DroneCategory;
  difficulty: DifficultyTier;
  price_usd: number;
  auw_g: number;
  wheelbase_mm: number;
  prop_size_label: string;
  description: string;
  flight_feel_summary: string;
  visual_accent: string;
  radar_scores: Record<string, number>;
  physics: PhysicsParams;
  default_pid: PIDConfig;
  default_rates: RatesConfig;
  bom: BOMItem[];
  wiring_nodes: WiringNode[];
  wiring_edges: WiringEdge[];
  pcb: PcbSpec;
  assembly_steps: AssemblyStep[];
  patterns: LearningPattern[];
  resources: ExternalResource[];
  firmware_filename: string;
  firmware_language: 'cpp' | 'cli';
}

export interface FirmwarePayload {
  drone_id: string;
  filename: string;
  language: 'cpp' | 'cli';
  title: string;
  content: string;
}

export interface AABBCollider {
  name: string;
  center: [number, number, number];
  half_extents: [number, number, number];
}

export interface GateSpec {
  index: number;
  position: [number, number, number];
  yaw_rad: number;
  radius_m: number;
}

export interface EnvironmentMeta {
  id: string;
  name: string;
  subtitle: string;
  indoor: boolean;
  recommended_drones: string[];
  spawn_position: [number, number, number];
  spawn_yaw_rad: number;
  default_wind_ms: [number, number, number];
  ceiling_y?: number | null;
  colliders: AABBCollider[];
  gates: GateSpec[];
  medal_times_s: Record<string, number>;
}

export interface ControlInput {
  throttle: number;
  roll: number;
  pitch: number;
  yaw: number;
  arm: boolean;
  flight_mode: FlightMode;
}

export interface SimState {
  sim_time: number;
  position: [number, number, number];
  velocity: [number, number, number];
  acceleration: [number, number, number];
  quaternion: [number, number, number, number];
  angular_velocity: [number, number, number];
  euler_deg: [number, number, number];
  motor_rpm: [number, number, number, number];
  motor_norm: [number, number, number, number];
  motor_thrust_n: [number, number, number, number];
  total_thrust_n: number;
  drag_force_world: [number, number, number];
  battery_voltage: number;
  battery_cell_voltage: number;
  battery_soc: number;
  current_a: number;
  mah_used: number;
  power_w: number;
  g_force: number;
  ground_effect_factor: number;
  propwash_intensity: number;
  armed: boolean;
  flight_mode: FlightMode;
  crashed: boolean;
  collided: boolean;
  impact_intensity: number;
  altitude_agl: number;
  speed_ms: number;
  setpoint_dps: [number, number, number];
  gyro_dps: [number, number, number];
  pid_p: [number, number, number];
  pid_i: [number, number, number];
  pid_d: [number, number, number];
}

export interface StepResponseResult {
  drone_id: string;
  axis: string;
  time_s: number[];
  setpoint_dps: number[];
  response_dps: number[];
  p_term: number[];
  i_term: number[];
  d_term: number[];
  rise_time_ms: number;
  overshoot_pct: number;
  settling_time_ms: number;
  steady_state_error_pct: number;
}

export interface BodePlotResult {
  drone_id: string;
  axis: string;
  freq_hz: number[];
  mag_db: number[];
  phase_deg: number[];
  gain_margin_db: number | null;
  phase_margin_deg: number | null;
  crossover_hz: number | null;
  bandwidth_hz: number | null;
}

export interface EnvelopeResult {
  drone_id: string;
  total_mass_kg: number;
  twr: number;
  hover_throttle: number;
  hover_current_a: number;
  hover_power_w: number;
  est_flight_time_min: number;
  disc_loading_g_cm2: number;
  throttle_sweep: number[];
  thrust_n_sweep: number[];
  current_a_sweep: number[];
  rpm_sweep: number[];
  soc_pct_sweep: number[];
  voltage_sag_sweep: number[];
  payload_g_sweep: number[];
  flight_time_min_sweep: number[];
}

export interface WhatIfResult {
  drone_id: string;
  baseline: EnvelopeResult;
  modified: EnvelopeResult;
  modified_physics: PhysicsParams;
  delta_twr: number;
  delta_flight_time_min: number;
  delta_hover_throttle: number;
  warnings: string[];
}

export interface BlackboxSample {
  t_s: number;
  setpoint_dps: [number, number, number];
  gyro_dps: [number, number, number];
  pid_p: [number, number, number];
  pid_i: [number, number, number];
  pid_d: [number, number, number];
  motor_norm: [number, number, number, number];
  voltage: number;
  current_a: number;
  throttle: number;
  g_force: number;
}

export interface BlackboxFFTResult {
  freq_hz: number[];
  gyro_roll_db: number[];
  gyro_pitch_db: number[];
  gyro_yaw_db: number[];
  peak_noise_hz: number;
  tracking_rmse_dps: [number, number, number];
  max_g_force: number;
  peak_current_a: number;
  min_voltage: number;
  sample_count: number;
  duration_s: number;
}

export interface BlackboxSessionSummary {
  id: string;
  drone_id: string;
  env_id: string;
  label: string;
  sample_rate_hz: number;
  sample_count: number;
  duration_s: number;
  peak_noise_hz: number;
  max_g_force: number;
  created_at: string;
}

export interface BlackboxSessionDetail extends BlackboxSessionSummary {
  samples: BlackboxSample[];
  fft: BlackboxFFTResult;
}

export interface CustomPreset {
  id: string;
  drone_id: string;
  name: string;
  pid: PIDConfig;
  rates: RatesConfig;
  camera_tilt_deg: number;
  notes: string;
  created_at: string;
}

export interface LapRecord {
  id: string;
  env_id: string;
  drone_id: string;
  pilot_name: string;
  lap_time_s: number;
  medal: 'none' | 'bronze' | 'silver' | 'gold' | 'ace';
  input_device: InputDeviceKind;
  created_at: string;
}

export interface ChallengeCompletion {
  id: string;
  challenge_id: string;
  drone_id: string;
  score: number;
  elapsed_s: number;
  completed_at: string;
}

export interface ControllerProfile {
  id: string;
  name: string;
  device_type: InputDeviceKind;
  throttle_mode: ThrottleMode;
  stick_mode: StickMode;
  deadzone: number;
  rumble_enabled: boolean;
  rumble_strength: number;
  invert_pitch: boolean;
  invert_roll: boolean;
  invert_yaw: boolean;
  rates: RatesConfig;
  updated_at: string;
}
