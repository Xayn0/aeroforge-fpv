from __future__ import annotations

import math

from app.models import AABBCollider, EnvironmentMeta, GateSpec


def alpine_terrain_y(x: float, z: float) -> float:
    """Analytical heightmap for alpine_ridge shared between physics and 3D terrain."""
    raw = (
        12.0 * math.exp(-(((z + 55.0) / 35.0) ** 2))
        + 4.5 * math.sin(x * 0.035) * math.cos(z * 0.025)
        + 2.2 * math.cos(x * 0.08 + z * 0.05)
        + 18.0 * math.exp(-(((x - 42.0) / 24.0) ** 2) - ((z + 40.0) / 28.0) ** 2)
    )
    raw = max(0.0, raw)
    pad_dist = math.hypot(x, z - 45.0)
    if pad_dist < 8.0:
        blend = max(0.0, min(1.0, (pad_dist - 4.0) / 4.0))
        return 2.0 * (1.0 - blend) + raw * blend
    return raw


def ground_height_at(env_id: str, x: float, z: float) -> float:
    if env_id == "alpine_ridge":
        return alpine_terrain_y(x, z)
    return 0.0


ENVIRONMENTS: dict[str, EnvironmentMeta] = {
    "bando_park": EnvironmentMeta(
        id="bando_park",
        name="Bando & Tech-Park Arena",
        subtitle="Sunlit concrete industrial playground with dive tower, shipping containers, and 10 race gates",
        indoor=False,
        recommended_drones=["freestyle_5", "toothpick_35", "cinewhoop_3", "longrange_7"],
        spawn_position=[0.0, 0.16, 22.0],
        spawn_yaw_rad=0.0,
        default_wind_ms=[1.4, 0.0, -0.6],
        ceiling_y=None,
        colliders=[
            AABBCollider(name="Concrete Dive Tower", center=[0.0, 7.5, -28.0], half_extents=[3.0, 7.5, 3.0]),
            AABBCollider(name="Shipping Container West", center=[-14.0, 1.45, 4.0], half_extents=[1.5, 1.45, 4.5]),
            AABBCollider(name="Shipping Container East Low", center=[15.0, 1.45, -6.0], half_extents=[1.5, 1.45, 4.5]),
            AABBCollider(name="Shipping Container East High", center=[15.0, 4.35, -6.0], half_extents=[1.5, 1.45, 4.5]),
            AABBCollider(name="Warehouse Wall West", center=[-26.0, 3.5, -18.0], half_extents=[0.6, 3.5, 10.0]),
            AABBCollider(name="Warehouse Wall East", center=[26.0, 3.5, 12.0], half_extents=[0.6, 3.5, 10.0]),
            AABBCollider(name="Launchpad Platform", center=[0.0, 0.06, 22.0], half_extents=[1.8, 0.06, 1.8]),
        ],
        gates=[
            GateSpec(index=0, position=[0.0, 2.8, 12.0], yaw_rad=0.0, radius_m=2.2),
            GateSpec(index=1, position=[-6.0, 3.2, 4.0], yaw_rad=0.45, radius_m=2.2),
            GateSpec(index=2, position=[-14.0, 5.2, 4.0], yaw_rad=1.57, radius_m=2.2),
            GateSpec(index=3, position=[-10.0, 3.5, -10.0], yaw_rad=-0.5, radius_m=2.2),
            GateSpec(index=4, position=[0.0, 11.5, -20.0], yaw_rad=0.0, radius_m=2.4),
            GateSpec(index=5, position=[0.0, 3.2, -36.0], yaw_rad=3.14159, radius_m=2.4),
            GateSpec(index=6, position=[12.0, 3.2, -22.0], yaw_rad=2.6, radius_m=2.2),
            GateSpec(index=7, position=[15.0, 7.8, -6.0], yaw_rad=3.14159, radius_m=2.2),
            GateSpec(index=8, position=[10.0, 2.8, 10.0], yaw_rad=2.5, radius_m=2.2),
            GateSpec(index=9, position=[0.0, 2.8, 17.0], yaw_rad=0.0, radius_m=2.2),
        ],
        medal_times_s={"bronze": 45.0, "silver": 34.0, "gold": 26.0, "ace": 20.5},
    ),
    "maker_loft": EnvironmentMeta(
        id="maker_loft",
        name="Maker Loft & Garage",
        subtitle="Indoor micro-drone & Arduino workbench circuit with precision hoops, shelves, and zero wind",
        indoor=True,
        recommended_drones=["nanobuzz_arduino", "tinywhoop_65", "cinewhoop_3"],
        spawn_position=[0.0, 0.12, 12.0],
        spawn_yaw_rad=0.0,
        default_wind_ms=[0.0, 0.0, 0.0],
        ceiling_y=7.5,
        colliders=[
            AABBCollider(name="Soldering Workbench", center=[-9.5, 0.48, 4.0], half_extents=[2.8, 0.48, 1.1]),
            AABBCollider(name="Parts Shelving West", center=[-12.5, 1.8, -6.0], half_extents=[0.9, 1.8, 3.6]),
            AABBCollider(name="Parts Shelving East", center=[12.0, 1.8, -4.0], half_extents=[0.9, 1.8, 4.0]),
            AABBCollider(name="Support Pillar West", center=[-4.5, 3.75, -2.0], half_extents=[0.45, 3.75, 0.45]),
            AABBCollider(name="Support Pillar East", center=[4.5, 3.75, -2.0], half_extents=[0.45, 3.75, 0.45]),
            AABBCollider(name="Assembly Desk East", center=[8.5, 0.42, 7.0], half_extents=[2.2, 0.42, 1.2]),
            AABBCollider(name="Launchpad Mat", center=[0.0, 0.03, 12.0], half_extents=[1.2, 0.03, 1.2]),
            AABBCollider(name="Loft Wall North", center=[0.0, 3.75, -18.5], half_extents=[17.0, 3.75, 0.5]),
            AABBCollider(name="Loft Wall South", center=[0.0, 3.75, 18.5], half_extents=[17.0, 3.75, 0.5]),
            AABBCollider(name="Loft Wall West", center=[-16.5, 3.75, 0.0], half_extents=[0.5, 3.75, 18.5]),
            AABBCollider(name="Loft Wall East", center=[16.5, 3.75, 0.0], half_extents=[0.5, 3.75, 18.5]),
        ],
        gates=[
            GateSpec(index=0, position=[0.0, 1.8, 6.0], yaw_rad=0.0, radius_m=1.2),
            GateSpec(index=1, position=[-7.5, 1.9, 4.0], yaw_rad=0.9, radius_m=1.2),
            GateSpec(index=2, position=[-8.5, 2.5, -5.0], yaw_rad=0.2, radius_m=1.2),
            GateSpec(index=3, position=[-1.5, 4.0, -11.0], yaw_rad=-1.3, radius_m=1.2),
            GateSpec(index=4, position=[6.5, 2.8, -10.0], yaw_rad=-2.2, radius_m=1.2),
            GateSpec(index=5, position=[8.2, 2.2, 0.0], yaw_rad=3.14159, radius_m=1.2),
            GateSpec(index=6, position=[8.2, 2.0, 7.0], yaw_rad=2.7, radius_m=1.2),
            GateSpec(index=7, position=[0.0, 1.8, 9.0], yaw_rad=1.57, radius_m=1.2),
        ],
        medal_times_s={"bronze": 42.0, "silver": 31.0, "gold": 23.0, "ace": 17.5},
    ),
    "alpine_ridge": EnvironmentMeta(
        id="alpine_ridge",
        name="Alpine Ridge & Wind Valley",
        subtitle="High-altitude mountain ridge with cliff-dive gates, radio tower, and ridge wind shear",
        indoor=False,
        recommended_drones=["longrange_7", "freestyle_5", "toothpick_35"],
        spawn_position=[0.0, 2.16, 45.0],
        spawn_yaw_rad=0.0,
        default_wind_ms=[3.2, 0.2, -1.5],
        ceiling_y=None,
        colliders=[
            AABBCollider(name="Alpine Helipad", center=[0.0, 1.96, 45.0], half_extents=[2.6, 0.14, 2.6]),
            AABBCollider(name="Cliff Observation Deck", center=[0.0, 14.5, -52.0], half_extents=[4.0, 0.4, 3.0]),
            AABBCollider(name="Radio Relay Tower", center=[42.0, 26.0, -40.0], half_extents=[1.4, 8.0, 1.4]),
        ],
        gates=[
            GateSpec(index=0, position=[0.0, 8.5, 25.0], yaw_rad=0.0, radius_m=3.2),
            GateSpec(index=1, position=[-18.0, 12.0, 5.0], yaw_rad=0.5, radius_m=3.2),
            GateSpec(index=2, position=[-22.0, 15.0, -25.0], yaw_rad=-0.3, radius_m=3.2),
            GateSpec(index=3, position=[0.0, 20.5, -52.0], yaw_rad=-1.4, radius_m=3.2),
            GateSpec(index=4, position=[32.0, 36.5, -44.0], yaw_rad=-1.8, radius_m=3.2),
            GateSpec(index=5, position=[48.0, 26.5, -24.0], yaw_rad=-2.8, radius_m=3.2),
            GateSpec(index=6, position=[34.0, 14.0, 4.0], yaw_rad=2.8, radius_m=3.2),
            GateSpec(index=7, position=[16.0, 9.0, 22.0], yaw_rad=2.4, radius_m=3.2),
            GateSpec(index=8, position=[6.0, 7.5, 34.0], yaw_rad=1.9, radius_m=3.2),
            GateSpec(index=9, position=[0.0, 7.0, 38.0], yaw_rad=0.0, radius_m=3.2),
        ],
        medal_times_s={"bronze": 55.0, "silver": 42.0, "gold": 32.0, "ace": 25.0},
    ),
}
