from __future__ import annotations

import math
from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


def _ensure_finite_floats(values: Optional[list[float]]) -> Optional[list[float]]:
    if values is not None:
        for v in values:
            if not math.isfinite(float(v)):
                raise ValueError("Float values must be finite (NaN/Inf not allowed)")
    return values

FlightMode = Literal["acro", "angle", "horizon"]
ControllerArch = Literal["betaflight", "arduino_ymfc"]
BatteryChemistry = Literal["lipo", "liion"]
BusType = Literal[
    "power_vbat",
    "power_5v",
    "power_3v3",
    "signal_pwm",
    "signal_dshot",
    "bus_i2c",
    "bus_uart",
    "video_analog",
    "video_digital",
]
DroneCategory = Literal[
    "diy_arduino",
    "tinywhoop",
    "cinewhoop",
    "toothpick",
    "freestyle",
    "longrange",
]
DifficultyTier = Literal["beginner", "intermediate", "advanced"]


class AxisPID(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    p: float = Field(ge=0.0, le=200.0)
    i: float = Field(ge=0.0, le=200.0)
    d: float = Field(ge=0.0, le=200.0)
    ff: float = Field(default=0.0, ge=0.0, le=250.0)


class PIDConfig(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    roll: AxisPID
    pitch: AxisPID
    yaw: AxisPID
    angle_gain: float = 5.0
    angle_limit_deg: float = 55.0
    d_lpf_hz: float = 110.0
    tpa_rate: float = 0.35
    tpa_breakpoint: float = 0.65


class RatesConfig(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    center_dps: list[float] = Field(default=[180.0, 180.0, 160.0], min_length=3, max_length=3)
    max_dps: list[float] = Field(default=[670.0, 670.0, 540.0], min_length=3, max_length=3)
    expo: list[float] = Field(default=[0.52, 0.52, 0.45], min_length=3, max_length=3)

    @field_validator("center_dps", "max_dps", "expo")
    @classmethod
    def _finite_rates(cls, v: list[float]) -> list[float]:
        return _ensure_finite_floats(v)  # type: ignore[return-value]


class PhysicsParams(BaseModel):
    mass_kg: float = Field(gt=0.0)
    inertia_diag: list[float] = Field(min_length=3, max_length=3)  # [Ixx, Iyy, Izz] kg*m^2
    arm_lx_m: float = Field(gt=0.0)
    arm_lz_m: float = Field(gt=0.0)
    prop_radius_m: float = Field(gt=0.0)
    prop_pitch_in: float = Field(gt=0.0)
    motor_kv: float = Field(gt=0.0)
    motor_kt_thrust: float = Field(gt=0.0)  # T = k_T * omega^2 (N / (rad/s)^2)
    motor_kq_torque: float = Field(gt=0.0)  # Q = k_Q * omega^2 (N*m / (rad/s)^2)
    motor_omega_idle: float = Field(ge=0.0)
    motor_omega_max: float = Field(gt=0.0)
    motor_tau_s: float = Field(gt=0.0)
    motor_efficiency: float = Field(default=0.72, gt=0.1, le=0.98)
    drag_coeffs: list[float] = Field(min_length=3, max_length=3)  # linear drag [cx, cy, cz]
    angular_drag_coeffs: list[float] = Field(default=[0.002, 0.001, 0.002], min_length=3, max_length=3)
    battery_cells: int = Field(ge=1, le=8)
    battery_capacity_mah: float = Field(gt=0.0)
    battery_internal_r_ohm: float = Field(gt=0.0)
    battery_chemistry: BatteryChemistry = "lipo"
    controller_arch: ControllerArch = "betaflight"
    loop_hz: float = 480.0
    gyro_noise_dps: float = 1.2
    gyro_bias_dps: float = 0.0
    mosfet_deadband: float = 0.0
    ducted: bool = False
    ground_effect_strength: float = 1.0
    propwash_sensitivity: float = 0.35
    camera_tilt_deg: float = 20.0
    hover_throttle_est: float = 0.35
    twr: float = 4.0
    est_flight_time_min: float = 5.0
    max_speed_ms: float = 30.0


class BOMItem(BaseModel):
    id: str
    category: Literal["frame", "fc", "esc_mosfet", "motor", "prop", "battery", "rx", "vtx_cam", "misc"]
    name: str
    spec: str
    qty: int = 1
    unit_price_usd: float
    unit_weight_g: float
    purpose: str
    url: str


class WiringNode(BaseModel):
    id: str
    label: str
    subtitle: str
    category: Literal["mcu", "imu", "power", "esc", "motor", "rx", "vtx", "misc"]
    x: float
    y: float
    width: float = 150.0
    height: float = 68.0
    voltage: str
    pins: list[str]
    plain_explanation: str
    engineer_detail: str


class WiringEdge(BaseModel):
    id: str
    source: str
    target: str
    source_pin: str
    target_pin: str
    bus_type: BusType
    label: str
    max_current_a: Optional[float] = None
    notes: str


class PcbPad(BaseModel):
    id: str
    ref: str
    label: str
    x_mm: float
    y_mm: float
    w_mm: float
    h_mm: float
    layer: Literal["top", "bottom", "through"]
    component_type: Literal["ic", "mosfet", "diode", "resistor", "cap", "header", "pad", "hole"]
    net: str
    bom_ref: Optional[str] = None
    tooltip: str


class PcbTrace(BaseModel):
    id: str
    net: str
    layer: Literal["top", "bottom"]
    width_mm: float
    points_mm: list[list[float]]
    bus_type: BusType


class PcbSpec(BaseModel):
    board_name: str
    board_dims_mm: list[float] = Field(min_length=2, max_length=2)
    mounting_pattern_mm: str
    layers: int
    copper_oz: float
    summary: str
    schematic_notes: list[str]
    pads: list[PcbPad]
    traces: list[PcbTrace]
    open_source_url: str


class AssemblyStep(BaseModel):
    step: int
    title: str
    summary: str
    details: list[str]
    safety_warning: Optional[str] = None
    tools_needed: list[str] = Field(default_factory=list)
    verify_check: str


class LearningPattern(BaseModel):
    title: str
    takeaway: str
    why_it_matters: str


class ExternalResource(BaseModel):
    title: str
    kind: Literal["docs", "pcb", "firmware", "parts", "guide"]
    url: str
    description: str


class DroneSpec(BaseModel):
    id: str
    name: str
    tagline: str
    category: DroneCategory
    difficulty: DifficultyTier
    price_usd: float
    auw_g: float
    wheelbase_mm: float
    prop_size_label: str
    description: str
    flight_feel_summary: str
    visual_accent: str
    radar_scores: dict[str, float]  # speed, agility, stability, efficiency, cost_value, simplicity (0..100)
    physics: PhysicsParams
    default_pid: PIDConfig
    default_rates: RatesConfig
    bom: list[BOMItem]
    wiring_nodes: list[WiringNode]
    wiring_edges: list[WiringEdge]
    pcb: PcbSpec
    assembly_steps: list[AssemblyStep]
    patterns: list[LearningPattern]
    resources: list[ExternalResource]
    firmware_filename: str
    firmware_language: Literal["cpp", "cli"]


class FirmwarePayload(BaseModel):
    drone_id: str
    filename: str
    language: Literal["cpp", "cli"]
    title: str
    content: str


class AABBCollider(BaseModel):
    name: str
    center: list[float] = Field(min_length=3, max_length=3)
    half_extents: list[float] = Field(min_length=3, max_length=3)


class GateSpec(BaseModel):
    index: int
    position: list[float] = Field(min_length=3, max_length=3)
    yaw_rad: float
    radius_m: float


class EnvironmentMeta(BaseModel):
    id: str
    name: str
    subtitle: str
    indoor: bool
    recommended_drones: list[str]
    spawn_position: list[float] = Field(min_length=3, max_length=3)
    spawn_yaw_rad: float
    default_wind_ms: list[float] = Field(min_length=3, max_length=3)
    ceiling_y: Optional[float] = None
    colliders: list[AABBCollider]
    gates: list[GateSpec]
    medal_times_s: dict[str, float]  # bronze, silver, gold, ace


class ControlInput(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    throttle: float = Field(default=0.0, ge=0.0, le=1.0)
    roll: float = Field(default=0.0, ge=-1.0, le=1.0)
    pitch: float = Field(default=0.0, ge=-1.0, le=1.0)
    yaw: float = Field(default=0.0, ge=-1.0, le=1.0)
    arm: bool = False
    flight_mode: FlightMode = "acro"


class SimConfigMessage(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    drone_id: Optional[str] = None
    env_id: Optional[str] = None
    pid: Optional[PIDConfig] = None
    rates: Optional[RatesConfig] = None
    wind_ms: Optional[list[float]] = Field(default=None, min_length=3, max_length=3)
    flight_mode: Optional[FlightMode] = None
    battery_soc: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    payload_kg: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    camera_tilt_deg: Optional[float] = Field(default=None, ge=-45.0, le=85.0)

    @field_validator("wind_ms")
    @classmethod
    def _finite_wind(cls, v: Optional[list[float]]) -> Optional[list[float]]:
        return _ensure_finite_floats(v)


class SimResetMessage(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    position: Optional[list[float]] = Field(default=None, min_length=3, max_length=3)
    yaw_rad: Optional[float] = None
    fresh_battery: bool = True

    @field_validator("position")
    @classmethod
    def _finite_position(cls, v: Optional[list[float]]) -> Optional[list[float]]:
        return _ensure_finite_floats(v)


class SimPauseMessage(BaseModel):
    paused: bool


class SimState(BaseModel):
    sim_time: float
    position: list[float] = Field(min_length=3, max_length=3)
    velocity: list[float] = Field(min_length=3, max_length=3)
    acceleration: list[float] = Field(min_length=3, max_length=3)
    quaternion: list[float] = Field(min_length=4, max_length=4)  # [x, y, z, w]
    angular_velocity: list[float] = Field(min_length=3, max_length=3)  # body [wx, wy, wz] rad/s
    euler_deg: list[float] = Field(min_length=3, max_length=3)  # [roll, pitch, yaw] deg
    motor_rpm: list[float] = Field(min_length=4, max_length=4)
    motor_norm: list[float] = Field(min_length=4, max_length=4)
    motor_thrust_n: list[float] = Field(min_length=4, max_length=4)
    total_thrust_n: float
    drag_force_world: list[float] = Field(min_length=3, max_length=3)
    battery_voltage: float
    battery_cell_voltage: float
    battery_soc: float
    current_a: float
    mah_used: float
    power_w: float
    g_force: float
    ground_effect_factor: float
    propwash_intensity: float
    armed: bool
    flight_mode: FlightMode
    crashed: bool
    collided: bool
    impact_intensity: float
    altitude_agl: float
    speed_ms: float
    setpoint_dps: list[float] = Field(min_length=3, max_length=3)
    gyro_dps: list[float] = Field(min_length=3, max_length=3)
    pid_p: list[float] = Field(min_length=3, max_length=3)
    pid_i: list[float] = Field(min_length=3, max_length=3)
    pid_d: list[float] = Field(min_length=3, max_length=3)


class StepResponseRequest(BaseModel):
    drone_id: str
    axis: Literal["roll", "pitch", "yaw"] = "roll"
    pid: Optional[PIDConfig] = None
    step_dps: float = 200.0
    duration_s: float = 1.2


class StepResponseResult(BaseModel):
    drone_id: str
    axis: str
    time_s: list[float]
    setpoint_dps: list[float]
    response_dps: list[float]
    p_term: list[float]
    i_term: list[float]
    d_term: list[float]
    rise_time_ms: float
    overshoot_pct: float
    settling_time_ms: float
    steady_state_error_pct: float


class BodeRequest(BaseModel):
    drone_id: str
    axis: Literal["roll", "pitch", "yaw"] = "roll"
    pid: Optional[PIDConfig] = None


class BodePlotResult(BaseModel):
    drone_id: str
    axis: str
    freq_hz: list[float]
    mag_db: list[float]
    phase_deg: list[float]
    gain_margin_db: Optional[float] = None
    phase_margin_deg: Optional[float] = None
    crossover_hz: Optional[float] = None
    bandwidth_hz: Optional[float] = None


class EnvelopeRequest(BaseModel):
    drone_id: str
    payload_g: float = Field(default=0.0, ge=0.0, le=2000.0)


class EnvelopeResult(BaseModel):
    drone_id: str
    total_mass_kg: float
    twr: float
    hover_throttle: float
    hover_current_a: float
    hover_power_w: float
    est_flight_time_min: float
    disc_loading_g_cm2: float
    throttle_sweep: list[float]
    thrust_n_sweep: list[float]
    current_a_sweep: list[float]
    rpm_sweep: list[float]
    soc_pct_sweep: list[float]
    voltage_sag_sweep: list[float]
    payload_g_sweep: list[float]
    flight_time_min_sweep: list[float]


class WhatIfRequest(BaseModel):
    drone_id: str
    battery_cells: Optional[int] = Field(default=None, ge=1, le=8)
    battery_capacity_mah: Optional[float] = Field(default=None, gt=50.0, le=20000.0)
    battery_chemistry: Optional[BatteryChemistry] = None
    prop_diameter_in: Optional[float] = Field(default=None, gt=1.0, le=12.0)
    payload_g: float = Field(default=0.0, ge=0.0, le=2000.0)
    pid: Optional[PIDConfig] = None


class WhatIfResult(BaseModel):
    drone_id: str
    baseline: EnvelopeResult
    modified: EnvelopeResult
    modified_physics: PhysicsParams
    delta_twr: float
    delta_flight_time_min: float
    delta_hover_throttle: float
    warnings: list[str]


class BlackboxSample(BaseModel):
    t_s: float
    setpoint_dps: list[float] = Field(min_length=3, max_length=3)
    gyro_dps: list[float] = Field(min_length=3, max_length=3)
    pid_p: list[float] = Field(min_length=3, max_length=3)
    pid_i: list[float] = Field(min_length=3, max_length=3)
    pid_d: list[float] = Field(min_length=3, max_length=3)
    motor_norm: list[float] = Field(min_length=4, max_length=4)
    voltage: float
    current_a: float
    throttle: float
    g_force: float


MAX_BLACKBOX_SAMPLES = 36000


class BlackboxAnalyzeRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    samples: list[BlackboxSample] = Field(min_length=1, max_length=MAX_BLACKBOX_SAMPLES)
    sample_rate_hz: float = Field(default=60.0, ge=10.0, le=2000.0)


class BlackboxFFTResult(BaseModel):
    freq_hz: list[float]
    gyro_roll_db: list[float]
    gyro_pitch_db: list[float]
    gyro_yaw_db: list[float]
    peak_noise_hz: float
    tracking_rmse_dps: list[float]
    max_g_force: float
    peak_current_a: float
    min_voltage: float
    sample_count: int
    duration_s: float


class BlackboxSessionCreate(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    drone_id: str
    env_id: str
    label: str
    sample_rate_hz: float = Field(default=60.0, ge=10.0, le=2000.0)
    samples: list[BlackboxSample] = Field(min_length=1, max_length=MAX_BLACKBOX_SAMPLES)


class BlackboxSessionSummary(BaseModel):
    id: str
    drone_id: str
    env_id: str
    label: str
    sample_rate_hz: float
    sample_count: int
    duration_s: float
    peak_noise_hz: float
    max_g_force: float
    created_at: str


class BlackboxSessionDetail(BlackboxSessionSummary):
    samples: list[BlackboxSample]
    fft: BlackboxFFTResult


class CustomPresetCreate(BaseModel):
    drone_id: str
    name: str
    pid: PIDConfig
    rates: RatesConfig
    camera_tilt_deg: float = 20.0
    notes: str = ""


class CustomPreset(CustomPresetCreate):
    id: str
    created_at: str


class LapRecordCreate(BaseModel):
    env_id: str
    drone_id: str
    pilot_name: str = "Pilot"
    lap_time_s: float = Field(gt=0.0)
    medal: Literal["none", "bronze", "silver", "gold", "ace"] = "none"
    input_device: Literal["dualsense", "xbox", "gamepad", "keyboard"] = "gamepad"


class LapRecord(LapRecordCreate):
    id: str
    created_at: str


class ChallengeCompletionCreate(BaseModel):
    challenge_id: str
    drone_id: str
    score: float = 100.0
    elapsed_s: float = 0.0


class ChallengeCompletion(ChallengeCompletionCreate):
    id: str
    completed_at: str


class ControllerProfileCreate(BaseModel):
    name: str
    device_type: Literal["dualsense", "xbox", "gamepad", "keyboard"] = "dualsense"
    throttle_mode: Literal["smart_hover", "trigger_assist", "raw_mode2"] = "smart_hover"
    stick_mode: Literal[1, 2, 3, 4] = 2
    deadzone: float = Field(default=0.05, ge=0.0, le=0.25)
    rumble_enabled: bool = True
    rumble_strength: float = Field(default=0.7, ge=0.0, le=1.0)
    invert_pitch: bool = False
    invert_roll: bool = False
    invert_yaw: bool = False
    rates: RatesConfig


class ControllerProfile(ControllerProfileCreate):
    id: str
    updated_at: str
