"""NanoBuzz carrier board illustration.

The geometry is generated, not exported from an EDA tool: it shows where the parts of a
low-side MOSFET carrier for an Arduino Nano would sit, so the Blueprint view can highlight
nets and parts. It has not been fabricated or electrically checked.
"""

from __future__ import annotations

from app.catalog.pcb.common import pad as _pad
from app.catalog.pcb.common import route as _route
from app.catalog.pcb.common import trace as _trace
from app.models import PcbPad, PcbSpec, PcbTrace

NANO_LEFT_PINS = ["D1/TX", "D0/RX", "RST", "GND", "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12"]
NANO_RIGHT_PINS = ["VIN", "GND", "RST", "5V", "A7", "A6", "A5", "A4", "A3", "A2", "A1", "A0", "AREF", "3V3", "D13"]


def nanobuzz_shield_pcb() -> PcbSpec:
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
        board_name="NanoBuzz MOSFET carrier (concept)",
        board_dims_mm=[W, H],
        mounting_pattern_mm="30.5x30.5mm / Nano Headers",
        layers=2,
        copper_oz=2.0,
        summary=(
            "Concept layout, never fabricated or electrically verified. "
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
