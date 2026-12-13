"""Authoritative AeroForge FPV drone catalog.

Every drone is physically self-consistent:
  * ``4 * motor_kt_thrust * motor_omega_max**2 / (mass_kg * g) == twr``
  * ``sum(bom.qty * bom.unit_weight_g) ~= auw_g == mass_kg * 1000``
  * ``hover_throttle_est`` follows the same idle-offset linear-RPM motor model used by the sim.

Firmware payloads (Arduino ``.ino`` for the NanoBuzz, Betaflight 4.5 ``diff all`` for the
brushless quads) are generated from each drone's default PID / rates so the downloadable
config always matches what the simulator flies.
"""

from __future__ import annotations

import math

from app.models import (
    AssemblyStep,
    AxisPID,
    BOMItem,
    DroneSpec,
    ExternalResource,
    FirmwarePayload,
    LearningPattern,
    PcbPad,
    PcbSpec,
    PcbTrace,
    PhysicsParams,
    PIDConfig,
    RatesConfig,
    WiringEdge,
    WiringNode,
)

G = 9.80665
RPM_TO_RAD_S = 2.0 * math.pi / 60.0
CANVAS_W = 920.0
CANVAS_H = 520.0

# Wiring canvas grid (150x68 nodes on a 920x520 canvas, no overlaps).
COL = [20.0, 200.0, 390.0, 580.0, 760.0]
ROW = [30.0, 150.0, 270.0, 390.0]


# ---------------------------------------------------------------------------
# Physics derivation
# ---------------------------------------------------------------------------


def _physics(
    *,
    mass_kg: float,
    twr: float,
    wheelbase_mm: float,
    prop_diam_in: float,
    prop_pitch_in: float,
    motor_kv: float,
    cells: int,
    capacity_mah: float,
    internal_r_ohm: float,
    load_factor: float,
    idle_frac: float,
    motor_tau_s: float,
    motor_mass_frac: float,
    max_speed_ms: float,
    flight_time_min: float,
    chemistry: str = "lipo",
    cq_ct: float = 0.09,
    arm_angle_deg: float = 45.0,
    body_scale: float = 1.2,
    **extra,
) -> PhysicsParams:
    """Derive a self-consistent rigid-body + motor model from top-level design numbers.

    ``motor_omega_max`` is the loaded prop speed on a fully charged pack (4.20 V/cell, the
    simulator's voltage-scaling reference): KV * 4.2 V * cells * load_factor. k_T is then solved
    so the full-pack static thrust-to-weight ratio is exactly ``twr``; k_Q = k_T * (Cq/Ct) * D.
    """
    v_cell = 4.2
    rpm_max = motor_kv * v_cell * cells * load_factor
    omega_max = rpm_max * RPM_TO_RAD_S
    kt = twr * mass_kg * G / (4.0 * omega_max**2)
    prop_d_m = prop_diam_in * 0.0254
    kq = kt * cq_ct * prop_d_m
    omega_idle = idle_frac * omega_max

    deadband = float(extra.get("mosfet_deadband", 0.0))
    omega_hover = omega_max / math.sqrt(twr)
    hover = (omega_hover - omega_idle) / (omega_max - omega_idle)
    hover = deadband + (1.0 - deadband) * hover

    half_diag = wheelbase_mm / 2000.0
    lx = half_diag * math.cos(math.radians(arm_angle_deg))
    lz = half_diag * math.sin(math.radians(arm_angle_deg))
    m_rot = motor_mass_frac * mass_kg
    m_body = mass_kg - m_rot
    b = body_scale * half_diag
    body_i = m_body * (b**2 + (0.35 * b) ** 2) / 12.0
    ixx = m_rot * lz**2 + body_i  # pitch (around +X_b)
    izz = m_rot * lx**2 + body_i  # roll  (around +Z_b)
    iyy = m_rot * (lx**2 + lz**2) + m_body * (2.0 * b**2) / 12.0  # yaw

    return PhysicsParams(
        mass_kg=mass_kg,
        inertia_diag=[round(ixx, 7), round(iyy, 7), round(izz, 7)],
        arm_lx_m=round(lx, 5),
        arm_lz_m=round(lz, 5),
        prop_radius_m=round(prop_d_m / 2.0, 5),
        prop_pitch_in=prop_pitch_in,
        motor_kv=motor_kv,
        motor_kt_thrust=kt,
        motor_kq_torque=kq,
        motor_omega_idle=round(omega_idle, 2),
        motor_omega_max=round(omega_max, 2),
        motor_tau_s=motor_tau_s,
        drag_coeffs=_drag_coeffs(mass_kg, twr, max_speed_ms),
        battery_cells=cells,
        battery_capacity_mah=capacity_mah,
        battery_internal_r_ohm=internal_r_ohm,
        battery_chemistry=chemistry,  # type: ignore[arg-type]
        hover_throttle_est=round(hover, 4),
        twr=twr,
        est_flight_time_min=flight_time_min,
        max_speed_ms=max_speed_ms,
        **extra,
    )


def _drag_coeffs(mass_kg: float, twr: float, max_speed_ms: float) -> list[float]:
    """Body-frame drag coefficients [cx, cy, cz] for the sim's aero model
    ``F = -c * v - 0.12 * c * v * |v|`` (linear induced inflow drag + quadratic parasitic drag).

    Tuned so that at ~75 deg of forward tilt the horizontal thrust component balances drag
    at ``max_speed_ms``. Vertical (cy) drag is larger: the full prop disc + frame plate face
    the flow when climbing/descending.
    """
    t_max = twr * mass_kg * G
    c_h = 0.95 * t_max / (max_speed_ms + 0.12 * max_speed_ms**2)
    return [round(c_h, 5), round(c_h * 1.9, 5), round(c_h * 0.85, 5)]


def _hover_check(p: PhysicsParams) -> float:
    return 4.0 * p.motor_kt_thrust * p.motor_omega_max**2 / (p.mass_kg * G)


def _axis(p: float, i: float, d: float, ff: float = 0.0) -> AxisPID:
    return AxisPID(p=p, i=i, d=d, ff=ff)


def _pid(
    roll: tuple,
    pitch: tuple,
    yaw: tuple,
    *,
    angle_gain: float = 5.0,
    angle_limit_deg: float = 55.0,
    d_lpf_hz: float = 110.0,
    tpa_rate: float = 0.35,
    tpa_breakpoint: float = 0.65,
) -> PIDConfig:
    return PIDConfig(
        roll=_axis(*roll),
        pitch=_axis(*pitch),
        yaw=_axis(*yaw),
        angle_gain=angle_gain,
        angle_limit_deg=angle_limit_deg,
        d_lpf_hz=d_lpf_hz,
        tpa_rate=tpa_rate,
        tpa_breakpoint=tpa_breakpoint,
    )


def _rates(center: list[float], max_dps: list[float], expo: list[float]) -> RatesConfig:
    return RatesConfig(center_dps=center, max_dps=max_dps, expo=expo)


# ---------------------------------------------------------------------------
# Small builders for verbose models
# ---------------------------------------------------------------------------


def _bom(id, category, name, spec, qty, price, weight, purpose, url) -> BOMItem:
    return BOMItem(
        id=id,
        category=category,
        name=name,
        spec=spec,
        qty=qty,
        unit_price_usd=price,
        unit_weight_g=weight,
        purpose=purpose,
        url=url,
    )


def _node(id, label, subtitle, category, x, y, voltage, pins, plain, detail, w=150.0, h=68.0) -> WiringNode:
    return WiringNode(
        id=id,
        label=label,
        subtitle=subtitle,
        category=category,
        x=x,
        y=y,
        width=w,
        height=h,
        voltage=voltage,
        pins=pins,
        plain_explanation=plain,
        engineer_detail=detail,
    )


def _edge(id, source, target, source_pin, target_pin, bus_type, label, notes, max_current_a=None) -> WiringEdge:
    return WiringEdge(
        id=id,
        source=source,
        target=target,
        source_pin=source_pin,
        target_pin=target_pin,
        bus_type=bus_type,
        label=label,
        max_current_a=max_current_a,
        notes=notes,
    )


def _step(step, title, summary, details, verify, tools, warning=None) -> AssemblyStep:
    return AssemblyStep(
        step=step,
        title=title,
        summary=summary,
        details=details,
        safety_warning=warning,
        tools_needed=tools,
        verify_check=verify,
    )


def _pat(title, takeaway, why) -> LearningPattern:
    return LearningPattern(title=title, takeaway=takeaway, why_it_matters=why)


def _res(title, kind, url, description) -> ExternalResource:
    return ExternalResource(title=title, kind=kind, url=url, description=description)


# Motor positions per the contract's Betaflight Quad-X (props-in) layout.
MOTOR_LAYOUT = [
    # (index, short, long, spin)
    (0, "RR", "Rear-Right", "CW"),
    (1, "FR", "Front-Right", "CCW"),
    (2, "RL", "Rear-Left", "CCW"),
    (3, "FL", "Front-Left", "CW"),
]


def _motor_nodes(model: str, voltage: str, plain: str, detail_fmt: str) -> list[WiringNode]:
    # Canvas order top->bottom: FL, FR, RL, RR (matches looking down at the quad).
    order = [3, 1, 2, 0]
    nodes = []
    for row, idx in enumerate(order):
        _, short, long, spin = MOTOR_LAYOUT[idx]
        nodes.append(
            _node(
                f"m{idx}",
                f"M{idx + 1} {short}",
                f"{model} · {spin}",
                "motor",
                COL[4],
                ROW[row],
                voltage,
                ["A", "B", "C"] if "brushed" not in model.lower() else ["+ (red)", "- (black)"],
                plain.format(pos=long.lower(), spin=spin),
                detail_fmt.format(idx=idx, pos=long, spin=spin),
            )
        )
    return nodes


# ---------------------------------------------------------------------------
# PCB builders
# ---------------------------------------------------------------------------


def _pad(id, ref, label, x, y, w, h, layer, ctype, net, tooltip, bom_ref=None) -> PcbPad:
    return PcbPad(
        id=id,
        ref=ref,
        label=label,
        x_mm=round(x, 3),
        y_mm=round(y, 3),
        w_mm=round(w, 3),
        h_mm=round(h, 3),
        layer=layer,
        component_type=ctype,
        net=net,
        bom_ref=bom_ref,
        tooltip=tooltip,
    )


def _trace(id, net, layer, width, points, bus) -> PcbTrace:
    return PcbTrace(
        id=id,
        net=net,
        layer=layer,
        width_mm=width,
        points_mm=[[round(x, 3), round(y, 3)] for x, y in points],
        bus_type=bus,
    )


def _route(ax: float, ay: float, bx: float, by: float, horizontal_first: bool = True) -> list[tuple[float, float]]:
    if horizontal_first:
        return [(ax, ay), (bx, ay), (bx, by)]
    return [(ax, ay), (ax, by), (bx, by)]


NANO_LEFT_PINS = ["D1/TX", "D0/RX", "RST", "GND", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12"]
NANO_RIGHT_PINS = ["VIN", "GND", "RST", "5V", "A7", "A6", "A5", "A4", "A3", "A2", "A1", "A0", "AREF", "3V3", "D13"]


def _nanobuzz_pcb() -> PcbSpec:
    """45x45 mm 2-layer MOSFET shield the Arduino Nano plugs into via 2x15 female headers."""
    W = H = 45.0
    pads: list[PcbPad] = []
    traces: list[PcbTrace] = []
    left_x, right_x, top_y, pitch = 14.88, 30.12, 4.72, 2.54

    pin_xy: dict[str, tuple[float, float]] = {}
    nano_nets = {
        "D2": "PPM_IN",
        "D3": "PWM_RL",
        "D9": "PWM_RR",
        "D10": "PWM_FR",
        "D11": "PWM_FL",
        "GND": "GND",
        "5V": "+5V",
        "A4": "I2C_SDA",
        "A5": "I2C_SCL",
        "A0": "VBAT_SENSE",
    }
    for i, name in enumerate(NANO_LEFT_PINS):
        y = top_y + i * pitch
        key = name if name not in pin_xy else f"{name}_L"
        pin_xy[key] = (left_x, y)
        pads.append(
            _pad(
                f"j1_{i + 1}",
                f"J1.{i + 1}",
                name,
                left_x,
                y,
                1.7,
                1.7,
                "through",
                "header",
                nano_nets.get(name, f"NANO_{name.replace('/', '_')}"),
                f"Nano header pin {i + 1} ({name})"
                + (" — motor PWM output" if name in ("D3", "D9", "D10", "D11") else ""),
                "nano",
            )
        )
    for i, name in enumerate(NANO_RIGHT_PINS):
        y = top_y + i * pitch
        key = name if name not in pin_xy else f"{name}_R"
        pin_xy[key] = (right_x, y)
        pads.append(
            _pad(
                f"j1_{30 - i}",
                f"J1.{30 - i}",
                name,
                right_x,
                y,
                1.7,
                1.7,
                "through",
                "header",
                nano_nets.get(name, f"NANO_{name}"),
                f"Nano header pin {30 - i} ({name})" + (" — I2C to MPU-6050" if name in ("A4", "A5") else ""),
                "nano",
            )
        )

    # Four corner MOSFET channels: (motor index, label, Arduino pin, corner sign x, corner sign y)
    channels = [
        (3, "FL", "D11", -1, -1, 4),
        (1, "FR", "D10", +1, -1, 2),
        (2, "RL", "D3", -1, +1, 3),
        (0, "RR", "D9", +1, +1, 1),
    ]
    for midx, short, pin, sx, sy, qn in channels:
        # Local layout is drawn for the top-left corner, then mirrored into each corner so
        # parts clear the 30.5 mm M3 frame holes at (7.25, 7.25).
        def X(x: float, sx: int = sx) -> float:
            return x if sx < 0 else W - x

        def Y(y: float, sy: int = sy) -> float:
            return y if sy < 0 else H - y

        net_drain = f"MOT{midx}_NEG"
        net_pwm = f"PWM_{short}"
        net_gate = f"GATE_{short}"
        mp, mn = (X(2.0), Y(2.0)), (X(2.0), Y(5.0))
        dpos, qpos = (X(3.0), Y(9.8)), (X(3.0), Y(13.2))
        rg, rpd = (X(8.0), Y(13.2)), (X(8.0), Y(11.0))
        pads += [
            _pad(
                f"m{midx}p",
                f"M{midx + 1}+",
                f"Motor {short} +",
                *mp,
                2.6,
                2.0,
                "top",
                "pad",
                "VBAT",
                f"Motor {short} red lead (+VBAT, always hot when battery connected)",
                "motor",
            ),
            _pad(
                f"m{midx}n",
                f"M{midx + 1}-",
                f"Motor {short} -",
                *mn,
                2.6,
                2.0,
                "top",
                "pad",
                net_drain,
                f"Motor {short} black lead to Q{qn} drain — MOSFET switches the low side",
                "motor",
            ),
            _pad(
                f"d{qn}",
                f"D{qn}",
                "1N5819",
                *dpos,
                3.7,
                1.6,
                "top",
                "diode",
                net_drain,
                f"D{qn} 1N5819 Schottky flyback across motor {short} (cathode to VBAT) clamps inductive kick when Q{qn} turns off (SS14/SS34 Schottky upgrade option for higher peak current margin)",
                "diode",
            ),
            _pad(
                f"q{qn}",
                f"Q{qn}",
                "SI2302",
                *qpos,
                3.0,
                2.8,
                "top",
                "mosfet",
                net_drain,
                f"Q{qn} SI2302 N-ch logic-level MOSFET (SOT-23, Vgs(th) 0.65-1.2 V, Rds(on) 85 mOhm @ 2.5 V) — low-side switch for M{midx + 1}",
                "mosfet",
            ),
            _pad(
                f"r{qn}",
                f"R{qn}",
                "100R",
                *rg,
                1.6,
                0.9,
                "top",
                "resistor",
                net_gate,
                f"R{qn} 100 Ohm gate resistor limits gate-charge inrush from {pin} and damps ringing",
                "resistor",
            ),
            _pad(
                f"r{qn + 4}",
                f"R{qn + 4}",
                "10k",
                *rpd,
                1.6,
                0.9,
                "top",
                "resistor",
                net_gate,
                f"R{qn + 4} 10 kOhm gate pull-down keeps Q{qn} OFF while the Nano boots / resets (no motor twitch)",
                "resistor",
            ),
        ]
        px, py = pin_xy[pin]
        traces += [
            _trace(
                f"t_pwm_{short}",
                net_pwm,
                "bottom",
                0.3,
                _route(px, py, rg[0], rg[1], horizontal_first=False),
                "signal_pwm",
            ),
            _trace(f"t_gate_{short}", net_gate, "top", 0.3, [rg, qpos], "signal_pwm"),
            _trace(f"t_pd_{short}", net_gate, "top", 0.25, [rg, rpd], "signal_pwm"),
            _trace(
                f"t_drain_{short}",
                net_drain,
                "top",
                1.0,
                [qpos, dpos, (X(0.9), dpos[1]), (X(0.9), mn[1]), mn],
                "power_vbat",
            ),
            _trace(
                f"t_vbat_{short}",
                "VBAT",
                "top",
                1.2,
                [mp, (X(4.6), mp[1]), (X(4.6), Y(17.0)), (X(4.6), 22.5)],
                "power_vbat",
            ),
        ]

    # Power entry, bulk cap, boost converter header, battery divider (left mid band).
    pads += [
        _pad(
            "bat_p",
            "J4.1",
            "BAT +",
            2.4,
            19.6,
            2.4,
            2.4,
            "through",
            "pad",
            "VBAT",
            "XT30 / BT2.0 battery + (1S, 3.0-4.35 V; recommended for 9 A peak — JST-PH 2.0 is ~2 A nominal)",
            "battery",
        ),
        _pad(
            "bat_n",
            "J4.2",
            "BAT -",
            2.4,
            25.4,
            2.4,
            2.4,
            "through",
            "pad",
            "GND",
            "Battery - / star ground point. All motor return current flows through here",
            "battery",
        ),
        _pad(
            "c1",
            "C1",
            "470uF",
            8.6,
            22.5,
            5.0,
            5.0,
            "top",
            "cap",
            "VBAT",
            "C1 470 uF 6.3 V low-ESR bulk electrolytic across VBAT/GND absorbs brushed-motor commutation spikes",
            "cap",
        ),
        _pad(
            "boost_in",
            "U2.IN",
            "BOOST IN",
            34.0,
            2.2,
            1.7,
            1.7,
            "through",
            "header",
            "VBAT",
            "MT3608 boost module input (VBAT)",
            "boost",
        ),
        _pad(
            "boost_out",
            "U2.OUT",
            "BOOST 5V",
            34.0,
            5.0,
            1.7,
            1.7,
            "through",
            "header",
            "+5V",
            "MT3608 boost output trimmed to 5.0 V -> Nano 5V pin (bypasses Nano's VIN regulator, which needs >6.5 V)",
            "boost",
        ),
    ]
    # MPU-6050 (GY-521) 5-pin header + PPM RX header + VBAT divider (right mid band).
    mpu_pins = [("VCC", "+5V"), ("GND", "GND"), ("SCL", "I2C_SCL"), ("SDA", "I2C_SDA"), ("INT", "MPU_INT")]
    for i, (name, net) in enumerate(mpu_pins):
        pads.append(
            _pad(
                f"j2_{i + 1}",
                f"J2.{i + 1}",
                f"MPU {name}",
                41.8,
                16.0 + i * 2.54,
                1.7,
                1.7,
                "through",
                "header",
                net,
                f"GY-521 MPU-6050 breakout pin {name}"
                + (" (4.7k pull-ups on breakout)" if name in ("SCL", "SDA") else ""),
                "imu",
            )
        )
    rx_pins = [("PPM", "PPM_IN"), ("5V", "+5V"), ("GND", "GND")]
    for i, (name, net) in enumerate(rx_pins):
        pads.append(
            _pad(
                f"j3_{i + 1}",
                f"J3.{i + 1}",
                f"RX {name}",
                36.6,
                16.0 + i * 2.54,
                1.7,
                1.7,
                "through",
                "header",
                net,
                f"PPM receiver header pin {name}" + (" -> D2 / INT0 interrupt" if name == "PPM" else ""),
                "rx",
            )
        )
    pads += [
        _pad(
            "r9",
            "R9",
            "10k",
            36.6,
            25.6,
            1.6,
            0.9,
            "top",
            "resistor",
            "VBAT_SENSE",
            "R9 10 kOhm top of VBAT divider (VBAT -> A0)",
            "resistor",
        ),
        _pad(
            "r10",
            "R10",
            "20k",
            36.6,
            28.4,
            1.6,
            0.9,
            "top",
            "resistor",
            "VBAT_SENSE",
            "R10 20 kOhm bottom of divider: A0 = VBAT * 2/3 (4.35 V max -> 2.9 V, safe for 5 V ADC)",
            "resistor",
        ),
        _pad(
            "h1",
            "H1",
            "M3",
            7.25,
            7.25,
            3.2,
            3.2,
            "through",
            "hole",
            "GND",
            "30.5 mm frame standoff hole (M3, nylon) — grounded",
            None,
        ),
        _pad(
            "h2",
            "H2",
            "M3",
            37.75,
            7.25,
            3.2,
            3.2,
            "through",
            "hole",
            "GND",
            "30.5 mm frame standoff hole (M3, nylon) — grounded",
            None,
        ),
        _pad(
            "h3",
            "H3",
            "M3",
            7.25,
            37.75,
            3.2,
            3.2,
            "through",
            "hole",
            "GND",
            "30.5 mm frame standoff hole (M3, nylon) — grounded",
            None,
        ),
        _pad(
            "h4",
            "H4",
            "M3",
            37.75,
            37.75,
            3.2,
            3.2,
            "through",
            "hole",
            "GND",
            "30.5 mm frame standoff hole (M3, nylon) — grounded",
            None,
        ),
    ]
    sda, scl = pin_xy["A4"], pin_xy["A5"]
    d2 = pin_xy["D2"]
    a0 = pin_xy["A0"]
    v5 = pin_xy["5V"]
    traces += [
        _trace("t_sda", "I2C_SDA", "top", 0.3, [sda, (34.2, sda[1]), (34.2, 23.62), (41.8, 23.62)], "bus_i2c"),
        _trace("t_scl", "I2C_SCL", "top", 0.3, [scl, (33.4, scl[1]), (33.4, 21.08), (41.8, 21.08)], "bus_i2c"),
        _trace(
            "t_ppm",
            "PPM_IN",
            "bottom",
            0.3,
            [d2, (11.0, d2[1]), (11.0, 30.5), (34.8, 30.5), (34.8, 16.0), (36.6, 16.0)],
            "signal_pwm",
        ),
        _trace(
            "t_5v_mpu", "+5V", "bottom", 0.6, [v5, (32.6, v5[1]), (32.6, 14.2), (41.8, 14.2), (41.8, 16.0)], "power_5v"
        ),
        _trace("t_5v_boost", "+5V", "bottom", 0.8, [(34.0, 5.0), (32.0, 5.0), (32.0, v5[1]), v5], "power_5v"),
        _trace("t_vsense", "VBAT_SENSE", "top", 0.25, [a0, (36.6, a0[1]), (36.6, 25.6)], "power_vbat"),
        _trace("t_vbat_in", "VBAT", "top", 1.5, [(2.4, 19.6), (2.4, 22.5), (8.6, 22.5)], "power_vbat"),
        _trace(
            "t_vbat_boost",
            "VBAT",
            "bottom",
            0.8,
            [(8.6, 22.5), (11.6, 22.5), (11.6, 0.9), (34.0, 0.9), (34.0, 2.2)],
            "power_vbat",
        ),
        _trace(
            "t_gnd_star", "GND", "bottom", 1.5, [(2.4, 25.4), (2.4, 31.0), (left_x, 31.0), pin_xy["GND"]], "power_vbat"
        ),
    ]
    return PcbSpec(
        board_name="NanoBuzz 4-Ch MOSFET Shield v1.2",
        board_dims_mm=[W, H],
        mounting_pattern_mm="30.5x30.5mm / Nano Headers",
        layers=2,
        copper_oz=2.0,
        summary=(
            "Two-layer 2 oz carrier the Arduino Nano plugs straight into. Four low-side SI2302 MOSFET "
            "channels (one per corner) switch the 8520 coreless motors at ~7.8 kHz from Timer1/Timer2 PWM "
            "pins D9/D10 and D3/D11, each with a 1N5819 flyback diode, 100 R gate resistor and 10 k pull-down. "
            "A 470 uF bulk cap and an MT3608 boost (1S -> 5 V) keep the ATmega328P out of brown-out."
        ),
        schematic_notes=[
            "Motor + leads tie directly to VBAT; the MOSFET drain pulls motor - to ground (low-side switch).",
            "1N5819 cathode to VBAT, anode to drain: freewheels motor current when the FET turns off (no 20 V+ drain spikes).",
            "10 k gate pull-downs hold all four FETs off while the bootloader runs — no motor jump on reset/USB plug-in.",
            "D3/D11 = Timer2 (OC2B/OC2A), D9/D10 = Timer1 (OC1A/OC1B): both set to 8-bit fast PWM, prescaler 8 -> 7.8 kHz.",
            "Timer0 is left alone so micros()/millis() stay accurate for the 4000 us (250 Hz) loop timer.",
            "nRF24L01 is NOT on SPI here: D11 (MOSI) is a motor PWM pin. Use a PPM-output receiver into D2/INT0.",
            "VBAT divider 10k/20k into A0 gives battery voltage for throttle compensation and low-voltage beeper.",
            "Wide (1.0-1.5 mm) top-layer copper for VBAT and drain nets: each 8520 pulls ~2.2 A at full throttle.",
        ],
        pads=pads,
        traces=traces,
        open_source_url="http://www.brokking.net/ymfc-al_main.html",
    )


def _bf_pcb(
    *,
    board_name: str,
    size_mm: float,
    hole_spacing_mm: float,
    hole_d_mm: float,
    mounting_label: str,
    layers: int,
    copper_oz: float,
    summary: str,
    notes: list[str],
    mcu: str,
    gyro: str,
    esc_amps: float | None,
    esc_mcu: str,
    uart_pads: list[tuple[str, str, str]],
    extra_ics: list[tuple[str, str, str, float, float, float, str]],
    open_source_url: str,
) -> PcbSpec:
    """Betaflight FC / AIO layout generator.

    Positions are expressed as fractions of the board size so every pad stays inside
    ``board_dims_mm`` regardless of 25.5 / 26 / 36 mm boards.
    """
    S = size_mm
    c = S / 2.0
    hh = hole_spacing_mm / 2.0
    u = S / 29.0  # scale pad sizes relative to a 29 mm whoop board
    pads: list[PcbPad] = []
    traces: list[PcbTrace] = []

    def f(fx: float, fy: float) -> tuple[float, float]:
        return fx * S, fy * S

    for i, (sx, sy) in enumerate([(-1, -1), (1, -1), (-1, 1), (1, 1)]):
        pads.append(
            _pad(
                f"h{i + 1}",
                f"H{i + 1}",
                "Mount",
                c + sx * hh,
                c + sy * hh,
                hole_d_mm,
                hole_d_mm,
                "through",
                "hole",
                "GND",
                f"{mounting_label} mounting hole (soft-mount grommet)",
                "frame",
            )
        )

    mx, my = f(0.5, 0.5)
    pads.append(
        _pad(
            "u1",
            "U1",
            mcu.split()[0],
            mx,
            my,
            6.6 * u,
            6.6 * u,
            "top",
            "ic",
            "MCU",
            f"U1 {mcu} — runs the Betaflight 4.5 PID loop, OSD/MSP, blackbox and DShot/bidir RPM telemetry",
            "fc",
        )
    )
    gx, gy = f(0.5, 0.26)
    pads.append(
        _pad(
            "u2",
            "U2",
            gyro.split()[0],
            gx,
            gy,
            2.6 * u,
            2.6 * u,
            "top",
            "ic",
            "SPI_GYRO",
            f"U2 {gyro} 6-axis IMU on dedicated SPI (8 kHz gyro sampling); mounted dead-centre to minimise rotational accel error",
            "fc",
        )
    )
    for ref, label, net, fx, fy, size, tip in extra_ics:
        x, y = f(fx, fy)
        pads.append(_pad(ref.lower(), ref, label, x, y, size * u, size * u, "top", "ic", net, tip, "fc"))
        traces.append(
            _trace(
                f"t_{ref.lower()}",
                net,
                "top",
                0.15,
                _route(x, y, mx, my, horizontal_first=False),
                "bus_i2c" if "SPI" in net or "I2C" in net else "power_5v",
            )
        )
    traces.append(_trace("t_gyro_spi", "SPI_GYRO", "top", 0.15, [(gx, gy), (mx, my)], "bus_i2c"))

    # Motor phase / signal pads along top and bottom edges.
    motor_slots = {3: (0.24, 0.055), 1: (0.66, 0.055), 2: (0.24, 0.945), 0: (0.66, 0.945)}
    for midx, _short, long, spin in MOTOR_LAYOUT:
        fx0, fy = motor_slots[midx]
        top_edge = fy < 0.5
        if esc_amps is not None:
            for k, ph in enumerate("ABC"):
                x, y = f(fx0 + k * 0.05, fy)
                pads.append(
                    _pad(
                        f"m{midx}{ph.lower()}",
                        f"M{midx + 1}{ph}",
                        f"M{midx + 1}-{ph}",
                        x,
                        y,
                        1.15 * u,
                        1.6 * u,
                        "top",
                        "pad",
                        f"MOT{midx}_{ph}",
                        f"Motor {midx + 1} ({long}, {spin}) phase {ph} — solder 3 motor wires here, swap any two to reverse",
                        "motor",
                    )
                )
            # Three dual-N MOSFET half-bridges + ESC MCU per motor.
            side = -1 if midx in (2, 3) else 1
            ex = 0.09 if side < 0 else 0.91
            base_y = 0.30 if top_edge else 0.62
            for k in range(3):
                x, y = f(ex, base_y + k * 0.06)
                pads.append(
                    _pad(
                        f"q{midx}{k}",
                        f"Q{midx * 3 + k + 1}",
                        "2N-FET",
                        x,
                        y,
                        1.6 * u,
                        1.3 * u,
                        "top",
                        "mosfet",
                        f"MOT{midx}_{'ABC'[k]}",
                        f"Dual N-channel half-bridge for motor {midx + 1} phase {'ABC'[k]} ({esc_amps:.0f} A cont. per motor)",
                        "fc",
                    )
                )
            ecx, ecy = f(0.25 if side < 0 else 0.75, 0.31 if top_edge else 0.69)
            pads.append(
                _pad(
                    f"esc{midx}",
                    f"U{10 + midx}",
                    esc_mcu,
                    ecx,
                    ecy,
                    2.0 * u,
                    2.0 * u,
                    "top",
                    "ic",
                    f"DSHOT_M{midx + 1}",
                    f"{esc_mcu} ESC MCU for motor {midx + 1}: decodes bidirectional DShot, drives FET gates, returns eRPM telemetry",
                    "fc",
                )
            )
            traces.append(
                _trace(f"t_dshot{midx}", f"DSHOT_M{midx + 1}", "top", 0.15, _route(mx, my, ecx, ecy), "signal_dshot")
            )
            qx, qy = f(ex, base_y + 0.06)
            traces.append(
                _trace(f"t_gate{midx}", f"MOT{midx}_GATE", "bottom", 0.2, [(ecx, ecy), (qx, qy)], "signal_pwm")
            )
            px, py = f(fx0 + 0.05, fy)
            traces.append(
                _trace(
                    f"t_phase{midx}",
                    f"MOT{midx}_B",
                    "top",
                    0.8 * u,
                    _route(qx, qy, px, py, horizontal_first=False),
                    "power_vbat",
                )
            )
        else:
            x, y = f(fx0 + 0.05, fy if top_edge else 0.84)
            pads.append(
                _pad(
                    f"m{midx}s",
                    f"M{midx + 1}",
                    f"M{midx + 1} sig",
                    x,
                    y,
                    1.2 * u,
                    1.6 * u,
                    "top",
                    "pad",
                    f"DSHOT_M{midx + 1}",
                    f"Motor {midx + 1} ({long}) DShot600 signal (routed to the 8-pin ESC harness)",
                    "fc",
                )
            )
            traces.append(
                _trace(f"t_dshot{midx}", f"DSHOT_M{midx + 1}", "top", 0.15, _route(mx, my, x, y), "signal_dshot")
            )

    # Power entry pads.
    vb = f(0.45, 0.945) if esc_amps is not None else f(0.42, 0.945)
    gd = f(0.55, 0.945) if esc_amps is not None else f(0.58, 0.945)
    pads.append(
        _pad(
            "vbat",
            "BAT+",
            "VBAT",
            vb[0],
            vb[1],
            1.9 * u,
            1.9 * u,
            "top",
            "pad",
            "VBAT",
            "Main battery + input (pigtail + low-ESR capacitor solder here)",
            "battery",
        )
    )
    pads.append(
        _pad(
            "gnd",
            "BAT-",
            "GND",
            gd[0],
            gd[1],
            1.9 * u,
            1.9 * u,
            "top",
            "pad",
            "GND",
            "Main battery - / ground plane",
            "battery",
        )
    )
    traces.append(
        _trace(
            "t_vbat_sense", "VBAT", "bottom", 0.25, _route(vb[0], vb[1], mx, my, horizontal_first=False), "power_vbat"
        )
    )

    # UART / peripheral pads in two columns between the FET rows and MCU (or along edges for FC-only).
    col_x = (0.33, 0.67) if esc_amps is not None else (0.10, 0.90)
    for i, (label, net, tip) in enumerate(uart_pads):
        col = i % 2
        row = i // 2
        fy = (0.78 + row * 0.055) if esc_amps is not None else (0.30 + row * 0.085)
        x, y = f(col_x[col] + (0.0 if esc_amps is None else (-0.0)), fy)
        pads.append(_pad(f"p_{net.lower()}", label, label, x, y, 1.3 * u, 1.3 * u, "top", "pad", net, tip, None))
        bus = (
            "power_5v"
            if net.startswith(("5V", "10V", "9V", "3V3"))
            else ("signal_pwm" if net in ("LED", "BZ-", "CAM_C") else "bus_uart")
        )
        if net.startswith("10V"):
            bus = "power_vbat"
        traces.append(_trace(f"t_{net.lower()}", net, "bottom" if i % 2 else "top", 0.2, _route(x, y, mx, my), bus))

    return PcbSpec(
        board_name=board_name,
        board_dims_mm=[S, S],
        mounting_pattern_mm=mounting_label,
        layers=layers,
        copper_oz=copper_oz,
        summary=summary,
        schematic_notes=notes,
        pads=pads,
        traces=traces,
        open_source_url=open_source_url,
    )


# ---------------------------------------------------------------------------
# Firmware templates
# ---------------------------------------------------------------------------

NANOBUZZ_INO_TEMPLATE = r"""/*
 * nanobuzz_fc.ino — NanoBuzz DIY brushed micro-quad flight controller
 * AeroForge FPV reference firmware (YMFC-style, single file, no libraries beyond Wire)
 *
 * Target : Arduino Nano (ATmega328P @ 16 MHz, 5 V from MT3608 boost)
 * IMU    : MPU-6050 on I2C (A4 = SDA, A5 = SCL, addr 0x68), +/-500 dps, +/-8 g, DLPF 44 Hz
 * RX     : any PPM-sum receiver on D2 (INT0), AETR + AUX1 (arm) + AUX2 (mode)
 * Motors : 4x 8520 coreless via SI2302 low-side MOSFETs, 7.8 kHz PWM
 *
 * Motor map = Betaflight Quad-X, props-in (viewed from above, nose up):
 *
 *        M3 FL (CW)  D11 / OC2A        M1 FR (CCW) D10 / OC1B
 *                      \                  /
 *                       +------ NANO ----+
 *                      /                  \
 *        M2 RL (CCW) D3  / OC2B        M0 RR (CW)  D9  / OC1A
 *
 * Sign convention (pilot / Betaflight OSD): +roll = right wing down, +pitch = nose up,
 * +yaw = nose right. Stick pitch forward (+1) demands nose-down (negative pitch rate).
 *
 * PID gains use the SAME numbers as Betaflight / the AeroForge simulator thanks to the
 * Betaflight term scales below (P*0.032029, I*0.244381, D*0.000529, output /1000).
 *
 * !!! Always test with PROPS OFF first. Brushed motors start instantly at full power. !!!
 */
#include <Wire.h>

// ------------------------------------------------------------------ hardware ----
#define MPU_ADDR          0x68
#define PIN_PPM           2          // INT0
#define PIN_LED           13
#define PIN_VBAT          A0         // 10k / 20k divider -> A0 = VBAT * 2/3
#define VBAT_SCALE        (5.0f / 1023.0f * 1.5f)
#define PPM_CHANNELS      8
#define PPM_SYNC_US       3000
#define FAILSAFE_MS       500UL
#define LOOP_US           4000UL     // 250 Hz control loop
#define DEBUG_TELEMETRY   0          // 1 = print angles over Serial at 10 Hz (adds jitter!)

// MPU-6050 mounting: arrow (X) to the nose, chip facing up. Flip a sign here if
// your breakout is rotated — check in the Serial monitor before the first flight.
#define GYRO_ROLL_SIGN    (+1.0f)    // sensor +X rotation  = roll right
#define GYRO_PITCH_SIGN   (-1.0f)    // sensor +Y rotation  = nose down -> invert
#define GYRO_YAW_SIGN     (-1.0f)    // sensor +Z rotation  = yaw left  -> invert

// ------------------------------------------------- tuning (AeroForge defaults) ----
#define PTERM_SCALE       0.032029f
#define ITERM_SCALE       0.244381f
#define DTERM_SCALE       0.000529f
#define FTERM_SCALE       0.00013754f

struct AxisGains { float p, i, d, ff; };
const AxisGains GAIN[3] = {
  { @@ROLL@@ },   // roll
  { @@PITCH@@ },  // pitch
  { @@YAW@@ },    // yaw
};
const float RATE_CENTER[3]   = { @@RC@@ };   // deg/s at stick centre (Actual rates)
const float RATE_MAX[3]      = { @@RM@@ };   // deg/s at full stick
const float RATE_EXPO[3]     = { @@RE@@ };
const float ANGLE_GAIN       = @@AG@@f;      // deg/s demanded per deg of attitude error
const float ANGLE_LIMIT_DEG  = @@AL@@f;
const float D_LPF_HZ         = @@DLPF@@f;
const float TPA_RATE         = @@TPA@@f;
const float TPA_BREAKPOINT   = @@TPABP@@f;
const float MOSFET_DEADBAND  = @@DB@@f;      // SI2302 + 8520 do nothing below ~5 % duty
const float MOTOR_IDLE       = 0.06f;       // armed idle (above deadband -> props spin)
const float ITERM_LIMIT      = 0.25f;       // normalised motor command
const float PIDSUM_LIMIT     = 0.50f;
const float COMP_ALPHA       = 0.996f;      // complementary filter gyro weight

// --------------------------------------------------------------------- state ----
volatile uint16_t ppm[PPM_CHANNELS] = {1500, 1500, 1000, 1500, 1000, 1000, 1000, 1000};
volatile uint32_t ppm_frame_ms = 0;

int16_t acc_raw[3], gyro_raw[3], temp_raw;
float gyro_cal[3] = {0, 0, 0};
float rate_dps[3] = {0, 0, 0};     // filtered body rates, pilot convention [roll, pitch, yaw]
float rate_d_lpf[3] = {0, 0, 0};
float rate_d_prev[3] = {0, 0, 0};
float angle_deg[2] = {0, 0};       // [roll, pitch] complementary estimate
float iterm[3] = {0, 0, 0};
float sp_prev[3] = {0, 0, 0};
float vbat = 4.0f;
bool armed = false;
bool angle_mode = true;
uint32_t loop_timer;
const float DT = LOOP_US / 1000000.0f;

// ------------------------------------------------------------------- PPM ISR ----
void ppmISR() {
  static uint32_t last_us = 0;
  static uint8_t ch = 0;
  uint32_t now = micros();
  uint32_t width = now - last_us;
  last_us = now;
  if (width > PPM_SYNC_US) {          // sync gap -> start of a new frame
    ch = 0;
    ppm_frame_ms = millis();
    return;
  }
  if (ch < PPM_CHANNELS) ppm[ch++] = constrain(width, 900, 2100);
}

// --------------------------------------------------------------- MPU-6050 ----
void mpuWrite(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(val);
  Wire.endTransmission();
}

void mpuSetup() {
  Wire.begin();
  Wire.setClock(400000);              // 400 kHz fast-mode I2C: 14-byte burst in ~0.4 ms
  mpuWrite(0x6B, 0x00);               // PWR_MGMT_1: wake, internal 8 MHz osc
  mpuWrite(0x1B, 0x08);               // GYRO_CONFIG: +/-500 dps (65.5 LSB/dps)
  mpuWrite(0x1C, 0x10);               // ACCEL_CONFIG: +/-8 g (4096 LSB/g)
  mpuWrite(0x1A, 0x03);               // CONFIG: DLPF 44 Hz — kills brushed-motor vibration
}

int16_t mpuReadInt16() {
  uint8_t hi = Wire.read();
  uint8_t lo = Wire.read();
  return (int16_t)((hi << 8) | lo);
}

void mpuRead() {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);                   // ACCEL_XOUT_H, burst-read 14 bytes
  Wire.endTransmission(false);
  Wire.requestFrom(MPU_ADDR, 14);
  for (uint8_t i = 0; i < 3; i++) acc_raw[i] = mpuReadInt16();
  temp_raw = mpuReadInt16();
  for (uint8_t i = 0; i < 3; i++) gyro_raw[i] = mpuReadInt16();
}

void gyroCalibrate() {
  const uint16_t N = 1000;
  float sum[3] = {0, 0, 0};
  for (uint16_t n = 0; n < N; n++) {
    mpuRead();
    for (uint8_t i = 0; i < 3; i++) sum[i] += gyro_raw[i];
    if (n % 50 == 0) digitalWrite(PIN_LED, !digitalRead(PIN_LED));
    delay(3);
  }
  for (uint8_t i = 0; i < 3; i++) gyro_cal[i] = sum[i] / N;
  digitalWrite(PIN_LED, LOW);
}

// ------------------------------------------------------------- motor PWM ----
void motorPwmSetup() {
  pinMode(3, OUTPUT); pinMode(9, OUTPUT); pinMode(10, OUTPUT); pinMode(11, OUTPUT);
  // Timer1: 8-bit fast PWM, non-inverting OC1A (D9) + OC1B (D10), clk/8 -> 7.81 kHz
  TCCR1A = _BV(COM1A1) | _BV(COM1B1) | _BV(WGM10);
  TCCR1B = _BV(WGM12) | _BV(CS11);
  // Timer2: fast PWM, non-inverting OC2A (D11) + OC2B (D3), clk/8 -> 7.81 kHz
  TCCR2A = _BV(COM2A1) | _BV(COM2B1) | _BV(WGM21) | _BV(WGM20);
  TCCR2B = _BV(CS21);
  // Timer0 untouched: micros()/millis() keep working for the loop timer.
  OCR1A = OCR1B = OCR2A = OCR2B = 0;   // 1/256 glitch at 0 is below the MOSFET deadband
}

inline uint8_t dutyFromCommand(float u) {
  if (u <= 0.0f) return 0;
  float duty = MOSFET_DEADBAND + (1.0f - MOSFET_DEADBAND) * constrain(u, 0.0f, 1.0f);
  return (uint8_t)(duty * 255.0f + 0.5f);
}

void writeMotors(const float u[4]) {
  OCR1A = dutyFromCommand(u[0]);   // M0 RR  D9
  OCR1B = dutyFromCommand(u[1]);   // M1 FR  D10
  OCR2B = dutyFromCommand(u[2]);   // M2 RL  D3
  OCR2A = dutyFromCommand(u[3]);   // M3 FL  D11
}

// ------------------------------------------------------------------ rates ----
float stickNorm(uint16_t us) {
  float x = ((int16_t)us - 1500) / 500.0f;
  if (fabs(x) < 0.02f) x = 0.0f;                 // 10 us deadband
  return constrain(x, -1.0f, 1.0f);
}

float actualRate(float x, uint8_t axis) {         // Betaflight "Actual" rates
  float ax = fabs(x);
  float e = RATE_EXPO[axis];
  float expof = ax * (pow(x, 5) * e + x * (1.0f - e));
  return x * RATE_CENTER[axis] + max(0.0f, RATE_MAX[axis] - RATE_CENTER[axis]) * expof;
}

// -------------------------------------------------------------------- PID ----
float pidAxis(uint8_t axis, float setpoint, float tpa) {
  float err = setpoint - rate_dps[axis];
  float p = GAIN[axis].p * PTERM_SCALE * err * tpa;
  iterm[axis] += GAIN[axis].i * ITERM_SCALE * err * DT;
  iterm[axis] = constrain(iterm[axis], -ITERM_LIMIT * 1000.0f, ITERM_LIMIT * 1000.0f);
  // D on measurement through a PT1 low-pass (no derivative kick on stick snaps)
  float k = DT / (DT + 1.0f / (2.0f * PI * D_LPF_HZ));
  rate_d_lpf[axis] += k * (rate_dps[axis] - rate_d_lpf[axis]);
  float d = -GAIN[axis].d * DTERM_SCALE * (rate_d_lpf[axis] - rate_d_prev[axis]) / DT * tpa;
  rate_d_prev[axis] = rate_d_lpf[axis];
  float ff = GAIN[axis].ff * FTERM_SCALE * (setpoint - sp_prev[axis]) / DT;
  sp_prev[axis] = setpoint;
  float out = (p + iterm[axis] + d + ff) * 0.001f;
  return constrain(out, -PIDSUM_LIMIT, PIDSUM_LIMIT);
}

// ------------------------------------------------------------------ setup ----
void setup() {
#if DEBUG_TELEMETRY
  Serial.begin(115200);
#endif
  pinMode(PIN_LED, OUTPUT);
  motorPwmSetup();                                // FETs held off by 10k pull-downs until here
  pinMode(PIN_PPM, INPUT);
  attachInterrupt(digitalPinToInterrupt(PIN_PPM), ppmISR, RISING);
  mpuSetup();
  delay(250);
  gyroCalibrate();                                // keep the quad still on a level surface
  vbat = analogRead(PIN_VBAT) * VBAT_SCALE;
  loop_timer = micros();
}

// ------------------------------------------------------------------- loop ----
void loop() {
  // 1) Sensors ------------------------------------------------------------
  mpuRead();
  float g[3];
  for (uint8_t i = 0; i < 3; i++) g[i] = (gyro_raw[i] - gyro_cal[i]) / 65.5f;
  float new_rate[3] = { GYRO_ROLL_SIGN * g[0], GYRO_PITCH_SIGN * g[1], GYRO_YAW_SIGN * g[2] };
  for (uint8_t i = 0; i < 3; i++) rate_dps[i] = 0.7f * rate_dps[i] + 0.3f * new_rate[i];

  // 2) Complementary attitude filter --------------------------------------
  angle_deg[0] += rate_dps[0] * DT;
  angle_deg[1] += rate_dps[1] * DT;
  float yaw_rad = rate_dps[2] * DT * DEG_TO_RAD;           // yaw couples roll <-> pitch
  float r0 = angle_deg[0];
  angle_deg[0] += angle_deg[1] * sin(yaw_rad);
  angle_deg[1] -= r0 * sin(yaw_rad);
  float ax = acc_raw[0], ay = acc_raw[1], az = acc_raw[2];
  float acc_roll = atan2(ay, az) * RAD_TO_DEG;
  float acc_pitch = atan2(ax, sqrt(ay * ay + az * az)) * RAD_TO_DEG;
  float acc_mag_g = sqrt(ax * ax + ay * ay + az * az) / 4096.0f;
  if (acc_mag_g > 0.7f && acc_mag_g < 1.3f) {               // trust accel only near 1 g
    angle_deg[0] = COMP_ALPHA * angle_deg[0] + (1.0f - COMP_ALPHA) * acc_roll;
    angle_deg[1] = COMP_ALPHA * angle_deg[1] + (1.0f - COMP_ALPHA) * acc_pitch;
  }

  // 3) Receiver, arming, failsafe -----------------------------------------
  uint16_t rc[PPM_CHANNELS];
  noInterrupts();
  for (uint8_t i = 0; i < PPM_CHANNELS; i++) rc[i] = ppm[i];
  uint32_t frame_ms = ppm_frame_ms;
  interrupts();
  bool link_ok = (millis() - frame_ms) < FAILSAFE_MS;
  float throttle = constrain((rc[2] - 1000) / 1000.0f, 0.0f, 1.0f);
  bool arm_switch = rc[4] > 1700;
  angle_mode = rc[5] < 1700;                                // AUX2 high = acro
  if (!armed && arm_switch && throttle < 0.05f && link_ok) {
    armed = true;
    for (uint8_t i = 0; i < 3; i++) { iterm[i] = 0; sp_prev[i] = 0; }
  }
  if (!arm_switch || !link_ok) armed = false;

  // 4) Setpoints -----------------------------------------------------------
  float s_roll = stickNorm(rc[0]);
  float s_pitch = stickNorm(rc[1]);                         // +1 = stick forward
  float s_yaw = stickNorm(rc[3]);
  float sp[3];
  if (angle_mode) {
    sp[0] = ANGLE_GAIN * (s_roll * ANGLE_LIMIT_DEG - angle_deg[0]);
    sp[1] = ANGLE_GAIN * (-s_pitch * ANGLE_LIMIT_DEG - angle_deg[1]);
  } else {
    sp[0] = actualRate(s_roll, 0);
    sp[1] = -actualRate(s_pitch, 1);                        // forward stick -> nose down
  }
  sp[2] = actualRate(s_yaw, 2);

  // 5) PID + TPA -------------------------------------------------------------
  float tpa = 1.0f;
  if (throttle > TPA_BREAKPOINT)
    tpa = 1.0f - TPA_RATE * (throttle - TPA_BREAKPOINT) / (1.0f - TPA_BREAKPOINT);
  float roll_cmd = pidAxis(0, sp[0], tpa);
  float pitch_cmd = pidAxis(1, sp[1], tpa);
  float yaw_cmd = pidAxis(2, sp[2], 1.0f);
  if (throttle < 0.05f) for (uint8_t i = 0; i < 3; i++) iterm[i] = 0;   // no I wind-up on the ground

  // 6) Battery compensation + Quad-X mixer ------------------------------------
  vbat = 0.98f * vbat + 0.02f * analogRead(PIN_VBAT) * VBAT_SCALE;
  float comp = constrain(4.0f / max(vbat, 3.0f), 1.0f, 1.25f);   // hold thrust as the 1S sags
  float t = MOTOR_IDLE + (1.0f - MOTOR_IDLE) * throttle;
  float u[4];
  u[0] = (t - roll_cmd - pitch_cmd - yaw_cmd) * comp;       // M0 RR  CW
  u[1] = (t - roll_cmd + pitch_cmd + yaw_cmd) * comp;       // M1 FR  CCW
  u[2] = (t + roll_cmd - pitch_cmd + yaw_cmd) * comp;       // M2 RL  CCW
  u[3] = (t + roll_cmd + pitch_cmd - yaw_cmd) * comp;       // M3 FL  CW
  float hi = max(max(u[0], u[1]), max(u[2], u[3]));
  if (hi > 1.0f) for (uint8_t i = 0; i < 4; i++) u[i] -= (hi - 1.0f);  // airmode-lite: keep authority
  for (uint8_t i = 0; i < 4; i++) u[i] = constrain(u[i], MOTOR_IDLE, 1.0f);

  if (!armed) {
    const float off[4] = {0, 0, 0, 0};
    writeMotors(off);
  } else {
    writeMotors(u);
  }

  // 7) Status LED: solid = armed, fast blink = battery low ----------------------
  if (vbat < 3.30f) digitalWrite(PIN_LED, (millis() / 120) % 2);
  else digitalWrite(PIN_LED, armed);

#if DEBUG_TELEMETRY
  static uint8_t tel = 0;
  if (++tel >= 25) {
    tel = 0;
    Serial.print(angle_deg[0]); Serial.print('\t');
    Serial.print(angle_deg[1]); Serial.print('\t');
    Serial.println(vbat);
  }
#endif

  // 8) Fixed 250 Hz loop timing (Timer0 micros) -------------------------------
  while (micros() - loop_timer < LOOP_US) { }
  loop_timer += LOOP_US;
}
"""


def _fmt(x: float) -> str:
    return f"{x:.3f}".rstrip("0").rstrip(".") if x != int(x) else f"{int(x)}.0"


def _render_ino(drone: DroneSpec) -> str:
    pid, rates, phys = drone.default_pid, drone.default_rates, drone.physics

    def gains(a: AxisPID) -> str:
        return ", ".join(f"{_fmt(v)}f" for v in (a.p, a.i, a.d, a.ff))

    repl = {
        "@@ROLL@@": gains(pid.roll),
        "@@PITCH@@": gains(pid.pitch),
        "@@YAW@@": gains(pid.yaw),
        "@@RC@@": ", ".join(f"{_fmt(v)}f" for v in rates.center_dps),
        "@@RM@@": ", ".join(f"{_fmt(v)}f" for v in rates.max_dps),
        "@@RE@@": ", ".join(f"{_fmt(v)}f" for v in rates.expo),
        "@@AG@@": _fmt(pid.angle_gain),
        "@@AL@@": _fmt(pid.angle_limit_deg),
        "@@DLPF@@": _fmt(pid.d_lpf_hz),
        "@@TPA@@": _fmt(pid.tpa_rate),
        "@@TPABP@@": _fmt(pid.tpa_breakpoint),
        "@@DB@@": _fmt(phys.mosfet_deadband),
    }
    out = NANOBUZZ_INO_TEMPLATE
    for k, v in repl.items():
        out = out.replace(k, v)
    return out


def _render_bf_cli(
    drone: DroneSpec,
    *,
    mcu_line: str,
    board_name: str,
    manufacturer_id: str,
    features: list[str],
    serial: list[str],
    aux: list[str],
    master: list[str],
    profile_extra: list[str],
    rate_extra: list[str],
) -> str:
    """Render an authentic Betaflight 4.5 ``diff all`` from the drone's default tune."""
    pid, rates, phys = drone.default_pid, drone.default_rates, drone.physics
    master_keys = {line.split("=", 1)[0].strip() for line in master if line.strip().startswith("set ") and "=" in line}
    default_master = [
        "set gyro_lpf1_static_hz = 0",
        "set gyro_lpf2_static_hz = 500",
        "set dyn_notch_count = 2",
        "set dyn_notch_q = 500",
        "set dyn_notch_min_hz = 100",
        "set rpm_filter_harmonics = 3",
        "set dshot_bidir = ON",
        "set motor_pwm_protocol = DSHOT600",
        f"set vbat_min_cell_voltage = {330 if phys.battery_chemistry == 'lipo' else 280}",
        f"set vbat_warning_cell_voltage = {350 if phys.battery_chemistry == 'lipo' else 310}",
        f"set dterm_lpf1_static_hz = {int(pid.d_lpf_hz)}",
        f"set dterm_lpf1_dyn_min_hz = {int(pid.d_lpf_hz)}",
        f"set dterm_lpf1_dyn_max_hz = {int(pid.d_lpf_hz * 1.6)}",
    ]
    merged_master = [line for line in default_master if line.split("=", 1)[0].strip() not in master_keys] + list(master)
    lines = [
        "# diff all",
        "",
        "# version",
        f"# Betaflight / {mcu_line} 4.5.1 Nov 10 2024 / 10:40:46 (77d01ba3b) MSP API: 1.46",
        f"# AeroForge FPV reference tune for {drone.name}",
        "",
        "# start the command batch",
        "batch start",
        "",
        "# reset configuration to default settings",
        "defaults nosave",
        "",
        f"board_name {board_name}",
        f"manufacturer_id {manufacturer_id}",
        "mcu_id 0034003b3431511832363537",
        "signature ",
        "",
        f"# name: {drone.id.upper()[:16]}",
        f"set craft_name = {drone.id.upper()[:16]}",
        "",
        "# feature",
        *[f"feature {f}" for f in features],
        "",
        "# beacon",
        "beacon RX_LOST",
        "beacon RX_SET",
        "",
        "# serial",
        *serial,
        "",
        "# aux",
        *aux,
        "",
        "# master",
        *merged_master,
        "",
        "profile 0",
        "",
        "# profile 0",
        "set profile_name = AEROFORGE",
        f"set p_pitch = {int(pid.pitch.p)}",
        f"set i_pitch = {int(pid.pitch.i)}",
        f"set d_pitch = {int(pid.pitch.d)}",
        f"set f_pitch = {int(pid.pitch.ff)}",
        f"set p_roll = {int(pid.roll.p)}",
        f"set i_roll = {int(pid.roll.i)}",
        f"set d_roll = {int(pid.roll.d)}",
        f"set f_roll = {int(pid.roll.ff)}",
        f"set p_yaw = {int(pid.yaw.p)}",
        f"set i_yaw = {int(pid.yaw.i)}",
        f"set d_yaw = {int(pid.yaw.d)}",
        f"set f_yaw = {int(pid.yaw.ff)}",
        f"set d_min_roll = {int(pid.roll.d * 0.75)}",
        f"set d_min_pitch = {int(pid.pitch.d * 0.75)}",
        f"set angle_p_gain = {int(pid.angle_gain * 10)}",
        f"set angle_limit = {int(pid.angle_limit_deg)}",
        f"set tpa_rate = {int(pid.tpa_rate * 100)}",
        f"set tpa_breakpoint = {int(1000 + pid.tpa_breakpoint * 1000)}",
        *profile_extra,
        "",
        "rateprofile 0",
        "",
        "# rateprofile 0",
        "set rateprofile_name = AEROFORGE",
        "set rates_type = ACTUAL",
        f"set roll_rc_rate = {int(rates.center_dps[0] / 10)}",
        f"set pitch_rc_rate = {int(rates.center_dps[1] / 10)}",
        f"set yaw_rc_rate = {int(rates.center_dps[2] / 10)}",
        f"set roll_expo = {round(rates.expo[0] * 100)}",
        f"set pitch_expo = {round(rates.expo[1] * 100)}",
        f"set yaw_expo = {round(rates.expo[2] * 100)}",
        f"set roll_srate = {int(rates.max_dps[0] / 10)}",
        f"set pitch_srate = {int(rates.max_dps[1] / 10)}",
        f"set yaw_srate = {int(rates.max_dps[2] / 10)}",
        *rate_extra,
        "",
        "# end the command batch",
        "batch end",
        "",
        "# save configuration",
        "save",
        "",
    ]
    return "\n".join(lines)


# Common BOM link prefixes.
DK = "https://www.digikey.com/en/products/result?keywords="
MO = "https://www.mouser.com/c/?q="
GETFPV = "https://www.getfpv.com/catalogsearch/result/?q="
PYRO = "https://pyrodrone.com/search?q="


# ---------------------------------------------------------------------------
# 1. NanoBuzz DIY — Arduino Nano brushed micro
# ---------------------------------------------------------------------------


def _nanobuzz() -> DroneSpec:
    phys = _physics(
        mass_kg=0.068,
        twr=1.85,
        wheelbase_mm=110.0,
        prop_diam_in=55.0 / 25.4,
        prop_pitch_in=1.4,
        motor_kv=13500.0,
        cells=1,
        capacity_mah=500.0,
        internal_r_ohm=0.065,
        load_factor=0.64,
        idle_frac=0.0,
        motor_tau_s=0.055,
        motor_mass_frac=0.35,
        max_speed_ms=9.0,
        flight_time_min=5.5,
        cq_ct=0.08,
        controller_arch="arduino_ymfc",
        loop_hz=250.0,
        gyro_noise_dps=3.8,
        gyro_bias_dps=1.4,
        mosfet_deadband=0.05,
        ducted=False,
        ground_effect_strength=1.15,
        propwash_sensitivity=0.5,
        camera_tilt_deg=5.0,
        motor_efficiency=0.55,
        angular_drag_coeffs=[0.0004, 0.0003, 0.0004],
    )
    pid = _pid(
        (36, 45, 24, 0),
        (38, 48, 26, 0),
        (55, 40, 0, 0),
        angle_gain=4.0,
        angle_limit_deg=40.0,
        d_lpf_hz=60.0,
        tpa_rate=0.2,
        tpa_breakpoint=0.75,
    )
    rates = _rates([150.0, 150.0, 120.0], [420.0, 420.0, 300.0], [0.30, 0.30, 0.20])

    bom = [
        _bom(
            "frame",
            "frame",
            "NanoBuzz 110 mm DIY frame",
            "110 mm diagonal, 1.5 mm carbon plate or PETG 3D-print, 8.5 mm motor clips",
            1,
            3.50,
            9.0,
            "Holds the 30.5 mm shield and 8.5 mm motors; arms flex slightly to soak brushed-motor buzz.",
            "https://www.printables.com/search/models?q=brushed%20quadcopter%20frame",
        ),
        _bom(
            "nano",
            "fc",
            "Arduino Nano (ATmega328P)",
            "16 MHz AVR, 32 KB flash, 2 KB SRAM, 5 V logic, CH340/FT232 USB",
            1,
            6.00,
            7.0,
            "The flight computer: reads the IMU, runs PID at 250 Hz, drives four PWM outputs.",
            "https://store.arduino.cc/products/arduino-nano",
        ),
        _bom(
            "imu",
            "fc",
            "MPU-6050 GY-521 breakout",
            "6-axis gyro+accel, I2C 400 kHz, onboard 3.3 V LDO + 4.7 k pull-ups",
            1,
            2.50,
            2.2,
            "Measures rotation rate and gravity direction so the Nano knows how the quad is tilted.",
            DK + "MPU-6050",
        ),
        _bom(
            "motor",
            "motor",
            "8520 coreless brushed motor",
            "8.5x20 mm, 3.7 V, ~46k RPM no-load, 2 CW + 2 CCW, 1 mm shaft",
            4,
            2.20,
            5.4,
            "Brushed motors spin when DC is applied — speed is set purely by PWM duty from the MOSFET.",
            GETFPV + "8520+motor",
        ),
        _bom(
            "prop",
            "prop",
            "55 mm 2-blade micro prop",
            "55 mm, 1 mm press-fit hub, 2 CW + 2 CCW",
            4,
            0.40,
            0.55,
            "Light props so the small motors spin up fast enough for control.",
            GETFPV + "55mm+propeller",
        ),
        _bom(
            "mosfet",
            "esc_mosfet",
            "SI2302 N-channel MOSFET",
            "SOT-23, 20 V, 2.8 A, Vgs(th) 0.65-1.2 V logic-level",
            4,
            0.25,
            0.01,
            "Electronic switch: the 5 V Arduino pin turns it on and it connects the motor to ground.",
            MO + "SI2302",
        ),
        _bom(
            "diode",
            "esc_mosfet",
            "1N5819 Schottky diode",
            "SOD-123F, 40 V, 1 A, Vf 0.45 V",
            4,
            0.15,
            0.02,
            "Flyback diode: gives the motor's stored current a safe path when the MOSFET switches off.",
            DK + "1N5819",
        ),
        _bom(
            "resistor",
            "esc_mosfet",
            "0603 resistor set",
            "4x 100 R gate, 5x 10 k (pull-down + divider), 1x 20 k divider",
            10,
            0.02,
            0.002,
            "Gate resistors tame switching ringing; pull-downs keep motors off at boot.",
            DK + "0603+resistor+kit",
        ),
        _bom(
            "cap",
            "misc",
            "470 uF 6.3 V low-ESR capacitor",
            "6.3x7 mm electrolytic, ESR < 0.1 Ohm",
            1,
            0.35,
            1.1,
            "Smooths the battery rail so motor current spikes don't reset the Arduino.",
            MO + "470uF+6.3V+low+ESR",
        ),
        _bom(
            "battery",
            "battery",
            "1S 500 mAh LiPo",
            "3.7 V nominal, 35C, JST-PH 2.0, 13 g",
            1,
            6.50,
            12.8,
            "The fuel tank: ~5 minutes of hovering.",
            GETFPV + "1s+500mah",
        ),
        _bom(
            "rx",
            "rx",
            "nRF24L01+ PPM receiver",
            "2.4 GHz nRF24 + Pro Mini 3.3 V bridge, 8-ch PPM out (or FlySky FS-A8S)",
            1,
            4.50,
            3.6,
            "Turns your transmitter's radio signal into one PPM pulse train on pin D2.",
            DK + "nRF24L01",
        ),
        _bom(
            "boost",
            "misc",
            "MT3608 boost converter",
            "2 A, 2-24 V in, trimmed to 5.0 V out, 1.2 MHz",
            1,
            0.80,
            1.3,
            "Boosts 3.7 V up to a steady 5 V so the ATmega328P runs in-spec at 16 MHz.",
            DK + "MT3608",
        ),
        _bom(
            "pcb",
            "esc_mosfet",
            "NanoBuzz 4-Ch MOSFET Shield v1.2 PCB",
            "45x45 mm, 2-layer, 2 oz copper, ENIG",
            1,
            1.20,
            4.2,
            "Carrier board for the MOSFETs, diodes, cap and the Nano/IMU/RX headers.",
            "https://jlcpcb.com/",
        ),
        _bom(
            "misc",
            "misc",
            "Headers, pigtail & hardware",
            "2x15 female headers, JST-PH pigtail, 26 AWG silicone wire, M3 nylon set",
            1,
            2.00,
            2.9,
            "Everything that plugs, holds and connects the parts together.",
            DK + "female+header+2.54+15+pin",
        ),
    ]

    nodes = [
        _node(
            "rx",
            "PPM Receiver",
            "nRF24L01+ → PPM",
            "rx",
            COL[1],
            ROW[0],
            "5 V",
            ["PPM", "5V", "GND"],
            "Listens to your radio and sends all stick positions down one wire as a chain of pulses.",
            "8-channel PPM sum, 22.5 ms frame, 1000-2000 us per channel, >3 ms sync gap decoded by INT0 rising-edge ISR.",
        ),
        _node(
            "imu",
            "MPU-6050",
            "GY-521 · I2C 0x68",
            "imu",
            COL[2],
            ROW[0],
            "5 V (3.3 V LDO)",
            ["VCC", "GND", "SCL", "SDA", "INT"],
            "The quad's inner ear: feels rotation and which way is down.",
            "+/-500 dps (65.5 LSB/dps), +/-8 g, DLPF 44 Hz, burst-read 14 bytes from 0x3B at 400 kHz (~0.4 ms of the 4 ms loop).",
        ),
        _node(
            "boost",
            "MT3608 Boost",
            "1S → 5.0 V",
            "power",
            COL[1],
            ROW[1],
            "3.0-4.35 V in / 5.0 V out",
            ["IN+", "IN-", "OUT+", "OUT-"],
            "Steps the battery's 3.7 V up to the 5 V the Arduino wants.",
            "1.2 MHz boost, ~88 % efficient at 150 mA. Feed the Nano 5V pin directly — VIN needs >6.5 V through the onboard LDO.",
        ),
        _node(
            "bat",
            "1S 500 mAh LiPo",
            "3.7 V · 35C",
            "power",
            COL[0],
            230.0,
            "3.0-4.35 V",
            ["BAT+", "BAT-"],
            "Stores the energy. One cell means simple wiring but voltage drops a lot under load.",
            "~65 mOhm pack IR: a 9 A full-throttle punch sags 0.6 V, which is why the firmware scales throttle by 4.0/Vbat.",
        ),
        _node(
            "cap",
            "C1 470 uF",
            "Low-ESR bulk cap",
            "misc",
            COL[1],
            ROW[3],
            "6.3 V",
            ["+", "-"],
            "A tiny reservoir that smooths voltage spikes from the motors.",
            "Supplies di/dt during 7.8 kHz switching edges; without it 1S sag + brushed noise brown-out the 328P (BOD 2.7 V).",
        ),
        _node(
            "nano",
            "Arduino Nano",
            "ATmega328P · 16 MHz",
            "mcu",
            COL[2],
            230.0,
            "5 V",
            ["D2", "D3", "D9", "D10", "D11", "A4", "A5", "A0", "5V", "GND"],
            "The brain: reads sticks and sensors 250 times a second and decides how hard each motor spins.",
            "Timer1 (D9/D10) + Timer2 (D3/D11) in 8-bit fast PWM at 7.8 kHz; Timer0 kept for micros(). Loop budget 4000 us, ~2300 us used.",
            h=88.0,
        ),
        _node(
            "fets",
            "MOSFET Shield",
            "4x SI2302 + 1N5819",
            "esc",
            COL[3],
            230.0,
            "VBAT",
            ["G1-G4", "D1-D4", "VBAT", "GND"],
            "Four electronic switches that let the weak Arduino pins control big motor currents.",
            "Low-side switching: Rds(on) 85 mOhm @ Vgs 2.5 V -> 0.4 W per FET at 2.2 A. 100 R gate + 10 k pull-down per channel.",
            h=88.0,
        ),
        *_motor_nodes(
            "8520 brushed",
            "VBAT (PWM low-side)",
            "The {pos} motor spins {spin}. Faster PWM duty = more thrust.",
            "M{idx} {pos} {spin}: ~2.2 A at full duty, tau ~55 ms (slow!), reverse leads to reverse spin.",
        ),
    ]
    edges = [
        _edge(
            "e_bat_cap",
            "bat",
            "cap",
            "BAT+",
            "+",
            "power_vbat",
            "VBAT filter",
            "Solder C1 right at the battery pads — short leads = low inductance.",
        ),
        _edge(
            "e_bat_fets",
            "bat",
            "fets",
            "BAT+",
            "VBAT",
            "power_vbat",
            "Motor rail",
            "Common + for all four motors; FETs switch the - side.",
            9.0,
        ),
        _edge(
            "e_bat_boost",
            "bat",
            "boost",
            "BAT+",
            "IN+",
            "power_vbat",
            "Logic supply in",
            "Separate branch from the motor rail keeps logic cleaner.",
            0.4,
        ),
        _edge(
            "e_boost_nano",
            "boost",
            "nano",
            "OUT+",
            "5V",
            "power_5v",
            "5.0 V logic",
            "Trim the MT3608 to 5.0 V BEFORE connecting the Nano.",
            0.25,
        ),
        _edge(
            "e_boost_rx",
            "boost",
            "rx",
            "OUT+",
            "5V",
            "power_5v",
            "RX power",
            "Receiver runs from the clean 5 V rail.",
            0.05,
        ),
        _edge(
            "e_nano_imu",
            "nano",
            "imu",
            "A4/A5",
            "SDA/SCL",
            "bus_i2c",
            "I2C 400 kHz",
            "Keep these wires short and twisted with GND; long I2C runs pick up motor noise.",
        ),
        _edge(
            "e_nano_imu_pwr", "nano", "imu", "5V", "VCC", "power_5v", "IMU power", "GY-521 has its own 3.3 V LDO.", 0.01
        ),
        _edge(
            "e_rx_nano",
            "rx",
            "nano",
            "PPM",
            "D2",
            "signal_pwm",
            "PPM sum → INT0",
            "D2 is a hardware interrupt pin; D11 can't be used for SPI because it's a motor PWM output.",
        ),
        _edge(
            "e_nano_fets",
            "nano",
            "fets",
            "D3/D9/D10/D11",
            "G1-G4",
            "signal_pwm",
            "4x PWM 7.8 kHz",
            "Timer-driven hardware PWM: no CPU time spent on motor output.",
        ),
        _edge(
            "e_bat_sense",
            "bat",
            "nano",
            "BAT+",
            "A0",
            "power_vbat",
            "VBAT sense 10k/20k",
            "Divider brings 4.35 V max down to 2.9 V for the ADC.",
        ),
        *[
            _edge(
                f"e_fets_m{i}",
                "fets",
                f"m{i}",
                f"D{q}",
                "- (black)",
                "power_vbat",
                f"Q{q} drain → M{i + 1}-",
                "Low-side switched return; flyback diode across the motor.",
                2.5,
            )
            for i, q in [(0, 1), (1, 2), (2, 3), (3, 4)]
        ],
    ]

    steps = [
        _step(
            1,
            "Flash & bench-test the Nano",
            "Upload nanobuzz_fc.ino and confirm the IMU talks before soldering anything.",
            [
                "Install the Arduino IDE 2.x and select Board: Arduino Nano, Processor: ATmega328P (Old Bootloader for most clones).",
                "Wire the GY-521 on a breadboard: VCC-5V, GND-GND, SCL-A5, SDA-A4.",
                "Set DEBUG_TELEMETRY to 1, upload, open Serial Monitor at 115200 and tilt the board.",
                "Roll right must give positive roll angle, nose up positive pitch — fix GYRO_*_SIGN if not.",
            ],
            "Serial Monitor shows smooth roll/pitch angles that return to ~0 when level.",
            ["USB cable", "Arduino IDE 2.x", "Breadboard + jumpers"],
        ),
        _step(
            2,
            "Populate the MOSFET shield",
            "Solder SMD parts first (R, Q, D), then the bulk cap and headers.",
            [
                "Tin one pad per part, tack it with tweezers, then solder the remaining pins.",
                "Check diode orientation: the cathode band of D1-D4 goes to the VBAT (motor +) side.",
                "Solder C1 470 uF observing polarity (stripe = negative).",
                "Fit the 2x15 female headers with the Nano plugged in so they stay perfectly aligned.",
            ],
            "Continuity: each gate has ~10 k to GND; no short between VBAT and GND.",
            ["Fine-tip iron (330 C)", "Tweezers", "Flux", "Multimeter"],
            "Flux fumes are irritating — ventilate and never touch the iron tip. Electrolytic caps installed backwards can burst.",
        ),
        _step(
            3,
            "Set the boost converter to 5.0 V",
            "Adjust the MT3608 trimmer before it ever touches the Nano.",
            [
                "Feed the boost input from the 1S battery (or a bench supply at 3.7 V).",
                "Turn the trimmer counter-clockwise ~20 turns while measuring the output.",
                "Set exactly 5.0 V, then solder output to the shield's BOOST 5V pad.",
            ],
            "Output reads 4.95-5.05 V with the battery between 3.5 V and 4.2 V.",
            ["Multimeter", "Small screwdriver"],
            "Out-of-the-box MT3608 modules often output 12-28 V — connecting that to the Nano 5V pin destroys it instantly.",
        ),
        _step(
            4,
            "Mount motors with correct spin direction",
            "Press motors into the frame and solder leads to the corner pads.",
            [
                "CW motors (red/blue leads) go to M1 RR and M4 FL; CCW motors (black/white leads) go to M2 FR and M3 RL.",
                "The positive lead (red or white) always goes to the M+ (VBAT) pad.",
                "Route the leads along the arms and secure with a drop of CA or a heat-shrink sleeve.",
            ],
            "With props off, gently spinning each motor by hand shows the correct direction marked on the frame.",
            ["Soldering iron", "Heat-shrink", "CA glue"],
        ),
        _step(
            5,
            "Wire the receiver & bind",
            "Connect the PPM receiver to J3 and bind it to your transmitter.",
            [
                "Plug the nRF24 PPM bridge (or FS-A8S) into J3: PPM, 5V, GND.",
                "Set the transmitter model to PPM / AETR channel order, AUX1 = arm switch, AUX2 = mode switch.",
                "Verify in Serial debug that the throttle channel reads ~1000 at the bottom.",
            ],
            "Arm switch toggles the Nano LED solid only when throttle is at zero.",
            ["Transmitter", "Binding plug / button"],
        ),
        _step(
            6,
            "Props-off motor test, then first hover",
            "Confirm motor order and direction, then hover in angle mode.",
            [
                "Props OFF: arm and raise throttle slightly; tilt the quad right — the right motors (M1, M2) must speed up.",
                "Install props: leading edge in the direction of rotation (props-in).",
                "First hover in AUX2-low (angle mode) over carpet; expect ~75 % throttle to hover.",
                "Land when the LED fast-blinks (Vbat < 3.3 V) to protect the LiPo.",
            ],
            "Quad lifts off level at ~70-78 % throttle and holds attitude with sticks centred.",
            ["Safety glasses", "Open indoor space"],
            "Brushed motors start instantly at full current. Never arm with props on while holding the quad near your face.",
        ),
    ]
    patterns = [
        _pat(
            "Low-side MOSFET + flyback = DIY ESC",
            "A logic-level N-FET pulls the motor's negative lead to ground; a Schottky across the motor catches the inductive kick.",
            "Without the diode every PWM edge produces a 20 V+ spike that kills the SI2302 and resets the Arduino.",
        ),
        _pat(
            "75 % hover throttle means 25 % authority",
            "TWR 1.85 leaves very little headroom: aggressive stick inputs saturate motors and the quad sinks while turning.",
            "Every gram matters — a 13 g LiPo is ~19 % of AUW. This is why real micros moved to 1S brushless (TWR 4+).",
        ),
        _pat(
            "Timers decide the pins",
            "Hardware PWM exists only on Timer1 (D9/D10) and Timer2 (D3/D11) if Timer0 stays free for micros().",
            "D11 doubles as SPI MOSI — so an nRF24 can't share the Nano; a PPM receiver on INT0 (D2) avoids the conflict.",
        ),
        _pat(
            "250 Hz + complementary filter vs. Betaflight 8 kHz",
            "0.996 gyro / 0.004 accel blending gives a drift-free attitude at 250 Hz, enough for an 8520's 55 ms motor lag.",
            "The control loop only needs to be ~10x faster than the slowest actuator; brushed motors are the bottleneck here.",
        ),
    ]
    resources = [
        _res(
            "Arduino Nano hardware docs",
            "docs",
            "https://docs.arduino.cc/hardware/nano/",
            "Pinout, schematics and ATmega328P datasheet links.",
        ),
        _res(
            "MPU-6050 product page (TDK InvenSense)",
            "docs",
            "https://invensense.tdk.com/products/motion-tracking/6-axis/mpu-6050/",
            "Register map and datasheet for the IMU.",
        ),
        _res(
            "YMFC-AL — Arduino quadcopter flight controller",
            "firmware",
            "http://www.brokking.net/ymfc-al_main.html",
            "Joop Brokking's classic Arduino auto-level FC that inspired this sketch.",
        ),
        _res(
            "MultiWii firmware (archive)",
            "firmware",
            "https://github.com/multiwii/multiwii-firmware",
            "The original Arduino multirotor firmware — great for reading real AVR flight code.",
        ),
        _res(
            "ATmega328P datasheet",
            "docs",
            "https://www.microchip.com/en-us/product/ATmega328P",
            "Timer1/Timer2 fast-PWM registers (TCCR1A/B, TCCR2A/B).",
        ),
    ]
    return DroneSpec(
        id="nanobuzz_arduino",
        name="NanoBuzz DIY",
        tagline="Arduino Nano brushed micro you solder, code and tune yourself",
        category="diy_arduino",
        difficulty="beginner",
        price_usd=39.0,
        auw_g=68.0,
        wheelbase_mm=110.0,
        prop_size_label="55 mm 2-blade",
        description=(
            "A from-scratch 110 mm brushed micro-quad built around an ATmega328P Arduino Nano, an MPU-6050 IMU and four "
            "SI2302 MOSFETs driving 8520 coreless motors. Every line of the flight controller is a readable Arduino sketch — "
            "the best way to understand what Betaflight does for you."
        ),
        flight_feel_summary=(
            "Floaty and forgiving but under-powered: ~75 % hover throttle, slow 55 ms motor response and a noisy, slightly "
            "drifting gyro. Angle mode is comfortable indoors; acro flips are possible but sink a lot."
        ),
        visual_accent="#00a3e0",
        radar_scores={
            "speed": 15,
            "agility": 28,
            "stability": 58,
            "efficiency": 42,
            "cost_value": 96,
            "simplicity": 70,
        },
        physics=phys,
        default_pid=pid,
        default_rates=rates,
        bom=bom,
        wiring_nodes=nodes,
        wiring_edges=edges,
        pcb=_nanobuzz_pcb(),
        assembly_steps=steps,
        patterns=patterns,
        resources=resources,
        firmware_filename="nanobuzz_fc.ino",
        firmware_language="cpp",
    )


# ---------------------------------------------------------------------------
# Shared Betaflight building blocks
# ---------------------------------------------------------------------------

# Wiring canvas slots for brushless builds (150x68 boxes; fc/esc are 88 tall).
POS = {
    "bat": (COL[0], 230.0),
    "rx": (COL[1], ROW[0]),
    "gps": (COL[1], ROW[1]),
    "cap": (COL[1], ROW[3]),
    "vtx": (COL[2], ROW[0]),
    "fc": (COL[2], 230.0),
    "cam": (COL[2], ROW[3]),
    "aux": (COL[3], ROW[0]),
    "esc": (COL[3], 230.0),
    "aux2": (COL[3], ROW[3]),
}


def _at(key: str, id, label, subtitle, category, voltage, pins, plain, detail, h=68.0) -> WiringNode:
    x, y = POS[key]
    return _node(id, label, subtitle, category, x, y, voltage, pins, plain, detail, h=h)


def _esc_motor_edges(esc_id: str, amps: float, note: str) -> list[WiringEdge]:
    return [
        _edge(
            f"e_{esc_id}_m{i}",
            esc_id,
            f"m{i}",
            f"M{i + 1} A/B/C",
            "A/B/C",
            "power_vbat",
            f"3-phase M{i + 1} ({MOTOR_LAYOUT[i][2]} {MOTOR_LAYOUT[i][3]})",
            note,
            amps,
        )
        for i in range(4)
    ]


STD_AUX = [
    "aux 0 0 0 1700 2100 0 0",
    "aux 1 1 1 1300 1700 0 0",
    "aux 2 2 1 1700 2100 0 0",
    "aux 3 13 2 1700 2100 0 0",
    "aux 4 35 3 1700 2100 0 0",
]

BF_DOCS = "https://betaflight.com/docs/wiki"
BF_CONFIGURATOR = "https://github.com/betaflight/betaflight-configurator/releases"
BLACKBOX_VIEWER = "https://github.com/betaflight/blackbox-log-viewer"
ELRS_START = "https://www.expresslrs.org/quick-start/getting-started/"
PID_TOOLBOX = "https://github.com/bw1129/PIDtoolbox"
BF_CONFIGS = "https://github.com/betaflight/config"


# ---------------------------------------------------------------------------
# 2. TinyWhoop 65 — Meteor65-class 1S brushless whoop
# ---------------------------------------------------------------------------


def _tinywhoop() -> tuple[DroneSpec, dict]:
    phys = _physics(
        mass_kg=0.031,
        twr=4.2,
        wheelbase_mm=65.0,
        prop_diam_in=31.0 / 25.4,
        prop_pitch_in=0.9,
        motor_kv=19500.0,
        cells=1,
        capacity_mah=300.0,
        internal_r_ohm=0.09,
        load_factor=0.62,
        idle_frac=0.10,
        motor_tau_s=0.018,
        motor_mass_frac=0.30,
        max_speed_ms=13.0,
        flight_time_min=3.8,
        cq_ct=0.11,
        ducted=True,
        ground_effect_strength=1.35,
        propwash_sensitivity=0.45,
        camera_tilt_deg=15.0,
        gyro_noise_dps=1.6,
        motor_efficiency=0.66,
        angular_drag_coeffs=[0.00012, 0.0001, 0.00012],
    )
    pid = _pid(
        (60, 85, 50, 90),
        (64, 90, 55, 95),
        (60, 90, 0, 90),
        angle_gain=5.0,
        angle_limit_deg=55.0,
        d_lpf_hz=90.0,
        tpa_rate=0.40,
        tpa_breakpoint=0.60,
    )
    rates = _rates([200.0, 200.0, 180.0], [780.0, 780.0, 600.0], [0.45, 0.45, 0.35])
    bom = [
        _bom(
            "frame",
            "frame",
            "Meteor65-class 65 mm whoop frame",
            "65 mm, polypropylene ducts, 0802 motor mounts, screws",
            1,
            6.99,
            5.2,
            "One-piece ducted frame: protects props and adds ~15 % static thrust from duct lip suction.",
            GETFPV + "meteor65+frame",
        ),
        _bom(
            "aio",
            "fc",
            "F4 1S 5A AIO (SPI ELRS + VTX)",
            "STM32F411, BMI270, SX1280 ELRS 2.4 GHz, 4x 5A BlueJay ESC, 25-400 mW VTX",
            1,
            34.99,
            3.4,
            "Flight controller, four ESCs, receiver and video transmitter on one 3.4 g board.",
            "https://betafpv.com/collections/flight-controller",
        ),
        _bom(
            "motor",
            "motor",
            "0802SE 19500KV brushless",
            "8x2 mm stator, 1.0 mm shaft, 1S, 12N14P, 2.0 g",
            4,
            9.99,
            2.0,
            "Tiny outrunners: high KV so a 31 mm prop reaches ~50k RPM on one cell.",
            GETFPV + "0802+19500kv",
        ),
        _bom(
            "prop",
            "prop",
            "31 mm tri-blade whoop prop",
            "31 mm, 1.0 mm shaft, 3-blade, 2 CW + 2 CCW",
            4,
            0.50,
            0.22,
            "Tri-blades give more blade area inside the small duct.",
            GETFPV + "31mm+tri-blade+prop",
        ),
        _bom(
            "cam",
            "vtx_cam",
            "C03 analog FPV camera",
            '1200TVL, 1/3" CMOS, 160 deg FOV, 2.2 g',
            1,
            15.99,
            2.2,
            "Low-latency analog video — ~20 ms glass-to-glass, ideal for tight indoor lines.",
            GETFPV + "c03+fpv+camera",
        ),
        _bom(
            "canopy",
            "frame",
            "65 mm canopy + cam mount",
            "PC canopy, 15-25 deg camera cradle",
            1,
            3.99,
            2.0,
            "Holds the camera at the right uptilt and protects the AIO.",
            GETFPV + "meteor65+canopy",
        ),
        _bom(
            "battery",
            "battery",
            "1S 300 mAh BT2.0 LiPo",
            "4.35 V HV, 30C, BT2.0 connector",
            1,
            5.99,
            8.0,
            "BT2.0 cuts connector resistance vs PH2.0, adding ~0.15 V under load.",
            GETFPV + "1s+300mah+bt2.0",
        ),
        _bom(
            "misc",
            "misc",
            "Pigtail, antennas & hardware",
            "BT2.0 pigtail, ELRS + 5.8 GHz dipoles, M1.4 screws",
            1,
            3.00,
            1.3,
            "The small bits that make it fly — and can each cost 0.5 g.",
            GETFPV + "bt2.0+pigtail",
        ),
    ]
    nodes = [
        _at(
            "bat",
            "bat",
            "1S 300 mAh HV",
            "BT2.0 · 4.35 V",
            "power",
            "3.3-4.35 V",
            ["BAT+", "BAT-"],
            "One small cell powers everything.",
            "~90 mOhm IR; a 12 A punch sags ~1.1 V, so hover throttle drifts up ~8 % over a pack.",
        ),
        _at(
            "rx",
            "rx",
            "ELRS 2.4 GHz",
            "SX1280 on SPI",
            "rx",
            "3.3 V",
            ["SPI", "ANT"],
            "The radio receiver is built into the flight controller.",
            "SPI-bus ExpressLRS (rx_spi_protocol = EXPRESSLRS), 500 Hz packet rate, no UART used.",
        ),
        _at(
            "vtx",
            "vtx",
            "Onboard VTX",
            "25-400 mW 5.8 GHz",
            "vtx",
            "5 V",
            ["VIDEO IN", "ANT", "SmartAudio"],
            "Sends the camera picture to your goggles.",
            "Analog FM 5.8 GHz, OSD mixed by AT7456E on the AIO; use 25 mW indoors.",
        ),
        _at(
            "cam",
            "cam",
            "C03 Camera",
            "1200TVL analog",
            "vtx",
            "3.3-5 V",
            ["VID", "5V", "GND"],
            "The pilot's eye.",
            "CVBS out into the AIO's OSD chip; 15 deg uptilt suits indoor whoop speeds.",
        ),
        _at(
            "fc",
            "fc",
            "F4 1S AIO — FC",
            "STM32F411 · BMI270",
            "mcu",
            "3.3 V",
            ["DSHOT x4", "SPI RX", "VBAT", "VID"],
            "The brain plus everything else, on one tiny board.",
            "Betaflight 4.5, 8 kHz gyro / 4 kHz PID, bidirectional DShot300 feeding RPM filters.",
            h=88.0,
        ),
        _at(
            "esc",
            "esc",
            "AIO — 4x 5A ESC",
            "BlueJay EFM8BB21",
            "esc",
            "1S",
            ["M1-M4 A/B/C", "VBAT"],
            "Four tiny motor drivers that spin the brushless motors.",
            "BlueJay 48 kHz PWM, bidirectional DShot eRPM telemetry; 5 A continuous / 6 A burst per motor.",
            h=88.0,
        ),
        *_motor_nodes(
            "0802SE 19500KV",
            "1S 3-phase",
            "The {pos} motor spins {spin}.",
            "M{idx} {pos} {spin}: ~3 A at full throttle, tau ~18 ms.",
        ),
    ]
    edges = [
        _edge(
            "e_bat_esc",
            "bat",
            "esc",
            "BAT+",
            "VBAT",
            "power_vbat",
            "BT2.0 main power",
            "Shortest, thickest wires here — 1S is all about voltage drop.",
            14.0,
        ),
        _edge(
            "e_esc_fc",
            "esc",
            "fc",
            "VBAT",
            "VBAT",
            "power_vbat",
            "On-board VBAT + 5 V BEC",
            "Same PCB; shown separately for clarity.",
            0.5,
        ),
        _edge(
            "e_fc_esc",
            "fc",
            "esc",
            "DSHOT x4",
            "M1-M4",
            "signal_dshot",
            "Bidir DShot300",
            "Internal traces; eRPM telemetry returns on the same line.",
        ),
        _edge(
            "e_rx_fc",
            "rx",
            "fc",
            "SPI",
            "SPI RX",
            "bus_uart",
            "SPI ELRS (onboard)",
            "On-board SX1280 on its own SPI bus — no UART needed.",
        ),
        _edge(
            "e_cam_fc",
            "cam",
            "fc",
            "VID",
            "VID",
            "video_analog",
            "Camera video",
            "OSD chip overlays battery, timer, RSSI.",
        ),
        _edge(
            "e_fc_vtx",
            "fc",
            "vtx",
            "VID",
            "VIDEO IN",
            "video_analog",
            "Video + OSD",
            "SmartAudio lets you change channel/power from the radio.",
        ),
        _edge("e_fc_cam_pwr", "fc", "cam", "5V", "5V", "power_5v", "Camera 5 V", "From the AIO's 5 V boost/BEC.", 0.15),
        *_esc_motor_edges(
            "esc", 5.0, "Solder 3 motor wires; reverse direction in BLHeliSuite or with `set motor_direction`."
        ),
    ]
    steps = [
        _step(
            1,
            "Unbox & inspect",
            "Check that ducts, motors and the AIO arrived undamaged.",
            [
                "Spin each motor by hand — it should feel smooth with no grinding.",
                "Check the four motor plugs/wires are seated and not pinched under the canopy.",
                "Charge batteries to 4.35 V on HV mode only if the pack is labelled HV.",
            ],
            "All four motors spin freely; batteries read 4.30-4.35 V.",
            ["1S charger", "Multimeter"],
            "Never charge a standard 4.20 V LiPo in HV mode — it can swell or catch fire.",
        ),
        _step(
            2,
            "Connect to Betaflight Configurator",
            "Back up the stock diff before changing anything.",
            [
                "Plug in USB (no battery), open Configurator, Connect.",
                "CLI tab: type `diff all`, save the output to a file.",
                "Paste the AeroForge `tinywhoop_65_bf45.txt` diff, then `save`.",
            ],
            "Configurator shows the AEROFORGE profile and rate names.",
            ["USB-C cable", "Betaflight Configurator 10.10+"],
        ),
        _step(
            3,
            "Bind ExpressLRS",
            "Bind the SPI receiver to your radio with a binding phrase.",
            [
                "In Configurator > Receiver, set the binding phrase, or plug in a battery 3x to enter bind mode.",
                "Match packet rate: 500 Hz for indoor whoops.",
                "Check channel order AETR and that the sticks move the right bars.",
            ],
            "Moving roll right moves the roll bar right; arm switch on AUX1.",
            ["ELRS radio"],
        ),
        _step(
            4,
            "Motor direction & props",
            "Verify props-in rotation, then fit props.",
            [
                "Motors tab (props OFF, battery in): spin each motor at 5 %.",
                "Rear-right and front-left must spin CW, front-right and rear-left CCW (props-in).",
                "Fix directions in the ESC tool, then press tri-blade props on fully.",
            ],
            "Each prop's leading edge moves toward the outside of the duct at the front.",
            ["Prop tool"],
            "Remove props whenever you are in the Motors tab.",
        ),
        _step(
            5,
            "VTX & OSD",
            "Set a legal channel and low power for indoor flying.",
            [
                "Video Transmitter tab: pick a free channel, 25 mW.",
                "OSD tab: add battery voltage, flight timer, link quality.",
                "Point the 5.8 GHz antenna up and away from the carbon-free canopy.",
            ],
            "Goggles show a clean picture with OSD at 1 m and 20 m.",
            ["FPV goggles"],
        ),
        _step(
            6,
            "First flight",
            "Hover in angle mode, then try acro.",
            [
                "Arm on the ground in a clear room; expect ~43 % hover throttle on a fresh pack.",
                "Fly 2-3 minutes, land at 3.4 V under load.",
                "Switch to acro once hover is stable.",
            ],
            "Whoop holds a hover with minimal drift and no hot motors after landing.",
            ["Spare props"],
        ),
    ]
    patterns = [
        _pat(
            "Ducts trade speed for thrust and safety",
            "The duct lip recovers tip-vortex losses (+~15 % static thrust) but adds drag, so top speed stays ~13 m/s.",
            "Perfect indoors: bumps bounce off and props never touch furniture or people.",
        ),
        _pat(
            "1S is a voltage-sag game",
            "With one cell, connector and wire resistance are a large share of total resistance — BT2.0 and short leads matter.",
            "Hover throttle climbs ~8 % through a pack; the sim's SoC sag reproduces that drift.",
        ),
        _pat(
            "Ground effect is huge for whoops",
            "Within one prop diameter of the floor the duct + floor cushion boosts thrust up to ~35 %.",
            "Expect the whoop to 'float' on take-off and drop slightly as it climbs out.",
        ),
    ]
    resources = [
        _res("Betaflight 4.5 docs", "docs", BF_DOCS, "Official Betaflight wiki: CLI, tuning, filters."),
        _res("ExpressLRS getting started", "guide", ELRS_START, "Binding, packet rates and SPI receiver setup."),
        _res(
            "BETAFPV Meteor65 product line",
            "parts",
            "https://betafpv.com/collections/meteor65",
            "Reference airframe this class is modelled on.",
        ),
        _res(
            "Oscar Liang — tiny whoop guide",
            "guide",
            "https://oscarliang.com/?s=tiny+whoop",
            "Building, tuning and flying 65 mm whoops.",
        ),
        _res("Betaflight board configs", "firmware", BF_CONFIGS, "Unified target configs including BETAFPVF4SX1280."),
    ]
    pcb = _bf_pcb(
        board_name="F4 1S 5A AIO (SX1280 ELRS) v2.1",
        size_mm=29.0,
        hole_spacing_mm=25.5,
        hole_d_mm=1.6,
        mounting_label="25.5x25.5mm whoop",
        layers=6,
        copper_oz=1.0,
        summary="Six-layer whoop AIO: STM32F411 flight controller, BMI270 gyro, SX1280 ExpressLRS radio, analog OSD/VTX and four 5 A BlueJay ESCs on a single 29 mm board.",
        notes=[
            "BMI270 sits on SPI1 at the board centre; SX1280 on SPI2 with its own TCXO.",
            "Each motor: EFM8BB21 ESC MCU + three dual-N FET half-bridges along the board edge.",
            "VBAT copper pours are on inner layers 2/5 to keep the 1S path resistance under 5 mOhm.",
            "Motor pads are 3-in-a-row at each corner: any two wires swapped reverses rotation.",
        ],
        mcu="STM32F411CEU6 (100 MHz Cortex-M4F)",
        gyro="BMI270",
        esc_amps=5.0,
        esc_mcu="EFM8BB21",
        uart_pads=[
            ("5V", "5V_BEC", "5 V camera/accessory output"),
            ("VID", "CAM_VID", "Camera video input"),
            ("TX1", "UART1_TX", "Spare UART1 TX (MSP / GPS)"),
            ("RX1", "UART1_RX", "Spare UART1 RX"),
        ],
        extra_ics=[
            (
                "U3",
                "SX1280",
                "SPI_RX",
                0.30,
                0.50,
                3.0,
                "SX1280 2.4 GHz LoRa/FLRC transceiver — onboard ExpressLRS receiver",
            ),
            ("U4", "AT7456E", "OSD_SPI", 0.70, 0.50, 3.0, "AT7456E analog OSD overlay chip"),
            ("U5", "Flash", "SPI_FLASH", 0.50, 0.76, 2.2, "8 MB blackbox flash"),
        ],
        open_source_url=BF_CONFIGS,
    )
    cli = dict(
        mcu_line="STM32F411 (S411)",
        board_name="BETAFPVF4SX1280",
        manufacturer_id="BEFH",
        features=["RX_SPI", "TELEMETRY", "OSD", "AIRMODE"],
        serial=["serial 20 1 115200 57600 0 115200", "serial 1 2048 115200 57600 0 115200"],
        aux=STD_AUX,
        master=[
            "set rx_spi_protocol = EXPRESSLRS",
            "set expresslrs_domain = ISM2400",
            "set expresslrs_rate_index = 1",
            "set motor_pwm_protocol = DSHOT300",
            "set motor_poles = 14",
            "set motor_idle = 550",
            "set vbat_max_cell_voltage = 435",
            "set small_angle = 180",
            "set vcd_video_system = NTSC",
            "set vtx_power = 1",
            "set osd_vbat_pos = 2401",
            "set osd_link_quality_pos = 2081",
        ],
        profile_extra=["set dyn_idle_min_rpm = 50", "set iterm_relax_cutoff = 12", "set simplified_pids_mode = OFF"],
        rate_extra=["set throttle_limit_type = OFF"],
    )
    spec = DroneSpec(
        id="tinywhoop_65",
        name="TinyWhoop 65",
        tagline="Meteor65-class 1S brushless whoop for indoor flying",
        category="tinywhoop",
        difficulty="beginner",
        price_usd=110.0,
        auw_g=31.0,
        wheelbase_mm=65.0,
        prop_size_label="31 mm tri-blade (ducted)",
        description="A 31 g ducted 1S brushless whoop with an all-in-one F4 board, onboard SPI ExpressLRS, 0802 19500KV motors and an analog C03 camera. Safe enough for the living room, agile enough for gaps under the sofa.",
        flight_feel_summary="Snappy and bouncy with strong ground effect and ~43 % hover. Ducts make it slow down quickly; propwash wobble in tight turns.",
        visual_accent="#ff4f9a",
        radar_scores={
            "speed": 30,
            "agility": 72,
            "stability": 62,
            "efficiency": 40,
            "cost_value": 85,
            "simplicity": 92,
        },
        physics=phys,
        default_pid=pid,
        default_rates=rates,
        bom=bom,
        wiring_nodes=nodes,
        wiring_edges=edges,
        pcb=pcb,
        assembly_steps=steps,
        patterns=patterns,
        resources=resources,
        firmware_filename="tinywhoop_65_bf45.txt",
        firmware_language="cli",
    )
    return spec, cli


# ---------------------------------------------------------------------------
# 3. Cinewhoop 3" — CineLog30-class 4S ducted HD cinewhoop
# ---------------------------------------------------------------------------


def _cinewhoop() -> tuple[DroneSpec, dict]:
    phys = _physics(
        mass_kg=0.255,
        twr=4.8,
        wheelbase_mm=127.0,
        prop_diam_in=3.0,
        prop_pitch_in=1.8,
        motor_kv=3800.0,
        cells=4,
        capacity_mah=850.0,
        internal_r_ohm=0.06,
        load_factor=0.62,
        idle_frac=0.10,
        motor_tau_s=0.028,
        motor_mass_frac=0.18,
        max_speed_ms=24.0,
        flight_time_min=5.0,
        cq_ct=0.13,
        ducted=True,
        ground_effect_strength=1.2,
        propwash_sensitivity=0.65,
        camera_tilt_deg=10.0,
        gyro_noise_dps=1.4,
        motor_efficiency=0.70,
        angular_drag_coeffs=[0.0008, 0.0006, 0.0008],
    )
    pid = _pid(
        (52, 95, 46, 80),
        (56, 100, 50, 85),
        (50, 90, 0, 80),
        angle_gain=5.5,
        angle_limit_deg=50.0,
        d_lpf_hz=100.0,
        tpa_rate=0.45,
        tpa_breakpoint=0.55,
    )
    rates = _rates([170.0, 170.0, 150.0], [560.0, 560.0, 420.0], [0.35, 0.35, 0.30])
    bom = [
        _bom(
            "frame",
            "frame",
            'CineLog30-class 3" ducted frame',
            "127 mm, 3 mm carbon base, PC ducts, TPU bumpers, hardware",
            1,
            34.99,
            64.0,
            "Rigid carbon core with full ducts — props are shielded for close-proximity cinematic shots.",
            GETFPV + "cinelog30+frame",
        ),
        _bom(
            "aio",
            "fc",
            "F722 AIO 35A (AM32)",
            "STM32F722, ICM-42688-P, 4x 35 A AM32 ESC, 20x20 mm, 10 V BEC",
            1,
            49.99,
            7.0,
            "Flight controller and four ESCs on one board — simpler wiring in a cramped duct frame.",
            GETFPV + "f722+aio+35a",
        ),
        _bom(
            "motor",
            "motor",
            "1404 3800KV brushless",
            "14x4 mm stator, 1.5 mm shaft, 4S, 9.8 g",
            4,
            14.99,
            9.8,
            "Torquey enough to spin 5-blade ducted props smoothly at low RPM.",
            GETFPV + "1404+3800kv",
        ),
        _bom(
            "prop",
            "prop",
            '3" 5-blade ducted prop',
            "76 mm, 3x1.8x5, 1.5 mm shaft (T-mount)",
            4,
            0.60,
            1.6,
            "Five blades load the small disc evenly — more thrust per diameter, less jello.",
            GETFPV + "3+inch+5+blade+prop",
        ),
        _bom(
            "rx",
            "rx",
            "ExpressLRS 2.4 GHz nano RX",
            "EP2-class, 0.4 g + T-antenna, CRSF 420k baud",
            1,
            11.99,
            0.8,
            "Tiny long-range control link; telemetry back to the radio.",
            "https://www.expresslrs.org/hardware/receiver-selection/",
        ),
        _bom(
            "vtx",
            "vtx_cam",
            "Walksnail Avatar HD Mini kit",
            "1080p/60, 22 ms latency, 1S-6S input (O3 alternative)",
            1,
            59.99,
            9.5,
            "Digital HD video link; DJI O3 also fits if you accept +27 g.",
            GETFPV + "walksnail+avatar+mini",
        ),
        _bom(
            "actioncam",
            "vtx_cam",
            "Naked action cam (4K)",
            "RunCam Thumb 2 / naked GoPro class, 4K/60, gyroflow-ready",
            1,
            49.99,
            18.0,
            "Records stabilised 4K — the whole point of a cinewhoop.",
            GETFPV + "naked+action+camera",
        ),
        _bom(
            "battery",
            "battery",
            "4S 850 mAh 100C LiPo",
            "14.8 V, XT30, 100 g",
            1,
            22.99,
            100.0,
            "Big enough for ~5 min of cruise with a camera on board.",
            PYRO + "4s+850mah",
        ),
        _bom(
            "misc",
            "misc",
            "Mounts, cap & hardware",
            "TPU cam mount, 470 uF 35 V cap, XT30 pigtail, straps, screws",
            1,
            6.00,
            10.1,
            "Low-ESR cap is mandatory: 5-blade props on 4S create big voltage spikes.",
            DK + "470uF+35V+low+ESR",
        ),
    ]
    nodes = [
        _at(
            "bat",
            "bat",
            "4S 850 mAh LiPo",
            "14.8 V · XT30",
            "power",
            "13.2-16.8 V",
            ["BAT+", "BAT-"],
            "The battery feeding the whole quad.",
            "~60 mOhm pack IR, ~38 A full-throttle peak, ~9 A cruise.",
        ),
        _at(
            "cap",
            "cap",
            "470 uF 35 V",
            "Low-ESR cap",
            "misc",
            "35 V",
            ["+", "-"],
            "Shock absorber for the power wires.",
            "Absorbs ESC regenerative spikes during braking; solder at the AIO pads.",
        ),
        _at(
            "rx",
            "rx",
            "ELRS 2.4 GHz RX",
            "CRSF · UART1",
            "rx",
            "5 V",
            ["TX", "RX", "5V", "GND"],
            "Receives your stick commands.",
            "CRSF 420 kbaud, 250 Hz packet rate, telemetry with LQ/RSSI.",
        ),
        _at(
            "vtx",
            "vtx",
            "Walksnail Avatar Mini",
            "1080p HD · MSP OSD",
            "vtx",
            "VBAT (1S-6S)",
            ["TX", "RX", "VBAT", "GND"],
            "The HD video link to your goggles.",
            "MSP DisplayPort OSD over UART2; set osd_displayport_device = MSP.",
        ),
        _at(
            "fc",
            "fc",
            "F722 AIO — FC",
            "STM32F722 · ICM-42688-P",
            "mcu",
            "3.3 V",
            ["UART1", "UART2", "DSHOT x4", "10V", "5V"],
            "The flight controller section of the AIO board.",
            "8 kHz gyro / 4 kHz PID, RPM filtering, 10 V BEC for HD video.",
            h=88.0,
        ),
        _at(
            "esc",
            "esc",
            "AIO — 4x 35A ESC",
            "AM32 · AT32F421",
            "esc",
            "4S",
            ["M1-M4 A/B/C", "VBAT"],
            "Four motor drivers on the same board.",
            "AM32 firmware, 48 kHz PWM, bidirectional DShot, variable PWM for smooth low-RPM cinematic flight.",
            h=88.0,
        ),
        _at(
            "aux2",
            "actioncam",
            "Naked Action Cam",
            "4K · gyroflow",
            "misc",
            "5 V",
            ["5V", "GND"],
            "Records the cinematic footage.",
            "Powered from the FC 5 V BEC (2 A); soft-mounted on TPU to keep jello out.",
        ),
        *_motor_nodes(
            "1404 3800KV",
            "4S 3-phase",
            "The {pos} motor spins {spin} inside its duct.",
            "M{idx} {pos} {spin}: ~9 A peak, tau ~28 ms with heavy 5-blade prop.",
        ),
    ]
    edges = [
        _edge(
            "e_bat_esc",
            "bat",
            "esc",
            "BAT+",
            "VBAT",
            "power_vbat",
            "XT30 main power",
            "16 AWG leads, shortest possible.",
            38.0,
        ),
        _edge("e_bat_cap", "bat", "cap", "BAT+", "+", "power_vbat", "Spike filter", "Cap leads under 2 cm."),
        _edge(
            "e_esc_fc",
            "esc",
            "fc",
            "VBAT",
            "VBAT",
            "power_vbat",
            "On-board VBAT + BECs",
            "AIO internal: current sensor + 5 V/10 V BECs.",
            3.0,
        ),
        _edge(
            "e_fc_esc",
            "fc",
            "esc",
            "DSHOT x4",
            "M1-M4",
            "signal_dshot",
            "Bidir DShot600",
            "eRPM telemetry drives 3-harmonic RPM filter.",
        ),
        _edge(
            "e_rx_fc",
            "rx",
            "fc",
            "TX/RX",
            "UART1",
            "bus_uart",
            "CRSF 420k",
            "RX TX -> FC RX1, RX RX -> FC TX1 (crossed).",
        ),
        _edge("e_fc_rx_pwr", "fc", "rx", "5V", "5V", "power_5v", "RX 5 V", "ELRS RX draws ~60 mA.", 0.1),
        _edge(
            "e_fc_vtx",
            "fc",
            "vtx",
            "UART2",
            "TX/RX",
            "bus_uart",
            "MSP DisplayPort",
            "OSD text sent over UART to the HD system.",
        ),
        _edge(
            "e_bat_vtx",
            "esc",
            "vtx",
            "VBAT",
            "VBAT",
            "power_vbat",
            "VTX power (VBAT)",
            "Avatar Mini accepts 1S-6S directly.",
            1.0,
        ),
        _edge(
            "e_fc_cam",
            "fc",
            "actioncam",
            "5V",
            "5V",
            "power_5v",
            "Action cam 5 V",
            "Saves carrying a GoPro battery (-25 g).",
            2.0,
        ),
        *_esc_motor_edges("esc", 35.0, "Tin pads first; keep motor wires short inside the ducts."),
    ]
    steps = [
        _step(
            1,
            "Frame & ducts",
            "Assemble the carbon base, duct ring and standoffs.",
            [
                "Use blue thread-lock on motor screws only (never on plastic).",
                "Check the screws do not touch motor windings: max 1.5 mm protrusion.",
                "Fit TPU bumpers so ducts take impacts, not props.",
            ],
            "Each motor bell spins freely without touching a screw tip.",
            ["1.5/2.0 mm hex drivers", "Thread-lock"],
        ),
        _step(
            2,
            "Mount the AIO & power",
            "Soft-mount the AIO on 20x20 grommets and solder the XT30 + cap.",
            [
                "Arrow on the AIO faces forward.",
                "Solder XT30 pigtail and 470 uF cap directly to the BAT pads.",
                "Smoke-stopper on first power-up.",
            ],
            "Smoke-stopper LED stays dim; Configurator shows ~16.5 V on a full pack.",
            ["Soldering iron (400 C, big tip)", "Smoke stopper"],
            "Reverse polarity on the XT30 instantly destroys a 4S AIO. Check red = + twice.",
        ),
        _step(
            3,
            "Motors",
            "Solder the 3 motor wires per corner, trim to length.",
            [
                "Leave 5 mm slack for duct flex.",
                "Pre-tin wires and pads for clean, fast joints.",
                "Confirm directions with props off in the Motors tab.",
            ],
            "All four motors spin the props-in direction at 5 %.",
            ["Soldering iron", "Flux"],
        ),
        _step(
            4,
            "Receiver & HD video",
            "Wire ELRS on UART1 and Walksnail on UART2.",
            [
                "RX TX -> R1, RX RX -> T1.",
                "Walksnail: TX -> R2, RX -> T2, power from VBAT pad.",
                "Ports tab: UART1 Serial RX; UART2 MSP + DisplayPort.",
            ],
            "Receiver tab shows live sticks; OSD visible in goggles.",
            ["Goggles", "ELRS radio"],
        ),
        _step(
            5,
            "Action cam & balance",
            "Soft-mount the naked cam and check CG.",
            [
                "TPU mount with 10 deg uptilt relative to the FPV camera.",
                "Place the battery so CG sits at the frame centre.",
                "Enable gyro data logging on the action cam.",
            ],
            "Quad balances on two fingers under the frame centre.",
            ["TPU mount", "Zip ties"],
        ),
        _step(
            6,
            "Paste tune & test hover",
            "Apply the AeroForge CLI diff and hover-test.",
            [
                "Paste cinewhoop_3_bf45.txt into CLI and save.",
                "Hover 30 s, land, touch-check motors for heat.",
                "Record a blackbox log and check propwash.",
            ],
            "Motors warm, not hot; footage free of jello.",
            ["Betaflight Configurator"],
        ),
    ]
    patterns = [
        _pat(
            "Propwash is the cinewhoop's enemy",
            "Descending through its own turbulent ducted wake shakes the quad; higher D and RPM filtering tame it.",
            "Smooth descents = usable footage. The sim's propwash_sensitivity (0.65) models this.",
        ),
        _pat(
            "Ducts + 5 blades = thrust in a small disc",
            "Ducted 5-blade props give more static thrust per diameter but cost efficiency at speed.",
            "Great for slow, close-proximity shots; poor for long cruising flights.",
        ),
        _pat(
            "Powering the action cam from the BEC saves 25 g",
            "A naked camera on the FC's 5 V rail removes its internal battery.",
            "Every 25 g saved on a 255 g quad is ~10 % more flight time.",
        ),
    ]
    resources = [
        _res("Betaflight 4.5 tuning guide", "docs", BF_DOCS, "PID tuning, filters and propwash handling."),
        _res(
            "Walksnail Avatar setup",
            "guide",
            "https://oscarliang.com/?s=walksnail+avatar",
            "Oscar Liang's HD system setup guides.",
        ),
        _res(
            "AM32 ESC firmware",
            "firmware",
            "https://github.com/am32-firmware/AM32",
            "Open-source ESC firmware used on the AIO.",
        ),
        _res(
            "Gyroflow stabilisation", "guide", "https://gyroflow.xyz/", "Use gyro data for buttery cinematic footage."
        ),
        _res("ExpressLRS receiver wiring", "guide", ELRS_START, "UART wiring and CRSF setup."),
    ]
    pcb = _bf_pcb(
        board_name="F722 AIO 35A HD v1.3",
        size_mm=26.0,
        hole_spacing_mm=20.0,
        hole_d_mm=2.2,
        mounting_label="20x20mm",
        layers=8,
        copper_oz=2.0,
        summary="Eight-layer 2 oz AIO: STM32F722 + ICM-42688-P with four 35 A AM32 ESCs (AT32F421 + dual-N FET half-bridges), 5 V/10 V BECs for HD video and action cam.",
        notes=[
            "Gyro is isolated from the FET thermal mass by a slotted ground pour.",
            "10 V BEC (2 A) for HD video, 5 V BEC (2 A) for RX + action cam.",
            "Current sensor shunt on the BAT- return feeds mAh consumption.",
            "Motor pads at the board corners match ducted frames' short wire runs.",
        ],
        mcu="STM32F722RET6 (216 MHz Cortex-M7)",
        gyro="ICM-42688-P",
        esc_amps=35.0,
        esc_mcu="AT32F421",
        uart_pads=[
            ("T1", "UART1_TX", "UART1 TX -> ELRS RX"),
            ("R1", "UART1_RX", "UART1 RX <- ELRS TX"),
            ("T2", "UART2_TX", "UART2 TX -> Walksnail RX"),
            ("R2", "UART2_RX", "UART2 RX <- Walksnail TX"),
        ],
        extra_ics=[
            ("U3", "5V BEC", "5V_BEC", 0.30, 0.50, 2.6, "5 V 2 A synchronous buck"),
            ("U4", "10V BEC", "10V_BEC", 0.70, 0.50, 2.6, "10 V 2 A buck for HD video"),
            ("U5", "Flash", "SPI_FLASH", 0.50, 0.76, 2.2, "16 MB blackbox flash"),
        ],
        open_source_url=BF_CONFIGS,
    )
    cli = dict(
        mcu_line="STM32F7X2 (S7X2)",
        board_name="IFLIGHT_BLITZ_F7_AIO",
        manufacturer_id="IFRC",
        features=["TELEMETRY", "OSD", "AIRMODE"],
        serial=[
            "serial 20 1 115200 57600 0 115200",
            "serial 0 64 115200 57600 0 115200",
            "serial 1 131073 115200 57600 0 115200",
        ],
        aux=STD_AUX,
        master=[
            "set serialrx_provider = CRSF",
            "set motor_poles = 12",
            "set motor_idle = 450",
            "set osd_displayport_device = MSP",
            "set displayport_msp_serial = 1",
            "set vcd_video_system = HD",
            "set small_angle = 180",
            "set pinio_box = 40,255,255,255",
        ],
        profile_extra=[
            "set dyn_idle_min_rpm = 30",
            "set iterm_relax_cutoff = 10",
            "set feedforward_smooth_factor = 45",
            "set simplified_pids_mode = OFF",
        ],
        rate_extra=["set throttle_limit_type = SCALE", "set throttle_limit_percent = 90"],
    )
    spec = DroneSpec(
        id="cinewhoop_3",
        name='CineLog 3" Cinewhoop',
        tagline="CineLog30-class 4S ducted HD camera platform",
        category="cinewhoop",
        difficulty="intermediate",
        price_usd=290.0,
        auw_g=255.0,
        wheelbase_mm=127.0,
        prop_size_label='3" 5-blade (ducted)',
        description="A 255 g, 4S, fully ducted 3-inch cinewhoop with an F722 35 A AIO, 1404 3800KV motors, Walksnail HD video and a naked 4K action camera — built for buttery proximity shots through buildings and crowds.",
        flight_feel_summary="Heavy, planted and smooth with moderate ~37 % hover. Strong propwash when descending through its own wake; rewards gentle, cinematic stick work.",
        visual_accent="#f6a609",
        radar_scores={
            "speed": 45,
            "agility": 52,
            "stability": 80,
            "efficiency": 46,
            "cost_value": 62,
            "simplicity": 66,
        },
        physics=phys,
        default_pid=pid,
        default_rates=rates,
        bom=bom,
        wiring_nodes=nodes,
        wiring_edges=edges,
        pcb=pcb,
        assembly_steps=steps,
        patterns=patterns,
        resources=resources,
        firmware_filename="cinewhoop_3_bf45.txt",
        firmware_language="cli",
    )
    return spec, cli


# ---------------------------------------------------------------------------
# 4. Toothpick 3.5" — Crux35-class sub-250 g freestyle
# ---------------------------------------------------------------------------


def _toothpick() -> tuple[DroneSpec, dict]:
    phys = _physics(
        mass_kg=0.178,
        twr=7.5,
        wheelbase_mm=150.0,
        prop_diam_in=3.5,
        prop_pitch_in=2.0,
        motor_kv=3500.0,
        cells=4,
        capacity_mah=650.0,
        internal_r_ohm=0.075,
        load_factor=0.66,
        idle_frac=0.10,
        motor_tau_s=0.022,
        motor_mass_frac=0.25,
        max_speed_ms=33.0,
        flight_time_min=5.5,
        cq_ct=0.10,
        ducted=False,
        ground_effect_strength=1.0,
        propwash_sensitivity=0.40,
        camera_tilt_deg=25.0,
        gyro_noise_dps=1.3,
        motor_efficiency=0.74,
        angular_drag_coeffs=[0.0005, 0.0004, 0.0005],
    )
    pid = _pid(
        (45, 80, 38, 110),
        (48, 84, 42, 115),
        (45, 80, 0, 110),
        angle_gain=5.0,
        angle_limit_deg=55.0,
        d_lpf_hz=110.0,
        tpa_rate=0.40,
        tpa_breakpoint=0.60,
    )
    rates = _rates([200.0, 200.0, 180.0], [720.0, 720.0, 560.0], [0.50, 0.50, 0.40])
    bom = [
        _bom(
            "frame",
            "frame",
            'Crux35-class 3.5" toothpick frame',
            "150 mm, 2.5 mm unibody arms, canopy, hardware",
            1,
            24.99,
            30.0,
            "Ultralight unibody: the low mass is where the 7.5:1 thrust-to-weight comes from.",
            GETFPV + "crux35+frame",
        ),
        _bom(
            "aio",
            "fc",
            "F411 AIO 20A (SPI ELRS)",
            "STM32F411, ICM-42688-P, SX1280 ELRS, 4x 20 A BlueJay, 25.5 mm",
            1,
            44.99,
            5.8,
            "FC + ESC + receiver on a 5.8 g board — the toothpick recipe.",
            GETFPV + "f411+aio+20a+elrs",
        ),
        _bom(
            "motor",
            "motor",
            "1404 3500KV brushless",
            "14x4 mm stator, 1.5 mm shaft, 4S, 9.6 g",
            4,
            13.99,
            9.6,
            'High-KV 1404s rev a 3.5" prop past 38k RPM.',
            GETFPV + "1404+3500kv",
        ),
        _bom(
            "prop",
            "prop",
            '3.5" tri-blade prop',
            "3.5x2.0x3, 1.5 mm T-mount",
            4,
            0.70,
            1.9,
            "Light tri-blades for crisp throttle response.",
            GETFPV + "3.5+inch+tri+blade+prop",
        ),
        _bom(
            "cam",
            "vtx_cam",
            "Caddx Ratel 2 Lite",
            '1200TVL, 1/1.8" Starlight, 19x19 mm, 5.9 g',
            1,
            25.99,
            5.9,
            "Excellent low-light analog camera at micro weight.",
            GETFPV + "caddx+ratel+2+lite",
        ),
        _bom(
            "vtx",
            "vtx_cam",
            "400 mW analog VTX",
            "OpenVTX-class, 5.8 GHz, SmartAudio, 20x20",
            1,
            19.99,
            3.1,
            "Analog video transmitter with power switching from the radio.",
            GETFPV + "400mw+vtx",
        ),
        _bom(
            "battery",
            "battery",
            "4S 650 mAh 95C LiPo",
            "14.8 V, XT30, 82 g",
            1,
            19.99,
            82.0,
            "Keeps the build under 250 g ready-to-fly.",
            PYRO + "4s+650mah",
        ),
        _bom(
            "misc",
            "misc",
            "Antennas, cap & hardware",
            "Lollipop antenna, 330 uF cap, XT30, strap, screws",
            1,
            6.00,
            5.2,
            "Small parts with a big weight sum on a sub-250 build.",
            GETFPV + "xt30+pigtail",
        ),
    ]
    nodes = [
        _at(
            "bat",
            "bat",
            "4S 650 mAh",
            "14.8 V · XT30",
            "power",
            "13.2-16.8 V",
            ["BAT+", "BAT-"],
            "Battery — 46 % of the quad's weight.",
            "~75 mOhm IR, ~60 A peak punch; sag limits sustained full throttle.",
        ),
        _at(
            "cap",
            "cap",
            "330 uF 35 V",
            "Low-ESR cap",
            "misc",
            "35 V",
            ["+", "-"],
            "Smooths electrical noise.",
            "Reduces gyro noise floor by damping ESC switching ripple.",
        ),
        _at(
            "rx",
            "rx",
            "ELRS 2.4 GHz",
            "SX1280 on SPI",
            "rx",
            "3.3 V",
            ["SPI", "ANT"],
            "Receiver built into the AIO.",
            "SPI ExpressLRS up to 500 Hz; no UART needed.",
        ),
        _at(
            "vtx",
            "vtx",
            "400 mW VTX",
            "5.8 GHz analog",
            "vtx",
            "5 V",
            ["VID IN", "SA", "5V"],
            "Sends video to the goggles.",
            "SmartAudio on UART TX; 400 mW for outdoor freestyle.",
        ),
        _at(
            "cam",
            "cam",
            "Ratel 2 Lite",
            "1200TVL analog",
            "vtx",
            "5 V",
            ["VID", "5V", "GND"],
            "The pilot's eye.",
            "25 deg uptilt for ~30 km/h cruise.",
        ),
        _at(
            "fc",
            "fc",
            "F411 AIO — FC",
            "STM32F411 · ICM-42688-P",
            "mcu",
            "3.3 V",
            ["DSHOT x4", "SPI RX", "VID", "UART2"],
            "The flight controller part of the AIO.",
            "8 kHz gyro / 4 kHz PID on the F411's 100 MHz core — at its limit with RPM filters.",
            h=88.0,
        ),
        _at(
            "esc",
            "esc",
            "AIO — 4x 20A ESC",
            "BlueJay EFM8BB21",
            "esc",
            "4S",
            ["M1-M4 A/B/C", "VBAT"],
            "Motor drivers on the same board.",
            "BlueJay 48 kHz, bidirectional DShot300.",
            h=88.0,
        ),
        *_motor_nodes(
            "1404 3500KV", "4S 3-phase", "The {pos} motor spins {spin}.", "M{idx} {pos} {spin}: ~14 A peak, tau ~22 ms."
        ),
    ]
    edges = [
        _edge(
            "e_bat_esc",
            "bat",
            "esc",
            "BAT+",
            "VBAT",
            "power_vbat",
            "XT30 main power",
            "18 AWG is enough at this weight.",
            60.0,
        ),
        _edge("e_bat_cap", "bat", "cap", "BAT+", "+", "power_vbat", "Spike filter", "Solder at the AIO pads."),
        _edge("e_esc_fc", "esc", "fc", "VBAT", "VBAT", "power_vbat", "On-board VBAT + 5 V BEC", "AIO internal.", 1.0),
        _edge(
            "e_fc_esc",
            "fc",
            "esc",
            "DSHOT x4",
            "M1-M4",
            "signal_dshot",
            "Bidir DShot300",
            "eRPM telemetry for RPM filtering.",
        ),
        _edge("e_rx_fc", "rx", "fc", "SPI", "SPI RX", "bus_uart", "SPI ELRS (onboard)", "No UART consumed."),
        _edge("e_cam_fc", "cam", "fc", "VID", "VID", "video_analog", "Camera video", "OSD overlay on the AIO."),
        _edge(
            "e_fc_vtx",
            "fc",
            "vtx",
            "VID",
            "VID IN",
            "video_analog",
            "Video + OSD",
            "Keep video wires away from motor wires.",
        ),
        _edge(
            "e_fc_vtx_sa",
            "fc",
            "vtx",
            "UART2 TX",
            "SA",
            "bus_uart",
            "SmartAudio",
            "Change VTX channel/power from the radio.",
        ),
        _edge("e_fc_cam_pwr", "fc", "cam", "5V", "5V", "power_5v", "Camera 5 V", "From the 5 V BEC.", 0.2),
        *_esc_motor_edges("esc", 20.0, "Short motor leads; secure along the thin arms with heat-shrink."),
    ]
    steps = [
        _step(
            1,
            "Weigh everything first",
            "Sub-250 g is a design constraint — weigh each part as you build.",
            [
                "Weigh frame, AIO, motors, props, camera, VTX and battery.",
                "Target ~96 g dry weight + 82 g battery.",
                "Swap to lighter screws/antenna if over budget.",
            ],
            "Scale reads <= 178 g ready to fly.",
            ["0.1 g scale"],
        ),
        _step(
            2,
            "Motors on the unibody",
            "Mount 1404s with correct screw length.",
            [
                "Use M2x5 screws on 2.5 mm arms (max 1.5 mm into the stator).",
                "Route wires along the arm, heat-shrink in place.",
            ],
            "Motors spin freely, screws clear the windings.",
            ["1.5 mm hex", "Heat-shrink"],
        ),
        _step(
            3,
            "AIO, cap & XT30",
            "Soft-mount the AIO and solder power.",
            [
                "Arrow forward; 25.5 mm whoop pattern grommets.",
                "Solder XT30 + 330 uF cap on the BAT pads.",
                "Smoke stopper on first plug-in.",
            ],
            "Configurator shows correct voltage and arrow-forward orientation.",
            ["Soldering iron", "Smoke stopper"],
            "4S packs can deliver >60 A — a solder bridge across BAT pads will burn the board and the pack.",
        ),
        _step(
            4,
            "Camera & VTX",
            "Wire video, SmartAudio and mount the camera.",
            [
                "Camera VID -> AIO VID IN, VTX VID -> AIO VID OUT.",
                "VTX SmartAudio -> TX2.",
                "Set 25 deg camera uptilt.",
            ],
            "Goggles show OSD; VTX power changes from the radio.",
            ["Goggles"],
        ),
        _step(
            5,
            "Configure & tune",
            "Paste the AeroForge diff, bind ELRS, check motor direction.",
            [
                "Paste toothpick_35_bf45.txt into CLI.",
                "Bind ELRS (SPI) with your binding phrase.",
                "Props-off motor direction check (props-in).",
            ],
            "All sticks map correctly; motors spin the right way.",
            ["Betaflight Configurator", "ELRS radio"],
            "Always remove props on the bench.",
        ),
        _step(
            6,
            "First pack",
            "Hover, then line-of-sight-free freestyle.",
            [
                "Expect ~27 % hover throttle — the quad will jump on arm-up if you punch.",
                "Land at 3.5 V/cell to protect the small pack.",
            ],
            "Motors warm, not hot; no oscillations on punch-outs.",
            ["Spare props"],
        ),
    ]
    patterns = [
        _pat(
            "Sub-250 g changes the rules",
            "Below 250 g many countries relax registration — but you only get there by counting every 0.5 g.",
            "Battery is ~46 % of AUW: pack choice dominates both legality and flight time.",
        ),
        _pat(
            "TWR 7.5 = throttle resolution matters",
            "Hover sits near 27 % throttle, so small stick movements make big altitude changes.",
            "Use throttle expo or a mid-curve for smooth hovers; the sim reproduces this sensitivity.",
        ),
        _pat(
            "F411 is at its limit",
            "Two-core-less 100 MHz F411 runs 4 kHz PID + RPM filters at ~70 % CPU load.",
            "That's why serious 5\" builds use F722/H743 — headroom for 8 kHz and more features.",
        ),
    ]
    resources = [
        _res("Betaflight 4.5 docs", "docs", BF_DOCS, "CLI, filters, RPM filtering."),
        _res(
            "Oscar Liang — toothpick builds",
            "guide",
            "https://oscarliang.com/?s=toothpick",
            "Toothpick drone guides and part picks.",
        ),
        _res(
            "BlueJay ESC firmware",
            "firmware",
            "https://github.com/bird-sanctuary/bluejay",
            "Open-source BLHeli_S successor with bidirectional DShot.",
        ),
        _res("ExpressLRS SPI receivers", "guide", ELRS_START, "Binding and configuring SPI ELRS."),
        _res("Betaflight Blackbox Explorer", "firmware", BLACKBOX_VIEWER, "Analyse logs from the onboard flash."),
    ]
    pcb = _bf_pcb(
        board_name="F411 AIO 20A ELRS v1.1",
        size_mm=29.0,
        hole_spacing_mm=25.5,
        hole_d_mm=1.6,
        mounting_label="25.5x25.5mm whoop",
        layers=6,
        copper_oz=2.0,
        summary="Six-layer 2 oz toothpick AIO: STM32F411, ICM-42688-P, onboard SX1280 ExpressLRS, AT7456E OSD and four 20 A BlueJay ESCs.",
        notes=[
            "Onboard SX1280 uses a u.FL antenna connector — keep the antenna clear of carbon arms.",
            "20 A per channel via dual-N FET half-bridges; 2 oz copper keeps the board under 70 C at 4S punch-outs.",
            "5 V 2 A BEC powers camera and VTX.",
            "SmartAudio on UART2 TX controls the VTX.",
        ],
        mcu="STM32F411CEU6 (100 MHz Cortex-M4F)",
        gyro="ICM-42688-P",
        esc_amps=20.0,
        esc_mcu="EFM8BB21",
        uart_pads=[
            ("5V", "5V_BEC", "5 V camera/VTX supply"),
            ("VID", "CAM_VID", "Camera video in"),
            ("TX2", "UART2_TX", "SmartAudio -> VTX"),
            ("VTX", "VTX_VID", "Video out to VTX"),
        ],
        extra_ics=[
            ("U3", "SX1280", "SPI_RX", 0.30, 0.50, 3.0, "SX1280 onboard ExpressLRS 2.4 GHz"),
            ("U4", "AT7456E", "OSD_SPI", 0.70, 0.50, 3.0, "Analog OSD chip"),
            ("U5", "Flash", "SPI_FLASH", 0.50, 0.76, 2.2, "8 MB blackbox flash"),
        ],
        open_source_url=BF_CONFIGS,
    )
    cli = dict(
        mcu_line="STM32F411 (S411)",
        board_name="CRAZYBEEF4SX1280",
        manufacturer_id="HAMO",
        features=["RX_SPI", "TELEMETRY", "OSD", "AIRMODE"],
        serial=["serial 20 1 115200 57600 0 115200", "serial 1 2048 115200 57600 0 115200"],
        aux=STD_AUX,
        master=[
            "set rx_spi_protocol = EXPRESSLRS",
            "set expresslrs_domain = ISM2400",
            "set expresslrs_rate_index = 1",
            "set motor_pwm_protocol = DSHOT300",
            "set motor_poles = 12",
            "set motor_idle = 500",
            "set small_angle = 180",
            "set vcd_video_system = NTSC",
            "set vtx_power = 3",
        ],
        profile_extra=["set dyn_idle_min_rpm = 35", "set iterm_relax_cutoff = 15", "set simplified_pids_mode = OFF"],
        rate_extra=["set throttle_limit_type = OFF", "set thr_expo = 25"],
    )
    spec = DroneSpec(
        id="toothpick_35",
        name='Crux 3.5" Toothpick',
        tagline="Crux35-class sub-250 g 4S freestyle",
        category="toothpick",
        difficulty="intermediate",
        price_usd=185.0,
        auw_g=178.0,
        wheelbase_mm=150.0,
        prop_size_label='3.5" tri-blade',
        description="A 178 g sub-250 freestyle toothpick: thin unibody arms, F411 20 A AIO with onboard ExpressLRS, 1404 3500KV motors on 4S and a Ratel 2 analog camera. Ridiculous power-to-weight in a package light enough to fly almost anywhere.",
        flight_feel_summary="Featherweight and explosive: 7.5:1 TWR, ~27 % hover and instant direction changes. Floats in wind, loses speed quickly after a dive.",
        visual_accent="#7bd389",
        radar_scores={
            "speed": 70,
            "agility": 90,
            "stability": 52,
            "efficiency": 72,
            "cost_value": 80,
            "simplicity": 72,
        },
        physics=phys,
        default_pid=pid,
        default_rates=rates,
        bom=bom,
        wiring_nodes=nodes,
        wiring_edges=edges,
        pcb=pcb,
        assembly_steps=steps,
        patterns=patterns,
        resources=resources,
        firmware_filename="toothpick_35_bf45.txt",
        firmware_language="cli",
    )
    return spec, cli


# ---------------------------------------------------------------------------
# 5. Freestyle 5" — Apex5 / Nazgul-class 6S
# ---------------------------------------------------------------------------


def _freestyle() -> tuple[DroneSpec, dict]:
    phys = _physics(
        mass_kg=0.645,
        twr=10.6,
        wheelbase_mm=225.0,
        prop_diam_in=5.1,
        prop_pitch_in=4.3,
        motor_kv=1950.0,
        cells=6,
        capacity_mah=1300.0,
        internal_r_ohm=0.045,
        load_factor=0.72,
        idle_frac=0.12,
        motor_tau_s=0.026,
        motor_mass_frac=0.24,
        max_speed_ms=42.0,
        flight_time_min=4.2,
        cq_ct=0.10,
        ducted=False,
        ground_effect_strength=1.0,
        propwash_sensitivity=0.35,
        camera_tilt_deg=30.0,
        gyro_noise_dps=1.0,
        motor_efficiency=0.78,
        angular_drag_coeffs=[0.002, 0.001, 0.002],
    )
    pid = _pid(
        (45, 80, 40, 120),
        (47, 84, 46, 125),
        (45, 80, 0, 120),
        angle_gain=5.0,
        angle_limit_deg=60.0,
        d_lpf_hz=120.0,
        tpa_rate=0.65,
        tpa_breakpoint=0.35,
    )
    rates = _rates([220.0, 220.0, 200.0], [820.0, 820.0, 640.0], [0.55, 0.55, 0.45])
    bom = [
        _bom(
            "frame",
            "frame",
            'Apex5 / Nazgul-class 5" frame',
            "225 mm true-X, 5 mm T700 arms, 30.5 stack, hardware",
            1,
            49.99,
            145.0,
            "Stiff, symmetric true-X: identical roll/pitch inertia makes tuning easy.",
            GETFPV + "apex+5+frame",
        ),
        _bom(
            "fc",
            "fc",
            "F722 flight controller",
            "STM32F722, ICM-42688-P, DPS310 baro, 16 MB flash, 10 V/5 V BEC, 30.5x30.5",
            1,
            39.99,
            8.2,
            "The brain: 8 kHz gyro, RPM filtering, OSD over MSP for the O3.",
            "https://www.speedybee.com/",
        ),
        _bom(
            "esc",
            "esc_mosfet",
            "55A BLHeli_32 4-in-1 ESC",
            "3-6S, 55 A cont./65 A burst per motor, 30.5x30.5, current sensor",
            1,
            49.99,
            14.5,
            "Drives the four 2207 motors; bidirectional DShot gives the FC per-motor RPM.",
            GETFPV + "55a+4in1+esc",
        ),
        _bom(
            "motor",
            "motor",
            "2207 1950KV brushless",
            "22x7 mm stator, 5 mm shaft, 6S, N52H magnets",
            4,
            17.99,
            34.0,
            "The standard 6S freestyle motor — huge torque for flips and punch-outs.",
            GETFPV + "2207+1950kv",
        ),
        _bom(
            "prop",
            "prop",
            "5.1x4.3x3 tri-blade",
            '5.1" tri-blade, 5 mm bore, PC',
            4,
            0.80,
            4.4,
            "Balanced grip and top speed for freestyle.",
            GETFPV + "5.1x4.3x3",
        ),
        _bom(
            "rx",
            "rx",
            "ExpressLRS 2.4 GHz RX",
            "EP1/RP1-class, CRSF 420k, T-antenna",
            1,
            12.99,
            1.2,
            "Low-latency 250-500 Hz control link with telemetry.",
            "https://www.expresslrs.org/hardware/receiver-selection/",
        ),
        _bom(
            "vtx",
            "vtx_cam",
            "DJI O3 Air Unit",
            "1080p/100 fps camera + 4K recording, 29.5 ms latency, 7.4-26.4 V",
            1,
            129.00,
            36.4,
            "Digital HD camera + transmitter + 4K recorder in one module.",
            "https://www.dji.com/o3-air-unit",
        ),
        _bom(
            "battery",
            "battery",
            "6S 1300 mAh 120C LiPo",
            "22.2 V, XT60, 230 g",
            1,
            34.99,
            230.0,
            "High-C pack for 100 A+ punch-outs with minimal sag.",
            PYRO + "6s+1300mah",
        ),
        _bom(
            "tpu",
            "misc",
            "TPU print kit",
            "O3 camera mount, antenna mounts, XT60 holder, arm guards",
            1,
            5.99,
            25.0,
            "Protects the expensive bits in a crash.",
            "https://www.printables.com/search/models?q=apex%205%20tpu",
        ),
        _bom(
            "cap",
            "misc",
            "1000 uF 35 V cap + XT60 pigtail",
            "Panasonic FM low-ESR, 12 AWG pigtail",
            1,
            4.99,
            8.0,
            "Kills voltage spikes from 6S regen braking that would otherwise kill ESC FETs.",
            DK + "1000uF+35V+low+ESR",
        ),
        _bom(
            "misc",
            "misc",
            "Straps, wires & hardware",
            "2x battery straps, grip pad, 14 AWG/24 AWG wire, heat-shrink, buzzer",
            1,
            6.00,
            23.1,
            'Battery straps and wiring add up fast on a 5".',
            GETFPV + "battery+strap",
        ),
    ]
    nodes = [
        _at(
            "bat",
            "bat",
            "6S 1300 mAh 120C",
            "22.2 V · XT60",
            "power",
            "19.8-25.2 V",
            ["BAT+", "BAT-"],
            "The 6S battery — high voltage means less current for the same power.",
            "~45 mOhm IR; 120 A punch sags ~5.4 V (0.9 V/cell).",
        ),
        _at(
            "cap",
            "cap",
            "1000 uF 35 V",
            "Low-ESR cap",
            "misc",
            "35 V",
            ["+", "-"],
            "Absorbs voltage spikes.",
            "Regenerative braking during prop-wash recovery produces 35 V+ spikes on 6S without it.",
        ),
        _at(
            "rx",
            "rx",
            "ELRS 2.4 GHz",
            "CRSF · UART2",
            "rx",
            "5 V",
            ["TX", "RX", "5V", "GND"],
            "Receives stick commands.",
            "CRSF 420 kbaud, 500 Hz, telemetry with LQ/RSSI/battery back to the radio.",
        ),
        _at(
            "vtx",
            "vtx",
            "DJI O3 Air Unit",
            "1080p HD · MSP OSD",
            "vtx",
            "10 V BEC",
            ["TX", "RX", "10V", "GND"],
            "Camera + HD video link + 4K recorder.",
            "MSP DisplayPort on UART1; powered from FC 10 V BEC (2 A, ~9 W draw).",
        ),
        _at(
            "aux",
            "buzzer",
            "Lost-model buzzer",
            "5 V · BZ pad",
            "misc",
            "5 V",
            ["BZ+", "BZ-"],
            "Beeps so you can find the quad in tall grass.",
            "Driven by FC BZ- (open-drain); BEEPER mode on AUX3.",
        ),
        _at(
            "fc",
            "fc",
            "F722 Flight Controller",
            "STM32F722 · ICM-42688-P",
            "mcu",
            "3.3 V",
            ["UART1", "UART2", "ESC 8P", "10V", "5V", "BZ"],
            "The brain: runs Betaflight's 8 kHz control loop.",
            "216 MHz Cortex-M7, 8 kHz gyro / 8 kHz PID, 3-harmonic RPM filter, 16 MB blackbox, DPS310 baro.",
            h=88.0,
        ),
        _at(
            "esc",
            "esc",
            "55A 4-in-1 ESC",
            "BLHeli_32 · 30.5x30.5",
            "esc",
            "6S",
            ["M1-M4 A/B/C", "VBAT", "8P"],
            "Four motor drivers on one board.",
            "48 kHz PWM, bidirectional DShot600, 55 A cont. per motor, 220 A burst total.",
            h=88.0,
        ),
        _at(
            "aux2",
            "led",
            "WS2812 LED strip",
            "Orientation lights",
            "misc",
            "5 V",
            ["DIN", "5V", "GND"],
            "Rear lights that show which way the quad is facing (and look great).",
            "Addressable RGB on the LED pad (timer DMA); ~20 mA per LED at full white, keep under 1 A on the 5 V BEC.",
        ),
        *_motor_nodes(
            "2207 1950KV", "6S 3-phase", "The {pos} motor spins {spin}.", "M{idx} {pos} {spin}: ~38 A peak, tau ~26 ms."
        ),
    ]
    edges = [
        _edge(
            "e_bat_esc",
            "bat",
            "esc",
            "BAT+",
            "VBAT",
            "power_vbat",
            "XT60 main power",
            "12 AWG leads; keep under 8 cm.",
            150.0,
        ),
        _edge(
            "e_bat_cap",
            "bat",
            "cap",
            "BAT+",
            "+",
            "power_vbat",
            "Spike filter",
            "Solder on the ESC pads, cap leads short.",
        ),
        _edge(
            "e_esc_fc",
            "esc",
            "fc",
            "8P",
            "ESC 8P",
            "power_vbat",
            "8-pin harness: VBAT, GND, CUR, TLM",
            "Current sensor scale = 386 for this ESC.",
            3.0,
        ),
        _edge(
            "e_fc_esc",
            "fc",
            "esc",
            "ESC 8P",
            "8P",
            "signal_dshot",
            "Bidir DShot600 x4",
            "Same harness carries all four motor signals.",
        ),
        _edge("e_rx_fc", "rx", "fc", "TX/RX", "UART2", "bus_uart", "CRSF 420k", "Cross TX/RX."),
        _edge("e_fc_rx_pwr", "fc", "rx", "5V", "5V", "power_5v", "RX 5 V", "From FC 5 V BEC.", 0.1),
        _edge(
            "e_fc_vtx",
            "fc",
            "vtx",
            "UART1",
            "TX/RX",
            "bus_uart",
            "MSP DisplayPort",
            "OSD elements rendered by the goggles.",
        ),
        _edge(
            "e_fc_vtx_pwr",
            "fc",
            "vtx",
            "10V",
            "10V",
            "power_vbat",
            "O3 10 V",
            "Never run the O3 without an antenna.",
            2.0,
        ),
        _edge(
            "e_fc_buzzer",
            "fc",
            "buzzer",
            "BZ",
            "BZ-",
            "signal_pwm",
            "Buzzer",
            "Beeps on RX loss and BEEPER switch.",
            0.05,
        ),
        _edge(
            "e_fc_led",
            "fc",
            "led",
            "LED",
            "DIN",
            "signal_pwm",
            "LED data",
            "800 kHz WS2812 protocol from a timer DMA channel.",
            0.6,
        ),
        *_esc_motor_edges("esc", 55.0, "Solder 3 motor wires per corner; reverse in BLHeli_32 Suite if needed."),
    ]
    steps = [
        _step(
            1,
            "Frame & motors",
            "Build the frame and mount the 2207s.",
            [
                "Thread-lock arm bolts; M3x6 motor screws for 5 mm arms.",
                "Route motor wires through arm channels, heat-shrink protect.",
            ],
            "No screw touches a winding; motors spin freely.",
            ["2.0/2.5 mm hex", "Thread-lock"],
        ),
        _step(
            2,
            "ESC & power",
            "Install the 4-in-1 on grommets, solder XT60 and cap.",
            [
                "Arrow forward; ESC at the bottom of the stack.",
                "12 AWG XT60 pigtail + 1000 uF cap on the main pads.",
                "Smoke-stopper on first power-up.",
            ],
            "Smoke stopper stays dim; ESC beeps cell count (6).",
            ["Soldering iron (420 C, chisel tip)", "Smoke stopper"],
            "6S LiPos store enough energy to start fires. Solder on a heat-proof mat and never leave a charging pack unattended.",
        ),
        _step(
            3,
            "FC stack & harness",
            "Mount the F722 on top with the 8-pin harness.",
            [
                "Use the 8-pin harness — check pinout order matches on both ends.",
                "Soft-mount grommets, not over-tightened.",
            ],
            "Configurator connects; ESC telemetry shows 4 motors.",
            ["M3 nylon nuts"],
        ),
        _step(
            4,
            "Receiver, O3 & buzzer",
            "Wire ELRS to UART2, O3 to UART1 + 10 V, buzzer to BZ.",
            ["O3: TX->R1, RX->T1, 10V, GND.", "ELRS: TX->R2, RX->T2, 5V, GND.", "Buzzer: + to 5V, - to BZ-."],
            "Goggles show OSD; Receiver tab shows live sticks.",
            ["DJI goggles", "ELRS radio"],
            "Never power the O3 without its antenna attached — the RF stage can be damaged within seconds.",
        ),
        _step(
            5,
            "Configure",
            "Paste the AeroForge diff, set rates, check motors props-off.",
            [
                "CLI: paste freestyle_5_bf45.txt, save.",
                "Motors tab: props-in directions, check order M1..M4.",
                "Set failsafe stage 2 to DROP for freestyle.",
            ],
            "Arm on AUX1 works only with throttle low; failsafe disarms.",
            ["Betaflight Configurator"],
            "Props OFF whenever the battery is plugged in on the bench.",
        ),
        _step(
            6,
            "Maiden & blackbox",
            "Fly a pack, record blackbox, check noise.",
            [
                "Expect ~21 % hover throttle.",
                "Record blackbox at 2 kHz; check gyro noise floor < -20 dB above 100 Hz.",
                "Feel motors after a hard pack: warm is fine, too hot to touch means D is too high.",
            ],
            "Clean, quiet motors; no mid-throttle oscillation.",
            ["Blackbox Explorer", "PIDtoolbox"],
        ),
    ]
    patterns = [
        _pat(
            "10:1 thrust-to-weight changes everything",
            "At ~21 % hover there is 4x reserve for punch-outs and flips — the quad is power-limited only by battery sag.",
            "Freestyle moves (dives, power loops) need that reserve to recover from 0 m/s pointing at the ground.",
        ),
        _pat(
            "RPM filtering is why modern quads fly clean",
            "Bidirectional DShot reports each motor's RPM so notch filters track motor noise exactly.",
            "Less filtering delay = higher D gains without hot motors = less propwash.",
        ),
        _pat(
            "Voltage sag sets your real power",
            "A 6S 1300 pack sags ~0.9 V/cell at 120 A — power drops ~20 % on a hard punch late in the pack.",
            "The sim's battery model reproduces late-pack sluggishness.",
        ),
        _pat(
            "True-X symmetry simplifies tuning",
            "Equal roll and pitch inertia means near-identical PIDs on both axes.",
            "Stretched-X frames need ~5-10 % more pitch P/D to feel the same.",
        ),
    ]
    resources = [
        _res("Betaflight 4.5 tuning", "docs", BF_DOCS, "Official tuning notes and filter docs."),
        _res("Betaflight Configurator", "firmware", BF_CONFIGURATOR, "Download the configurator."),
        _res("PIDtoolbox", "firmware", PID_TOOLBOX, "Step response and noise analysis from blackbox logs."),
        _res(
            "Oscar Liang — FPV drone build guide",
            "guide",
            "https://oscarliang.com/?s=build+fpv+drone",
            'Step-by-step 5" builds.',
        ),
        _res("DJI O3 Air Unit", "parts", "https://www.dji.com/o3-air-unit", "Specs and wiring for the O3."),
    ]
    pcb = _bf_pcb(
        board_name="F722 30.5 Stack FC v3",
        size_mm=36.0,
        hole_spacing_mm=30.5,
        hole_d_mm=3.2,
        mounting_label="30.5x30.5mm",
        layers=4,
        copper_oz=1.0,
        summary="Four-layer 30.5x30.5 stack FC: STM32F722 with ICM-42688-P on its own SPI, DPS310 baro, 16 MB flash, 5 V and 10 V BECs and an 8-pin JST-SH harness to the 55 A 4-in-1 ESC below.",
        notes=[
            "Layer stack: L1 signals, L2 solid GND, L3 power (5V/10V/VBAT sense), L4 signals.",
            "Gyro on SPI1 with an isolated 3.3 V LDO; placed on the board centroid.",
            "8-pin ESC harness: VBAT, GND, CUR, TLM, M1, M2, M3, M4.",
            "10 V BEC (2 A) for the O3, 5 V BEC (2 A) for RX, buzzer, LEDs.",
            "Two UARTs: UART1 = MSP DisplayPort (O3), UART2 = CRSF (ELRS).",
        ],
        mcu="STM32F722RET6 (216 MHz Cortex-M7)",
        gyro="ICM-42688-P",
        esc_amps=None,
        esc_mcu="",
        uart_pads=[
            ("T1", "UART1_TX", "UART1 TX -> O3 RX"),
            ("T2", "UART2_TX", "UART2 TX -> ELRS RX"),
            ("R1", "UART1_RX", "UART1 RX <- O3 TX"),
            ("R2", "UART2_RX", "UART2 RX <- ELRS TX"),
            ("10V", "10V_BEC", "10 V 2 A for O3"),
            ("5V", "5V_BEC", "5 V 2 A"),
            ("G1", "GND", "Ground"),
            ("G2", "GND2", "Ground"),
            ("BZ-", "BZ-", "Buzzer negative (open drain)"),
            ("LED", "LED", "WS2812 LED strip data"),
        ],
        extra_ics=[
            ("U3", "DPS310", "I2C_BARO", 0.30, 0.25, 2.0, "DPS310 barometer on I2C"),
            ("U4", "Flash", "SPI_FLASH", 0.70, 0.25, 2.6, "16 MB blackbox flash"),
            ("U5", "10V BEC", "10V_BEC", 0.30, 0.74, 3.0, "10 V 2 A buck for the O3"),
            ("U6", "5V BEC", "5V_BEC", 0.70, 0.74, 3.0, "5 V 2 A buck"),
            ("J1", "ESC 8P", "ESC_HARNESS", 0.50, 0.84, 2.8, "JST-SH 8-pin to the 4-in-1 ESC"),
        ],
        open_source_url=BF_CONFIGS,
    )
    cli = dict(
        mcu_line="STM32F7X2 (S7X2)",
        board_name="SPEEDYBEEF7V3",
        manufacturer_id="SPBE",
        features=["TELEMETRY", "OSD", "AIRMODE", "LED_STRIP"],
        serial=[
            "serial 20 1 115200 57600 0 115200",
            "serial 0 131073 115200 57600 0 115200",
            "serial 1 64 115200 57600 0 115200",
        ],
        aux=STD_AUX,
        master=[
            "set serialrx_provider = CRSF",
            "set motor_poles = 14",
            "set motor_idle = 550",
            "set osd_displayport_device = MSP",
            "set displayport_msp_serial = 0",
            "set vcd_video_system = HD",
            "set ibata_scale = 386",
            "set small_angle = 180",
            "set failsafe_procedure = DROP",
            "set rpm_filter_min_hz = 120",
        ],
        profile_extra=[
            "set dyn_idle_min_rpm = 35",
            "set iterm_relax_cutoff = 15",
            "set feedforward_jitter_factor = 7",
            "set simplified_pids_mode = OFF",
        ],
        rate_extra=["set throttle_limit_type = OFF"],
    )
    spec = DroneSpec(
        id="freestyle_5",
        name='Apex 5" Freestyle',
        tagline="Apex5 / Nazgul-class 6S freestyle ripper",
        category="freestyle",
        difficulty="advanced",
        price_usd=385.0,
        auw_g=645.0,
        wheelbase_mm=225.0,
        prop_size_label="5.1x4.3x3 tri-blade",
        description="The reference 5-inch 6S freestyle quad: true-X carbon frame, F722 flight controller on a 55 A BLHeli_32 4-in-1, 2207 1950KV motors, ExpressLRS and a DJI O3 Air Unit. 10.6:1 thrust-to-weight for dives, power loops and gap shots.",
        flight_feel_summary="Locked-in and violent: ~21 % hover, instant punch, clean propwash recovery thanks to RPM filtering. Carries momentum through dives; demands acro skill.",
        visual_accent="#ff3b30",
        radar_scores={
            "speed": 90,
            "agility": 95,
            "stability": 66,
            "efficiency": 55,
            "cost_value": 70,
            "simplicity": 45,
        },
        physics=phys,
        default_pid=pid,
        default_rates=rates,
        bom=bom,
        wiring_nodes=nodes,
        wiring_edges=edges,
        pcb=pcb,
        assembly_steps=steps,
        patterns=patterns,
        resources=resources,
        firmware_filename="freestyle_5_bf45.txt",
        firmware_language="cli",
    )
    return spec, cli


# ---------------------------------------------------------------------------
# 6. Long Range 7" — Chimera7-class 6S Li-Ion cruiser
# ---------------------------------------------------------------------------


def _longrange() -> tuple[DroneSpec, dict]:
    phys = _physics(
        mass_kg=1.160,
        twr=5.4,
        wheelbase_mm=315.0,
        prop_diam_in=7.0,
        prop_pitch_in=3.5,
        motor_kv=1300.0,
        cells=6,
        capacity_mah=4000.0,
        internal_r_ohm=0.11,
        load_factor=0.72,
        idle_frac=0.10,
        motor_tau_s=0.042,
        motor_mass_frac=0.21,
        max_speed_ms=34.0,
        flight_time_min=16.0,
        chemistry="liion",
        cq_ct=0.10,
        arm_angle_deg=48.0,
        ducted=False,
        ground_effect_strength=1.0,
        propwash_sensitivity=0.50,
        camera_tilt_deg=18.0,
        gyro_noise_dps=0.9,
        motor_efficiency=0.82,
        angular_drag_coeffs=[0.006, 0.004, 0.006],
    )
    pid = _pid(
        (40, 75, 36, 100),
        (44, 80, 40, 105),
        (40, 75, 0, 100),
        angle_gain=4.5,
        angle_limit_deg=50.0,
        d_lpf_hz=90.0,
        tpa_rate=0.40,
        tpa_breakpoint=0.50,
    )
    rates = _rates([180.0, 180.0, 150.0], [600.0, 600.0, 450.0], [0.45, 0.45, 0.35])
    bom = [
        _bom(
            "frame",
            "frame",
            'Chimera7-class 7" frame',
            "315 mm deadcat-X, 6 mm arms, 30.5 stack, hardware",
            1,
            74.99,
            290.0,
            "Long arms and deadcat geometry keep props out of the camera view.",
            GETFPV + "chimera7+frame",
        ),
        _bom(
            "fc",
            "fc",
            "F722 flight controller",
            "STM32F722, ICM-42688-P, baro, 16 MB flash, 10 V/5 V BEC, 30.5x30.5",
            1,
            49.99,
            8.5,
            "Runs GPS Rescue and the long-range OSD.",
            "https://www.foxeer.com/",
        ),
        _bom(
            "esc",
            "esc_mosfet",
            "50A BLHeli_32 4-in-1 ESC",
            "3-6S, 50 A cont., 30.5x30.5",
            1,
            49.99,
            14.8,
            'Plenty of headroom for efficient 7" cruising.',
            GETFPV + "50a+4in1+esc",
        ),
        _bom(
            "motor",
            "motor",
            "2806.5 1300KV brushless",
            "28x6.5 mm stator, 5 mm shaft, 6S, 53 g",
            4,
            22.99,
            53.0,
            'Big, low-KV stators spin 7" props efficiently at low RPM.',
            GETFPV + "2806.5+1300kv",
        ),
        _bom(
            "prop",
            "prop",
            "7x3.5x3 tri-blade",
            '7" tri-blade, 5 mm bore',
            4,
            1.50,
            9.0,
            "Large disc area = low disc loading = efficiency.",
            GETFPV + "7x3.5x3",
        ),
        _bom(
            "gps",
            "misc",
            "M10 GPS + compass",
            "u-blox M10, QMC5883, 25x25 mm, 10 Hz, ceramic patch",
            1,
            19.99,
            10.0,
            "Position, speed and GPS Rescue (return to home on signal loss).",
            GETFPV + "m10+gps",
        ),
        _bom(
            "rx",
            "rx",
            "ELRS 2.4 GHz diversity RX",
            "Dual-antenna diversity, CRSF 420k, 100 mW telemetry",
            1,
            19.99,
            2.0,
            "Diversity antennas keep link quality high at range.",
            "https://www.expresslrs.org/hardware/receiver-selection/",
        ),
        _bom(
            "vtx",
            "vtx_cam",
            "DJI O3 Air Unit",
            "1080p/100 fps, 4K recording, up to 10 km",
            1,
            129.00,
            36.4,
            "HD camera, recorder and long-range digital link.",
            "https://www.dji.com/o3-air-unit",
        ),
        _bom(
            "battery",
            "battery",
            "6S1P 4000 mAh Molicel P42A Li-Ion",
            "21700 cells, 25.2 V max, 45 A cont., XT60, 455 g",
            1,
            79.99,
            455.0,
            "Li-Ion: ~2x the energy of a LiPo of the same weight, but higher IR and lower peak current.",
            "https://www.molicel.com/inr21700-p42a/",
        ),
        _bom(
            "actioncam",
            "vtx_cam",
            "Naked action cam + ND",
            "Naked GoPro-class 5.3K, gyroflow, ND16",
            1,
            0.00,
            30.0,
            "Optional cinematic camera (price excluded — bring your own).",
            GETFPV + "naked+gopro",
        ),
        _bom(
            "tpu",
            "misc",
            "TPU mounts",
            "O3 + GPS + antenna + action cam mounts",
            1,
            7.99,
            32.0,
            "Keeps GPS away from the VTX and the O3 secure.",
            "https://www.printables.com/search/models?q=chimera7%20tpu",
        ),
        _bom(
            "misc",
            "misc",
            "Cap, pigtail, straps & buzzer",
            "1000 uF 35 V, 12 AWG XT60, 2x straps, self-powered buzzer, wire",
            1,
            8.99,
            33.3,
            "Self-powered buzzer still beeps after a crash unplugs the battery.",
            DK + "1000uF+35V+low+ESR",
        ),
    ]
    nodes = [
        _at(
            "bat",
            "bat",
            "6S1P P42A Li-Ion",
            "4000 mAh · 25.2 V",
            "power",
            "16.8-25.2 V",
            ["BAT+", "BAT-"],
            "A pack of six 21700 cells — long flights, gentle current.",
            "~110 mOhm pack IR, 45 A continuous limit. Discharge to 2.8 V/cell; cruise at ~10 A for 16+ min.",
        ),
        _at(
            "cap",
            "cap",
            "1000 uF 35 V",
            "Low-ESR cap",
            "misc",
            "35 V",
            ["+", "-"],
            "Smooths spikes on the power rail.",
            "Li-Ion's higher IR makes the bus spikier; the cap protects ESC FETs.",
        ),
        _at(
            "rx",
            "rx",
            "ELRS Diversity RX",
            "CRSF · UART2",
            "rx",
            "5 V",
            ["TX", "RX", "5V", "GND"],
            "Long-range control link.",
            "Antenna diversity, 100-250 Hz for range, LQ telemetry to the radio.",
        ),
        _at(
            "gps",
            "gps",
            "M10 GPS + Compass",
            "UART4 · I2C",
            "misc",
            "5 V",
            ["TX", "RX", "SDA", "SCL", "5V", "GND"],
            "Knows where the quad is — and how to fly home.",
            "u-blox M10, 10 Hz, GPS Rescue with 30 m return altitude.",
        ),
        _at(
            "vtx",
            "vtx",
            "DJI O3 Air Unit",
            "1080p HD · MSP OSD",
            "vtx",
            "10 V BEC",
            ["TX", "RX", "10V", "GND"],
            "HD video and recording.",
            "MSP DisplayPort on UART1; shows GPS home arrow + distance.",
        ),
        _at(
            "aux",
            "buzzer",
            "Self-powered buzzer",
            "Lost model alarm",
            "misc",
            "5 V",
            ["BZ+", "BZ-"],
            "Screams after a crash so you can find it in the mountains.",
            "Internal cell keeps beeping after battery ejection.",
        ),
        _at(
            "fc",
            "fc",
            "F722 Flight Controller",
            "STM32F722 · ICM-42688-P",
            "mcu",
            "3.3 V",
            ["UART1", "UART2", "UART4", "I2C", "ESC 8P", "10V", "5V"],
            "The brain, including GPS Rescue.",
            "8 kHz gyro / 4 kHz PID, GPS Rescue, baro altitude hold.",
            h=88.0,
        ),
        _at(
            "esc",
            "esc",
            "50A 4-in-1 ESC",
            "BLHeli_32 · 30.5x30.5",
            "esc",
            "6S",
            ["M1-M4 A/B/C", "VBAT", "8P"],
            "Motor drivers.",
            "48 kHz PWM, bidirectional DShot600, current sensor for accurate mAh.",
            h=88.0,
        ),
        _at(
            "aux2",
            "actioncam",
            "Naked Action Cam",
            "5.3K · ND16",
            "misc",
            "5 V",
            ["5V", "GND"],
            "Records cinematic mountain footage.",
            "Powered from FC 5 V BEC; soft-mounted.",
        ),
        *_motor_nodes(
            "2806.5 1300KV",
            "6S 3-phase",
            "The {pos} motor spins {spin}.",
            'M{idx} {pos} {spin}: ~35 A peak, ~2.5 A cruise, tau ~42 ms with 7" props.',
        ),
    ]
    edges = [
        _edge(
            "e_bat_esc",
            "bat",
            "esc",
            "BAT+",
            "VBAT",
            "power_vbat",
            "XT60 main power",
            "12 AWG; Li-Ion limit 45 A continuous.",
            45.0,
        ),
        _edge("e_bat_cap", "bat", "cap", "BAT+", "+", "power_vbat", "Spike filter", "At the ESC pads."),
        _edge(
            "e_esc_fc", "esc", "fc", "8P", "ESC 8P", "power_vbat", "8-pin harness", "VBAT, GND, CUR, TLM, M1-M4.", 3.0
        ),
        _edge(
            "e_fc_esc",
            "fc",
            "esc",
            "ESC 8P",
            "8P",
            "signal_dshot",
            "Bidir DShot600 x4",
            "RPM filtering + RPM telemetry.",
        ),
        _edge("e_rx_fc", "rx", "fc", "TX/RX", "UART2", "bus_uart", "CRSF 420k", "Cross TX/RX."),
        _edge(
            "e_gps_fc",
            "gps",
            "fc",
            "TX/RX",
            "UART4",
            "bus_uart",
            "GPS NMEA/UBX 115200",
            "Mount GPS on top, away from the O3.",
        ),
        _edge(
            "e_gps_mag", "gps", "fc", "SDA/SCL", "I2C", "bus_i2c", "Compass I2C", "Calibrate the mag far from metal."
        ),
        _edge("e_fc_gps_pwr", "fc", "gps", "5V", "5V", "power_5v", "GPS 5 V", "From FC 5 V BEC.", 0.1),
        _edge("e_fc_vtx", "fc", "vtx", "UART1", "TX/RX", "bus_uart", "MSP DisplayPort", "OSD with GPS data."),
        _edge("e_fc_vtx_pwr", "fc", "vtx", "10V", "10V", "power_vbat", "O3 10 V", "From 10 V BEC.", 2.0),
        _edge(
            "e_fc_cam",
            "fc",
            "actioncam",
            "5V",
            "5V",
            "power_5v",
            "Action cam 5 V",
            "Saves the camera's battery weight.",
            2.0,
        ),
        _edge(
            "e_fc_buzzer",
            "fc",
            "buzzer",
            "BZ",
            "BZ-",
            "signal_pwm",
            "Buzzer",
            "Self-powered buzzer also has its own cell.",
            0.05,
        ),
        *_esc_motor_edges(
            "esc", 50.0, 'Long 7" arms: extend motor wires with matching gauge, heat-shrink every joint.'
        ),
    ]
    steps = [
        _step(
            1,
            "Build the Li-Ion pack (or buy one)",
            "6S1P P42A with proper spot-welds and balance lead.",
            [
                "Spot-weld nickel strips — never solder directly to 21700 cells.",
                "Fishpaper rings on every positive terminal.",
                "12 AWG XT60 lead, JST-XH balance lead, heat-shrink wrap.",
            ],
            "Pack reads 25.0-25.2 V when full; each cell within 0.01 V.",
            ["Spot welder", "Multimeter", "Fishpaper"],
            "Shorting a 21700 can deliver 100 A+ — remove rings/watches and work on a non-conductive mat.",
        ),
        _step(
            2,
            "Frame & motors",
            'Assemble the 7" frame and mount 2806.5 motors.',
            ["Thread-lock all metal-to-metal screws.", "Check prop clearance to the camera view with props on."],
            "Props don't appear in the O3 field of view.",
            ["Hex drivers", "Thread-lock"],
        ),
        _step(
            3,
            "Stack, power & cap",
            "ESC at the bottom, FC on top, XT60 + 1000 uF cap.",
            ["8-pin harness between ESC and FC.", "Smoke-stopper test with a LiPo or Li-Ion pack."],
            "ESC beeps 6 cells; FC reads correct voltage.",
            ["Soldering iron", "Smoke stopper"],
            "Double-check polarity before the first plug-in.",
        ),
        _step(
            4,
            "GPS, RX & O3",
            "Wire peripherals and mount GPS on a mast.",
            [
                "GPS TX->R4, RX->T4, SDA/SCL to I2C; mount 3+ cm above the O3.",
                "ELRS diversity on UART2.",
                "O3 on UART1 + 10 V.",
            ],
            "GPS gets 10+ satellites outdoors within 2 minutes.",
            ["TPU GPS mount"],
        ),
        _step(
            5,
            "GPS Rescue & failsafe",
            "Configure the rescue that brings it home.",
            [
                "Paste longrange_7_bf45.txt.",
                "Check `gps_rescue_min_sats = 8`, return altitude 30 m.",
                "Test failsafe in an open field at 50 m by switching off the radio (have a spotter).",
            ],
            "Quad climbs, turns home and descends to the home point.",
            ["Open field", "Spotter"],
            "Never test failsafe near people or over water.",
        ),
        _step(
            6,
            "Cruise efficiency flight",
            "Find the throttle that gives the most minutes.",
            [
                "Cruise at ~38 % throttle (~10 A).",
                "Land at 3.0 V/cell under load (Li-Ion).",
                "Compare mAh used vs. flight time in the OSD stats.",
            ],
            "15-18 min flight with 20 % reserve.",
            ["Stopwatch / OSD"],
        ),
    ]
    patterns = [
        _pat(
            "Li-Ion trades punch for endurance",
            "21700 P42A cells pack ~260 Wh/kg vs ~150 Wh/kg for LiPo, but ~2x the internal resistance.",
            "Great for cruising at 10 A; punch-outs sag hard — the sim models IR = 0.11 Ohm.",
        ),
        _pat(
            "Disc loading drives efficiency",
            'Larger props move more air more slowly: ~1.0 g/cm2 on 7" vs ~1.5 g/cm2 on 5".',
            "Lower disc loading = less induced power = longer flights for the same battery.",
        ),
        _pat(
            "GPS Rescue is your insurance",
            "On signal loss the FC climbs, points home and returns using GPS + baro.",
            "Mountain flights lose line of sight easily; rescue turns a lost quad into a recovered one.",
        ),
    ]
    resources = [
        _res(
            "Betaflight GPS Rescue",
            "docs",
            "https://betaflight.com/docs/wiki/guides/current/GPS-Rescue-v4-5",
            "Configuring and testing GPS Rescue in 4.5.",
        ),
        _res("Molicel P42A", "parts", "https://www.molicel.com/inr21700-p42a/", "Datasheet for the 21700 cells."),
        _res(
            "Oscar Liang — long range guide",
            "guide",
            "https://oscarliang.com/?s=long+range+fpv",
            "Antennas, Li-Ion packs and range tips.",
        ),
        _res("ExpressLRS long range tips", "guide", "https://www.expresslrs.org/", "Packet rates and link budgets."),
        _res("Betaflight board configs", "firmware", BF_CONFIGS, "Target configs including FOXEERF722V4."),
    ]
    pcb = _bf_pcb(
        board_name="F722 LR Stack FC v4",
        size_mm=36.0,
        hole_spacing_mm=30.5,
        hole_d_mm=3.2,
        mounting_label="30.5x30.5mm",
        layers=6,
        copper_oz=1.0,
        summary="Six-layer 30.5x30.5 long-range FC: STM32F722, ICM-42688-P, DPS310 baro, 16 MB flash, dedicated GPS UART + I2C compass bus, 5 V/10 V BECs.",
        notes=[
            "UART4 + I2C1 broken out together as a 6-pin GPS/compass connector.",
            "Baro covered with open-cell foam to avoid prop-wash pressure noise in altitude hold.",
            "Separate filtered 5 V rail for GPS to keep the M10's noise floor low.",
            "8-pin ESC harness with current sensor for accurate mAh at low cruise currents.",
        ],
        mcu="STM32F722RET6 (216 MHz Cortex-M7)",
        gyro="ICM-42688-P",
        esc_amps=None,
        esc_mcu="",
        uart_pads=[
            ("T1", "UART1_TX", "UART1 TX -> O3"),
            ("T4", "UART4_TX", "UART4 TX -> GPS RX"),
            ("R1", "UART1_RX", "UART1 RX <- O3"),
            ("R4", "UART4_RX", "UART4 RX <- GPS TX"),
            ("T2", "UART2_TX", "UART2 TX -> ELRS"),
            ("SDA", "I2C1_SDA", "Compass SDA"),
            ("R2", "UART2_RX", "UART2 RX <- ELRS"),
            ("SCL", "I2C1_SCL", "Compass SCL"),
            ("10V", "10V_BEC", "10 V for O3"),
            ("5V", "5V_BEC", "5 V for GPS/RX/action cam"),
        ],
        extra_ics=[
            ("U3", "DPS310", "I2C_BARO", 0.30, 0.25, 2.0, "DPS310 barometer (foam covered)"),
            ("U4", "Flash", "SPI_FLASH", 0.70, 0.25, 2.6, "16 MB blackbox flash"),
            ("U5", "10V BEC", "10V_BEC", 0.30, 0.74, 3.0, "10 V 2 A buck"),
            ("U6", "5V BEC", "5V_BEC", 0.70, 0.74, 3.0, "5 V 3 A buck"),
            ("J1", "ESC 8P", "ESC_HARNESS", 0.50, 0.84, 2.8, "JST-SH 8-pin ESC connector"),
        ],
        open_source_url=BF_CONFIGS,
    )
    cli = dict(
        mcu_line="STM32F7X2 (S7X2)",
        board_name="FOXEERF722V4",
        manufacturer_id="FOXE",
        features=["GPS", "TELEMETRY", "OSD", "AIRMODE"],
        serial=[
            "serial 20 1 115200 57600 0 115200",
            "serial 0 131073 115200 57600 0 115200",
            "serial 1 64 115200 57600 0 115200",
            "serial 3 2 115200 57600 0 115200",
        ],
        aux=[*STD_AUX, "aux 5 46 3 1300 1700 0 0"],
        master=[
            "set serialrx_provider = CRSF",
            "set motor_poles = 14",
            "set motor_idle = 500",
            "set osd_displayport_device = MSP",
            "set displayport_msp_serial = 0",
            "set vcd_video_system = HD",
            "set gps_provider = UBLOX",
            "set gps_ublox_use_galileo = ON",
            "set gps_set_home_point_once = ON",
            "set gps_rescue_min_sats = 8",
            "set gps_rescue_return_alt = 30",
            "set gps_rescue_ground_speed = 1200",
            "set failsafe_procedure = GPS-RESCUE",
            "set mag_hardware = QMC5883",
            "set vbat_max_cell_voltage = 420",
            "set small_angle = 180",
        ],
        profile_extra=[
            "set dyn_idle_min_rpm = 25",
            "set iterm_relax_cutoff = 10",
            "set feedforward_smooth_factor = 35",
            "set simplified_pids_mode = OFF",
        ],
        rate_extra=["set throttle_limit_type = OFF"],
    )
    spec = DroneSpec(
        id="longrange_7",
        name='Chimera 7" Long Range',
        tagline="Chimera7-class 6S Li-Ion mountain cruiser",
        category="longrange",
        difficulty="advanced",
        price_usd=525.0,
        auw_g=1160.0,
        wheelbase_mm=315.0,
        prop_size_label="7x3.5x3 tri-blade",
        description="A 1.16 kg 7-inch long-range explorer: 2806.5 1300KV motors on a 6S1P Molicel P42A Li-Ion pack, F722 with M10 GPS and GPS Rescue, ExpressLRS diversity and a DJI O3. 15+ minute flights along ridgelines.",
        flight_feel_summary="Smooth, heavy and efficient: ~37 % hover, slow-spooling motors and gentle rates. Sags on hard punches (Li-Ion), but cruises forever in wind.",
        visual_accent="#4f7cff",
        radar_scores={
            "speed": 72,
            "agility": 48,
            "stability": 88,
            "efficiency": 96,
            "cost_value": 55,
            "simplicity": 38,
        },
        physics=phys,
        default_pid=pid,
        default_rates=rates,
        bom=bom,
        wiring_nodes=nodes,
        wiring_edges=edges,
        pcb=pcb,
        assembly_steps=steps,
        patterns=patterns,
        resources=resources,
        firmware_filename="longrange_7_bf45.txt",
        firmware_language="cli",
    )
    return spec, cli


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------


def _build() -> tuple[dict[str, DroneSpec], dict[str, FirmwarePayload]]:
    drones: dict[str, DroneSpec] = {}
    firmware: dict[str, FirmwarePayload] = {}

    nano = _nanobuzz()
    drones[nano.id] = nano
    firmware[nano.id] = FirmwarePayload(
        drone_id=nano.id,
        filename=nano.firmware_filename,
        language="cpp",
        title="NanoBuzz Arduino flight controller (YMFC-style, 250 Hz)",
        content=_render_ino(nano),
    )
    for builder in (_tinywhoop, _cinewhoop, _toothpick, _freestyle, _longrange):
        spec, cli = builder()
        drones[spec.id] = spec
        firmware[spec.id] = FirmwarePayload(
            drone_id=spec.id,
            filename=spec.firmware_filename,
            language="cli",
            title=f"{spec.name} — Betaflight 4.5 CLI diff",
            content=_render_bf_cli(spec, **cli),
        )
    return drones, firmware


DRONES, FIRMWARE = _build()
DRONE_ORDER: list[str] = list(DRONES.keys())


def list_drones() -> list[DroneSpec]:
    return [DRONES[i] for i in DRONE_ORDER]


def get_drone(drone_id: str) -> DroneSpec | None:
    return DRONES.get(drone_id)


def get_firmware(drone_id: str) -> FirmwarePayload | None:
    return FIRMWARE.get(drone_id)
