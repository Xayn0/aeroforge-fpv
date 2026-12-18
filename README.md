# AeroForge FPV

A browser quadrotor flight simulator with a Python physics backend, a rate-loop analysis lab and
reference material for six representative FPV drone builds.

**Live demo:** https://aeroforge-fpv-production.up.railway.app (Railway, keyboard or gamepad needed to fly)

![Flight deck, chase camera over the Bando park course](docs/screenshots/flight-deck.png)

| Rate-loop tuning lab | Wiring diagram |
| --- | --- |
| ![Step response and Bode plot for the 5" freestyle build](docs/screenshots/physics-lab.png) | ![System wiring diagram of the 5" freestyle build](docs/screenshots/blueprint-wiring.png) |

## What it does

- **Flight deck**: fly a quadrotor in three 3D environments (outdoor park, indoor workshop, alpine
  terrain) with keyboard or a PS5/Xbox controller, in acro, angle or horizon mode. Free flight, a
  gate time trial (lap times are stored in SQLite and served at `GET /api/laps`; there is no
  leaderboard view yet) and six short training missions. The physics runs in
  Python over a WebSocket; a TypeScript port of the same model takes over when the backend is slow
  or offline.
- **Physics lab**: the equations of the model with live values for the selected drone, a
  closed-loop step response and Bode plot (gain/phase margin) of the rate loop as you change PID
  gains, battery or prop what-ifs, and an FFT view of recorded flights ("blackbox").
- **Hangar and blueprint views**: specs, wiring diagram, parts list, build steps and a generated
  firmware file for each of the six builds.
- **Controller studio**: gamepad test view, Betaflight "Actual" rates editor, stick-mode and
  throttle-mapping options, profiles saved in SQLite.

The six drones are *representative builds* of common FPV classes (65 mm whoop, 3" cinewhoop,
3.5" toothpick, 5" freestyle, 7" long range) plus an Arduino Nano brushed micro-quad. Their specs,
weights and prices are estimates, not measurements of specific products. See
[Limitations](#limitations).

## How it works

### Frames

World frame is Three.js's right-handed Y-up (`+X` right, `+Y` up, `-Z` forward). The body frame is
`+X` right, `+Y` up (thrust axis), `-Z` nose. Quaternions are `[x, y, z, w]` and rotate body vectors
into the world frame. All sign conventions are listed in [docs/CONTRACT.md](docs/CONTRACT.md).

### Rigid body

Newton-Euler equations for a rigid body with diagonal inertia `J` (Mahony, Kumar and Corke 2012;
Beard and McLain 2012, ch. 3):

```
m dv/dt = R(q) [0, ΣTᵢ, 0]ᵀ + F_drag + m g
J dω/dt = τ − ω × (J ω)
dq/dt   = ½ q ⊗ [ω, 0]
```

Integrated with classic fourth-order Runge-Kutta at ≥ 480 Hz (each frame is split into sub-steps),
renormalising the quaternion at every stage. Drag is a linear plus quadratic term per body axis,
`F = −c v_rel − 0.12 c v_rel |v_rel|`, with `v_rel` the velocity relative to the wind; rotation is
damped the same way.

### Rotors and motors

Quad-X in Betaflight's "props in" order (M0 rear-right CW, M1 front-right CCW, M2 rear-left CCW,
M3 front-left CW):

```
Tᵢ = k_T ωᵢ² · k_GE          Qᵢ = k_Q ωᵢ²
τ_x = L_z (T₁ + T₃ − T₀ − T₂)       (pitch, + nose up)
τ_z = L_x (T₀ + T₁ − T₂ − T₃)       (roll)
τ_y = Q₀ + Q₃ − Q₁ − Q₂             (yaw from prop drag)
dωᵢ/dt = (ω_cmd,i − ωᵢ) / τ_m       (solved exactly per step)
```

The command maps linearly from idle to a top speed that scales with the battery's terminal voltage.
Close to the ground, thrust is multiplied by the Cheeseman-Bennett factor
`k_GE = 1 / (1 − (R / 4z)²)` (Cheeseman and Bennett 1955), floored and faded out between 2.5 R and
4 R. Propwash (descending through the own wake) is a heuristic roll/pitch disturbance, not a
vortex-ring model.

### Battery

Per-cell open-circuit voltage is interpolated from a state-of-charge table (separate LiPo and
Li-Ion curves). The pack is a voltage source with internal resistance: given the electrical power
`P = P_shaft / η + P_avionics`, the solver solves `V = V_oc − I R` and `P = V I` for the current and
integrates it into the used capacity.

### Flight controller

A Betaflight-style rate controller:

- Stick to rate setpoint with Betaflight's "Actual" rates curve (`applyActualRates` in
  [`rc.c`](https://github.com/betaflight/betaflight/blob/master/src/main/fc/rc.c)).
- Angle mode adds an outer P loop from attitude error to rate; horizon blends angle and acro by
  stick deflection.
- Per-axis PID with feedforward: P on error, I with anti-windup and "I-term relax", D on the
  measurement through a PT1 low-pass, feedforward on the setpoint derivative, and throttle PID
  attenuation. The gain scales are Betaflight's `PTERM_SCALE`, `ITERM_SCALE`, `DTERM_SCALE` and
  `FEEDFORWARD_SCALE` ([`pid.h`](https://github.com/betaflight/betaflight/blob/master/src/main/flight/pid.h))
  so typical Betaflight gains give sensible behaviour. Yaw gains get an extra factor of 2.2, which
  is a choice of this project, not a Betaflight constant.
- Quad-X mixer with AirMode-style desaturation.
- Gyro noise and bias are Gaussian. The Arduino build runs the loop at 250 Hz, quantises PWM to
  8 bits, adds a MOSFET dead band and a random-walk gyro drift.

Wind gusts are a first-order Gauss-Markov process around the mean wind, a simplification of the
Dryden model.

### Drone parameters

Each drone's JSON file lists design targets (mass, thrust-to-weight ratio, motor KV, cells, prop
size, top speed, ...). `backend/app/catalog/derive.py` solves the simulator constants from them:
`ω_max = KV · 4.2 V · cells · load_factor`, `k_T` so that `4 k_T ω_max² = TWR · m g`,
`k_Q = k_T (C_Q/C_T) D` from the usual propeller coefficients, inertia from point-mass motors plus a
plate-shaped body, and drag coefficients that balance thrust at the target top speed. The numbers
are self-consistent by construction, but they are estimates rather than bench data.

### Analysis lab

- **Step response**: single-axis rate loop linearised around hover, `G(s) = b / ((τ_m s + 1)(s + d))`,
  with the same discrete PID as the simulator, simulated at ≥ 1 kHz.
- **Bode plot and margins**: `C(s) = K_p + K_i/s + K_d s/(s/ω_d + 1)` times `G(s)` and a first-order
  Padé approximation of the loop delay, evaluated with `scipy.signal`. Gain and phase margin,
  crossover and closed-loop bandwidth are read from the frequency response.
- **Blackbox FFT**: flights recorded on the Python solver at 240 Hz are stored in SQLite and
  analysed with a Hann-windowed NumPy FFT of the gyro signals.

### Two solvers

`backend/app/physics` is the reference. `frontend/src/sim/physics` is a module-by-module TypeScript
port used when the WebSocket is down or lags. `backend/scripts/export_frontend_data.py` exports the
catalog and three reference trajectories from Python; a Vitest suite replays them and requires the
TypeScript solver to stay within 1 mm and 1 mm/s after 3 s of flight, and a backend test fails when
the exported files are stale. The only intended difference is the random-number generator, so noisy
runs agree statistically, not sample by sample.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (React + Three.js)"]
    UI[Workspaces] --> Loop[Flight loop<br/>requestAnimationFrame]
    Loop --> Scene[Three.js scene]
    Loop --> TS[TypeScript solver<br/>fallback]
  end
  Loop <-->|"WebSocket /ws/sim<br/>inputs / states"| WS
  UI -->|REST /api| API
  subgraph Backend["FastAPI backend (Python 3.12)"]
    WS[sim_ws] --> Sim[SimulationSession<br/>NumPy RK4 + flight controller]
    API[REST routers] --> Lab[Control lab<br/>SciPy + NumPy FFT]
    API --> Cat[Catalog<br/>JSON + derived physics]
    API --> DB[(SQLite)]
    Sim --> Cat
  end
```

In production the backend also serves the built frontend, so the app is a single container.

## Tech stack

- **Backend**: Python 3.12, FastAPI, Pydantic, NumPy, SciPy, SQLite (stdlib `sqlite3`), Uvicorn.
- **Frontend**: TypeScript, React 19, Vite, Three.js, Tailwind CSS 4, KaTeX.
- **Tooling**: pytest, ruff, Vitest, ESLint, Prettier, GitHub Actions, Docker, Railway.

## Run locally

Requires Python 3.12+ and Node 22+.

```bash
git clone https://github.com/Xayn0/aeroforge-fpv.git
cd aeroforge-fpv

# Backend (terminal 1)
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn app.main:app --port 8000

# Frontend (terminal 2)
cd frontend
npm ci
npm run dev                        # http://127.0.0.1:5173, proxies /api and /ws to :8000
```

On Windows, `start.ps1` starts both servers.

Single process, as deployed: build the frontend once (`npm run build` in `frontend/`) and the
backend serves it at http://127.0.0.1:8000.

Docker:

```bash
docker build -t aeroforge-fpv .
docker run -p 8000:8000 aeroforge-fpv
```

The SQLite file defaults to `backend/drones.db`; set `AEROFORGE_DB_PATH` to put it elsewhere.

**Controls (keyboard)**: `F` arm, `W`/`S` throttle, `A`/`D` yaw, arrow keys pitch and roll, `Space`
snap to hover throttle, `M` flight mode, `C` camera, `R` reset, `B` record a blackbox log.

## Testing

```bash
cd backend && ruff check . && ruff format --check . && pytest        # 105 tests
cd frontend && npm run typecheck && npm run lint && npm run format:check && npm test && npm run build   # 24 tests
```

CI runs the same commands on every push and pull request. Highlights:

- `tests/test_physics_closed_form.py`: free fall, terminal velocity, `g tan θ` acceleration for
  tilted hover thrust, linear yaw spin-up, energy and angular-momentum conservation of a torque-free
  asymmetric body, hover thrust equals weight, yaw torque from prop drag, first-order motor lag,
  Cheeseman-Bennett ground effect, a P-only rate loop against its analytic step response, and
  closed-loop hover and rate tracking in the full 6-DOF simulation.
- `tests/test_catalog.py`: schema validation of the drone data files and the physics derivation.
- `frontend/src/sim/__tests__/backendParity.test.ts`: TypeScript solver against the Python
  reference runs.

## Project structure

```
backend/
  app/
    physics/        rigid body, propulsion + battery, flight controller, simulation session
    analysis/       step response, Bode/margins, what-if envelopes, blackbox FFT
    catalog/        drone data (JSON), schema, physics derivation, PCB and firmware generators
    routers/        REST endpoints and the /ws/sim WebSocket
    db.py           SQLite storage (blackbox logs, laps, presets, controller profiles)
  scripts/          export of catalog and reference runs for the frontend
  tests/
frontend/src/
  sim/physics/      TypeScript port of the solver
  engine3d/         Three.js drone models, environments, effects
  components/       workspaces (flight deck, hangar, blueprint, lab, learning, controller)
  input/            keyboard and gamepad handling
docs/CONTRACT.md    frames, sign conventions, IDs, API and WebSocket protocol
```

## Limitations

- **Estimated parameters.** There is no measured motor, prop or battery data behind the six drones.
  Masses, thrust-to-weight ratios, top speeds, internal resistances and prices are plausible
  estimates for each class; the physics constants are derived from them.
- **Model fidelity.** No blade-element or inflow model, no rotor gyroscopic torque or blade flapping,
  no ESC/motor electrical dynamics. Propwash is a heuristic, wind gusts are a simplified Dryden-like
  process, collisions treat the drone as a flat disc against axis-aligned boxes.
- **Generated artefacts.** The PCB views are generated teaching diagrams, not real boards; the
  NanoBuzz carrier board was never fabricated. The Arduino sketch compiles for the Nano
  (`arduino-cli compile --fqbn arduino:avr:nano`) but has never run on hardware or flown. The
  Betaflight CLI files use Betaflight 4.5 syntax but were not exported from a flight controller.
  Parts-list links are supplier search pages.
- **Scale.** Every WebSocket connection runs its own Python simulation (about 3.5 ms of CPU per
  60 Hz frame on a laptop). There is no authentication; the SQLite database is shared by all
  visitors and is lost on redeploy unless the host mounts a volume.
- **Input.** Flying needs a keyboard or a gamepad (Gamepad API); there are no touch controls, so on
  phones only the non-flight workspaces are useful.

## References

- R. Mahony, V. Kumar, P. Corke, "Multirotor Aerial Vehicles: Modeling, Estimation, and Control of
  Quadrotor," *IEEE Robotics & Automation Magazine*, 19(3), 2012.
- R. W. Beard, T. W. McLain, *Small Unmanned Aircraft: Theory and Practice*, Princeton University
  Press, 2012.
- I. C. Cheeseman, W. E. Bennett, "The Effect of the Ground on a Helicopter Rotor in Forward
  Flight," Aeronautical Research Council R&M 3021, 1955.
- Betaflight source: rates in `src/main/fc/rc.c`, PID scales in `src/main/flight/pid.h`
  (https://github.com/betaflight/betaflight) and the documentation at https://betaflight.com/docs.
- MIL-F-8785C, *Flying Qualities of Piloted Airplanes* (Dryden turbulence model), 1980.

## License

[MIT](LICENSE) © 2026 Zayn Alboudi
