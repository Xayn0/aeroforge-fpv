"""Shared helpers for the procedurally generated PCB illustrations."""

from __future__ import annotations

from app.models import PcbPad, PcbTrace

MOTOR_LAYOUT = [
    # (index, short, long, spin)
    (0, "RR", "Rear-Right", "CW"),
    (1, "FR", "Front-Right", "CCW"),
    (2, "RL", "Rear-Left", "CCW"),
    (3, "FL", "Front-Left", "CW"),
]


def pad(id, ref, label, x, y, w, h, layer, ctype, net, tooltip, bom_ref=None) -> PcbPad:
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


def trace(id, net, layer, width, points, bus) -> PcbTrace:
    return PcbTrace(
        id=id,
        net=net,
        layer=layer,
        width_mm=width,
        points_mm=[[round(x, 3), round(y, 3)] for x, y in points],
        bus_type=bus,
    )


def route(ax: float, ay: float, bx: float, by: float, horizontal_first: bool = True) -> list[tuple[float, float]]:
    if horizontal_first:
        return [(ax, ay), (bx, ay), (bx, by)]
    return [(ax, ay), (ax, by), (bx, by)]
