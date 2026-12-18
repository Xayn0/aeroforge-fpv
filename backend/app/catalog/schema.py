"""Schema of the drone data files in ``app/catalog/data/drones/*.json``.

A data file holds everything that is *authored* about a drone (design targets, tune, parts
list, wiring diagram, build steps). Everything that is *derived* (rigid-body and motor
constants, PCB geometry, firmware text) is computed by the loader, so a data file cannot
drift out of sync with the physics model.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.models import (
    AssemblyStep,
    BatteryChemistry,
    BOMItem,
    ControllerArch,
    DifficultyTier,
    DroneCategory,
    ExternalResource,
    LearningPattern,
    PIDConfig,
    RatesConfig,
    WiringEdge,
    WiringNode,
)

# Size of the wiring-diagram canvas the frontend renders (SystemWiringSvg).
CANVAS_W = 920.0
CANVAS_H = 520.0


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DesignInputs(_Strict):
    """Top-level design targets from which ``derive_physics`` builds ``PhysicsParams``.

    These are estimates for a representative build of each class, not bench measurements.
    """

    mass_kg: float = Field(gt=0)
    twr: float = Field(gt=1.0, description="Static thrust-to-weight ratio on a full pack")
    wheelbase_mm: float = Field(gt=0)
    prop_diam_in: float = Field(gt=0)
    prop_pitch_in: float = Field(gt=0)
    motor_kv: float = Field(gt=0)
    cells: int = Field(ge=1, le=8)
    capacity_mah: float = Field(gt=0)
    internal_r_ohm: float = Field(gt=0)
    load_factor: float = Field(gt=0, le=1.0, description="Loaded RPM / (KV * V), typically 0.6-0.8")
    idle_frac: float = Field(ge=0, lt=1.0)
    motor_tau_s: float = Field(gt=0)
    motor_mass_frac: float = Field(gt=0, lt=1.0)
    max_speed_ms: float = Field(gt=0)
    flight_time_min: float = Field(gt=0)
    chemistry: BatteryChemistry = "lipo"
    cq_ct: float = Field(default=0.09, gt=0, description="Prop torque/thrust coefficient ratio")
    arm_angle_deg: float = 45.0
    body_scale: float = 1.2
    # Passed straight through to PhysicsParams.
    controller_arch: ControllerArch = "betaflight"
    loop_hz: float = 480.0
    gyro_noise_dps: float = 1.2
    gyro_bias_dps: float = 0.0
    mosfet_deadband: float = 0.0
    ducted: bool = False
    ground_effect_strength: float = 1.0
    propwash_sensitivity: float = 0.35
    camera_tilt_deg: float = 20.0
    motor_efficiency: float = 0.72
    angular_drag_coeffs: list[float] = Field(default=[0.002, 0.001, 0.002], min_length=3, max_length=3)


class NanobuzzPcbSource(_Strict):
    generator: Literal["nanobuzz_shield"]


class BetaflightPcbSource(_Strict):
    generator: Literal["betaflight_fc"]
    board_name: str
    size_mm: float = Field(gt=0)
    hole_spacing_mm: float = Field(gt=0)
    hole_d_mm: float = Field(gt=0)
    mounting_label: str
    layers: int = Field(ge=1)
    copper_oz: float = Field(gt=0)
    summary: str
    notes: list[str]
    mcu: str
    gyro: str
    esc_amps: float | None
    esc_mcu: str
    # (label, net, tooltip)
    uart_pads: list[tuple[str, str, str]]
    # (ref, label, net, fx, fy, size, tooltip) with fx/fy as fractions of the board size
    extra_ics: list[tuple[str, str, str, float, float, float, str]]
    open_source_url: str


PcbSource = Annotated[NanobuzzPcbSource | BetaflightPcbSource, Field(discriminator="generator")]


class BetaflightCliParams(_Strict):
    mcu_line: str
    board_name: str
    manufacturer_id: str
    features: list[str]
    serial: list[str]
    aux: list[str]
    master: list[str]
    profile_extra: list[str]
    rate_extra: list[str]


class ArduinoFirmwareSource(_Strict):
    kind: Literal["arduino_ino"]
    title: str


class BetaflightFirmwareSource(_Strict):
    kind: Literal["betaflight_cli"]
    title: str
    cli: BetaflightCliParams


FirmwareSource = Annotated[ArduinoFirmwareSource | BetaflightFirmwareSource, Field(discriminator="kind")]


class DroneRecord(_Strict):
    """One ``data/drones/<id>.json`` file."""

    id: str = Field(pattern=r"^[a-z0-9_]+$")
    name: str
    tagline: str
    category: DroneCategory
    difficulty: DifficultyTier
    price_usd: float = Field(gt=0)
    auw_g: float = Field(gt=0)
    wheelbase_mm: float = Field(gt=0)
    prop_size_label: str
    description: str
    flight_feel_summary: str
    visual_accent: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    radar_scores: dict[str, float]
    default_pid: PIDConfig
    default_rates: RatesConfig
    bom: list[BOMItem]
    wiring_nodes: list[WiringNode]
    wiring_edges: list[WiringEdge]
    assembly_steps: list[AssemblyStep]
    patterns: list[LearningPattern]
    resources: list[ExternalResource]
    firmware_filename: str
    firmware_language: Literal["cpp", "cli"]
    design: DesignInputs
    pcb: PcbSource
    firmware: FirmwareSource

    @model_validator(mode="after")
    def _check_consistency(self) -> DroneRecord:
        if abs(self.auw_g - self.design.mass_kg * 1000.0) > 0.5:
            raise ValueError(f"{self.id}: auw_g ({self.auw_g}) != design.mass_kg * 1000")

        node_ids = [n.id for n in self.wiring_nodes]
        if len(node_ids) != len(set(node_ids)):
            raise ValueError(f"{self.id}: duplicate wiring node ids")
        for n in self.wiring_nodes:
            if n.x < 0 or n.y < 0 or n.x + n.width > CANVAS_W or n.y + n.height > CANVAS_H:
                raise ValueError(f"{self.id}: wiring node '{n.id}' is outside the {CANVAS_W}x{CANVAS_H} canvas")
        known = set(node_ids)
        for e in self.wiring_edges:
            if e.source not in known or e.target not in known:
                raise ValueError(f"{self.id}: wiring edge '{e.id}' references an unknown node")

        expected_lang = "cpp" if self.firmware.kind == "arduino_ino" else "cli"
        if self.firmware_language != expected_lang:
            raise ValueError(f"{self.id}: firmware_language must be '{expected_lang}' for {self.firmware.kind}")
        return self


class CatalogIndex(_Strict):
    """``data/index.json``: display order of the fleet."""

    drone_order: list[str] = Field(min_length=1)
