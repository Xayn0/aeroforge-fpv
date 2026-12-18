"""Generic Betaflight flight-controller / AIO board illustration.

Pads are placed at fixed fractions of the board size so the same generator works for 25.5,
26 and 36 mm boards. This is a teaching diagram of where the main parts of such a board live
(MCU, gyro, ESC half-bridges, UART pads), not the layout of any real product.
"""

from __future__ import annotations

from app.catalog.pcb.common import MOTOR_LAYOUT
from app.catalog.pcb.common import pad as _pad
from app.catalog.pcb.common import route as _route
from app.catalog.pcb.common import trace as _trace
from app.models import PcbPad, PcbSpec, PcbTrace


def betaflight_fc_pcb(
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
