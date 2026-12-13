# AeroForge FPV — Shared Architecture & Physics Contract

This document is the authoritative contract across Python (`backend/`), TypeScript (`frontend/`), WebGL2 3D rendering, and tests. All modules MUST conform to every identifier, sign convention, unit, and schema defined below.

---

## 1. Coordinate Frame & Sign Conventions (Right-Handed Y-Up, SI Units)

- **Units**: meters (`m`), kilograms (`kg`), seconds (`s`), radians (`rad`), rad/s, Newtons (`N`), Newton-meters (`N·m`), Volts (`V`), Amperes (`A`).
- **World Frame** (Three.js native right-handed Y-up):
  - `+X`: East / Right
  - `+Y`: Up (altitude). Gravity acceleration vector `g_world = [0, -9.80665, 0]`.
  - `-Z`: North / Forward (`+Z` is South / Aft).
- **Body Frame** (when quaternion `q = [x=0, y=0, z=0, w=1]`):
  - `+X_b`: Drone Right
  - `+Y_b`: Drone Up (total rotor thrust acts strictly along `+Y_b`: `F_thrust_body = [0, sum(T_i), 0]`)
  - `-Z_b`: Drone Nose / Forward (FPV camera faces `-Z_b`, pitched UP around `+X_b` by `camera_tilt_deg`)
- **Body Angular Velocity `omega = [wx, wy, wz]` (rad/s)** (Right-Hand Rule):
  - `wx` (around `+X_b`): `+` = Nose UP (pitch back), `-` = Nose DOWN (pitch forward)
  - `wy` (around `+Y_b`): `+` = Yaw LEFT (CCW viewed from above), `-` = Yaw RIGHT (CW viewed from above)
  - `wz` (around `+Z_b`): `+` = Roll LEFT (left wing down), `-` = Roll RIGHT (right wing down)
- **Pilot Convention Rates (deg/s)** (positive = right roll, nose-up pitch, right yaw — matching Betaflight FPV OSD & sticks):
  - `pilot_roll_dps  = -degrees(wz)`   (stick right > 0 -> rolls right -> `wz < 0`)
  - `pilot_pitch_dps = +degrees(wx)`   (stick back/pull > 0 -> nose up -> `wx > 0`; stick forward < 0 -> nose down -> `wx < 0`)
  - `pilot_yaw_dps   = -degrees(wy)`   (stick right > 0 -> yaws right -> `wy < 0`)
  - Note on stick input normalization `ControlInput`:
    - `throttle`: `0.0 .. 1.0`
    - `roll`: `-1.0` (full left) .. `+1.0` (full right)
    - `pitch`: `-1.0` (pitch forward / nose down) .. `+1.0` (pitch back / nose up) -> Note: in standard Mode 2 RC sticks, pushing right stick UP (forward) gives `pitch_stick = +1` to dive forward, OR we explicitly define `ControlInput.pitch` as **pilot nose-down/forward vs nose-up**:
      - Let's keep `ControlInput` crystal clear and unambiguous:
        - `roll`: `-1..+1` (`+1` = roll RIGHT)
        - `pitch`: `-1..+1` (`+1` = pitch FORWARD / NOSE DOWN — intuitive stick-forward = fly forward!)
        - `yaw`: `-1..+1` (`+1` = yaw RIGHT)
      - Therefore inside the flight controller:
        - `target_roll_dps  = +rate(roll)`  (targets `pilot_roll_dps > 0`, i.e. `wz < 0`)
        - `target_pitch_dps = -rate(pitch)` (stick forward `+1` targets `pilot_pitch_dps < 0`, i.e. `wx < 0`, nose down!)
        - `target_yaw_dps   = +rate(yaw)`   (targets `pilot_yaw_dps > 0`, i.e. `wy < 0`)

---

## 2. Standard Betaflight Quad-X Motor Layout (Props-In, Viewed From Above)

Front is `-Z`, Right is `+X`:
- `M0` (Rear-Right):  `r_0 = (+Lx, 0, +Lz)`, spin `CW`  (`s_0 = -1`), reaction yaw torque `+Q_0` around `+Y`
- `M1` (Front-Right): `r_1 = (+Lx, 0, -Lz)`, spin `CCW` (`s_1 = +1`), reaction yaw torque `-Q_1` around `+Y`
- `M2` (Rear-Left):   `r_2 = (-Lx, 0, +Lz)`, spin `CCW` (`s_2 = +1`), reaction yaw torque `-Q_2` around `+Y`
- `M3` (Front-Left):  `r_3 = (-Lx, 0, -Lz)`, spin `CW`  (`s_3 = -1`), reaction yaw torque `+Q_3` around `+Y`

Torque from thrust `T_i` along `+Y_b` is `r_i x [0, T_i, 0] = [-r_iz * T_i, 0, +r_ix * T_i]`:
- `tau_x` (roll-pitch axis, `+` nose UP): `Lz * (T_1 + T_3 - T_0 - T_2)` -> front motors lift nose UP!
- `tau_y` (yaw axis, `+` yaw LEFT): `(Q_0 + Q_3 - Q_1 - Q_2)` -> CW motors (`M0, M3`) yaw LEFT (`+tau_y`)!
- `tau_z` (roll axis, `+` roll LEFT): `Lx * (T_0 + T_1 - T_2 - T_3)` -> right motors (`M0, M1`) roll LEFT (`+tau_z`)!

Normalized Mixer given `(throttle, roll_cmd [+right], pitch_cmd [+noseUp], yaw_cmd [+yawRight])`:
- `u[0] (RR, CW)  = throttle - roll_cmd - pitch_cmd - yaw_cmd`
- `u[1] (FR, CCW) = throttle - roll_cmd + pitch_cmd + yaw_cmd`
- `u[2] (RL, CCW) = throttle + roll_cmd - pitch_cmd + yaw_cmd`
- `u[3] (FL, CW)  = throttle + roll_cmd + pitch_cmd - yaw_cmd`

---

## 3. Canonical IDs

### Drone IDs (6 Real Drones)
1. `nanobuzz_arduino` — NanoBuzz DIY (Arduino Nano + MPU-6050 + 8520 Brushed, ~$39)
2. `tinywhoop_65`     — Meteor65-Class 65mm 1S Brushless TinyWhoop (~$110)
3. `cinewhoop_3`      — CineLog30-Class 3" 4S Ducted Cinewhoop (~$290)
4. `toothpick_35`     — Crux35-Class 3.5" Sub-250g Freestyle (~$185)
5. `freestyle_5`      — Apex5 / Nazgul-Class 5" 6S Pro FPV Freestyle (~$385)
6. `longrange_7`      — Chimera7-Class 7" 6S Li-Ion Mountain Cruiser (~$525)

### Environment IDs (3 Playable 3D Worlds)
1. `bando_park`   — Bando & Tech-Park Arena (outdoor FPV park, dive tower, 10 gates)
2. `maker_loft`   — Maker Loft & Garage (indoor micro/Arduino arena, 8 gates)
3. `alpine_ridge` — Alpine Ridge & Wind Valley (mountain cliff terrain, 10 gates, wind shear)

---

## 4. Shared Environment Collision & Gate Coordinates

Both `backend` physics and `frontend` 3D scenes share identical spawn points, AABB obstacle boxes (`[cx, cy, cz, half_x, half_y, half_z]`), and gate centers/headings so backend NumPy physics and Three.js rendering match pixel-for-pixel:

- **`bando_park`** (flat concrete ground `y = 0`):
  - Spawn: `[0, 0.16, 22]`, yaw `0` (facing `-Z` toward first gate)
  - Obstacles (AABBs):
    - Concrete Dive Tower: `[0, 7.5, -28, 3.0, 7.5, 3.0]`
    - Container A (Left): `[-14, 1.45, 4, 1.5, 1.45, 4.5]`
    - Container B (Right): `[15, 1.45, -6, 1.5, 1.45, 4.5]`
    - Container C (Stacked Upper): `[15, 4.35, -6, 1.5, 1.45, 4.5]`
    - Warehouse Wall Left: `[-26, 3.5, -18, 0.6, 3.5, 10.0]`
    - Warehouse Wall Right: `[26, 3.5, 12, 0.6, 3.5, 10.0]`
    - Launchpad Platform: `[0, 0.06, 22, 1.8, 0.06, 1.8]`
  - 10 Race Gates (`radius_m = 2.2`, dive-tower gates `2.4`): loop around launchpad -> containers -> dive tower arch -> powerloop -> finish.

- **`maker_loft`** (indoor floor `y = 0`, ceiling `y = 7.5`, room bounds `x in [-16, 16]`, `z in [-18, 18]`):
  - Spawn: `[0, 0.12, 12]`, yaw `0`
  - Obstacles (AABBs):
    - Soldering Workbench: `[-9.5, 0.48, 4, 2.8, 0.48, 1.1]`
    - Shelving Rack Left: `[-12.5, 1.8, -6, 0.9, 1.8, 3.6]`
    - Shelving Rack Right: `[12.0, 1.8, -4, 0.9, 1.8, 4.0]`
    - Center Pillar Left: `[-4.5, 3.75, -2, 0.45, 3.75, 0.45]`
    - Center Pillar Right: `[4.5, 3.75, -2, 0.45, 3.75, 0.45]`
    - Table Desk Right: `[8.5, 0.42, 7, 2.2, 0.42, 1.2]`
    - Launchpad Mat: `[0, 0.03, 12, 1.2, 0.03, 1.2]`
    - Loft Walls (North/South/West/East): `[0, 3.75, ±18.5]` (`17.0x3.75x0.5`), `[±16.5, 3.75, 0]` (`0.5x3.75x18.5`)
  - 8 Indoor Hoop Gates (`radius_m = 1.2`).

- **`alpine_ridge`** (procedural analytical heightmap `terrain_y(x, z)` shared between backend & frontend, spawn at `[0, terrain_y(0, 45) + 0.16, 45]`):
  - Analytical terrain height function:
    `terrain_y(x, z) = max(0.0, 12.0 * exp(-((z + 55.0)/35.0)^2) + 4.5 * sin(x * 0.035) * cos(z * 0.025) + 2.2 * cos(x * 0.08 + z * 0.05) + 18.0 * exp(-((x - 42.0)/24.0)^2 - ((z + 40.0)/28.0)^2))`
    flattened around launchpad `(x in [-5, 5], z in [40, 50])` to `y = 2.0`.
  - Obstacles: Radio Relay Tower `[42, 26.0, -40, 1.4, 8.0, 1.4]`, Cliff Observation Deck `[0, 14.5, -52, 4.0, 0.4, 3.0]`, Alpine Helipad `[0, 1.96, 45, 2.6, 0.14, 2.6]`.
  - 10 Valley & Cliff-Dive Gates (`radius_m = 3.2`), all clearing local terrain by > 1.5 m.

---

## 5. REST & WebSocket API Endpoints

- `GET  /api/health`
- `GET  /api/drones`
- `GET  /api/drones/{drone_id}`
- `GET  /api/drones/{drone_id}/firmware`
- `GET  /api/environments`
- `POST /api/analysis/step-response`
- `POST /api/analysis/bode`
- `POST /api/analysis/envelope`
- `POST /api/analysis/what-if`
- `POST /api/blackbox/analyze`
- `GET  /api/blackbox/sessions`
- `GET  /api/blackbox/sessions/{session_id}`
- `POST /api/blackbox/sessions`
- `DELETE /api/blackbox/sessions/{session_id}`
- `GET  /api/presets`
- `POST /api/presets`
- `DELETE /api/presets/{preset_id}`
- `GET  /api/laps`
- `POST /api/laps`
- `GET  /api/challenges`
- `POST /api/challenges/complete`
- `GET  /api/controller-profiles`
- `POST /api/controller-profiles`
- `DELETE /api/controller-profiles/{profile_id}`
- `WS   /ws/sim`

### WebSocket `/ws/sim` Protocol
- Client -> Server:
  - `{"type": "input", "seq": int, "timestamp_ms": float, "control": ControlInput}`
  - `{"type": "config", "drone_id"?: str, "env_id"?: str, "pid"?: PIDConfig, "rates"?: RatesConfig, "wind_ms"?: [float, float, float], "flight_mode"?: "acro"|"angle"|"horizon", "battery_soc"?: float, "payload_kg"?: float, "camera_tilt_deg"?: float}`
  - `{"type": "reset", "position"?: [float, float, float], "yaw_rad"?: float, "fresh_battery"?: bool}`
  - `{"type": "pause", "paused": bool}`
  - `{"type": "record", "action": "start"|"stop", "label"?: str}`
- Server -> Client:
  - `{"type": "state", "seq": int, "echo_ts_ms": float, "state": SimState, "hover_throttle": float, "recording": {"active": bool, "sample_count": int, "session_id"?: str}}`
  - `{"type": "config_ack", "drone_id": str, "env_id": str, "pid": PIDConfig, "rates": RatesConfig, "flight_mode": str, "hover_throttle": float}`
  - `{"type": "record_saved", "session": BlackboxSessionSummary}`
  - `{"type": "error", "detail": str}`
