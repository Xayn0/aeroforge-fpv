# AeroForge FPV — State-of-the-Art Drone Simulator, 3D Visualizer & Engineering Workbench

AeroForge FPV combines a **6-DOF NumPy/SciPy quadrotor physics engine**, **Three.js WebGL2 flight simulator & racing/academy game**, **PS5 DualSense & Xbox One controller support**, and an **interactive hardware engineering workbench** covering 6 real-world drones — from a **$39 DIY Arduino Nano brushed quad** up to a **6S 7" Li-Ion long-range cruiser**.

## Quick Start (Windows)

```powershell
.\start.ps1
```

This launches:
- **Backend (FastAPI + Python NumPy/SciPy + SQLite + WebSocket)**: `http://127.0.0.1:8000`
- **Frontend (Vite + React + Three.js WebGL2)**: `http://127.0.0.1:5173`

Or run them manually in two terminals:

```powershell
# Terminal 1 — Backend
cd backend
pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — Frontend
cd frontend
npm install
npm run dev
```

## Fleet (6 Real Drones)

| ID | Drone | Architecture | AUW | TWR | Est. Cost |
|---|---|---|---|---|---|
| `nanobuzz_arduino` | **NanoBuzz DIY (Arduino Nano)** | ATmega328P + MPU-6050 + SI2302 MOSFET (250 Hz) | 68 g | 1.85:1 | ~$39 |
| `tinywhoop_65` | **Meteor65-Class 1S TinyWhoop** | F4 1S AIO + Betaflight 4.5 (Ducted) | 31 g | 4.20:1 | ~$110 |
| `cinewhoop_3` | **CineLog30-Class 3" 4S Cinewhoop** | F722 AIO 35A + Betaflight 4.5 (Ducted) | 255 g | 4.80:1 | ~$290 |
| `toothpick_35` | **Crux35-Class 3.5" Sub-250g** | F411 AIO 20A + Betaflight 4.5 | 178 g | 7.50:1 | ~$185 |
| `freestyle_5` | **Apex5 / Nazgul 5" 6S Freestyle** | F722 + 55A BLHeli_32 4-in-1 + Betaflight 4.5 | 645 g | 10.60:1 | ~$385 |
| `longrange_7` | **Chimera7-Class 7" 6S Li-Ion Cruiser** | F722 + M10 GPS + 21700 Li-Ion + Betaflight 4.5 | 1160 g | 5.40:1 | ~$525 |

## Controller Support (PS5 DualSense / Xbox One / Keyboard Fallback)

Plug in a **PS5 DualSense** or **Xbox One/Series** controller via USB or Bluetooth (standard Gamepad API):
- **Smart Hover-Center (Default)**: Centering the spring-loaded left stick automatically holds the active drone's loaded hover throttle (`~0.21` for 5" 6S, `~0.80` for NanoBuzz), solving console self-centering sticks immediately.
- **Trigger-Assisted**: `R2`/`RT` controls throttle (`0–100%`), `L2`/`LT` engages hover/AirMode assist.
- **Raw Mode 2**: Full `0–100%` stick travel for RC USB radios or experienced pilots.
- **Haptic Rumble**: Motor load, propwash turbulence, and collision impacts drive dual-rumble feedback.
- **Bindings**: `Cross`/`A` Arm/Disarm · `Triangle`/`Y` Angle/Horizon/Acro · `Square`/`X` Camera (`FPV` / `Chase` / `LOS` / `Force Vectors`) · `Circle`/`B` Reset · `D-Pad Up/Down` Camera Tilt · `R1`/`Share` Blackbox Record.
- **Keyboard Fallback**: `W`/`S` Throttle · `A`/`D` Yaw · `Arrow Keys` or `I/J/K/L` Pitch & Roll · `Space` Hover Snap · `F` Arm · `M` Mode · `C` Camera · `R` Reset · `B` Record.

## Workspaces

1. **Flight Deck**: Real-time 6-DOF WebGL2 flight across 3 worlds (`bando_park`, `maker_loft`, `alpine_ridge`) with Free Flight, 10-gate Time-Trial Racing (SQLite leaderboards), 6 Flight Academy missions, live Setpoint-vs-Gyro oscilloscope, 3D force vector arrows, and Quick Tune drawer.
2. **Drone Hangar**: Side-by-side fleet comparator, 6-axis performance radar, and 30-second engineering insights.
3. **Blueprint & PCB Studio**: Interactive clickable system wiring diagram (VBat, 5V, DShot, PWM, I2C, UART, Video), 2-layer / 4-layer PCB trace & component viewer (including the 45×45 mm NanoBuzz SI2302 MOSFET + 1N5819 flyback shield), filterable BOM with real links, step-by-step assembly checklist, and downloadable `nanobuzz_fc.ino` / Betaflight CLI dumps.
4. **Physics & Control Lab**: Interactive KaTeX equations, SciPy closed-loop step response & Bode stability margins, What-If battery/prop/payload swaps, and NumPy FFT Blackbox analyzer.
5. **Learning Hub**: Fast-track curriculum covering Frame×KV×Cells scaling, Brushed MOSFET vs Brushless ESCs, interactive PID tuning diagnostics, LiPo vs Li-Ion chemistry, and radio/video stack guides.
6. **Controller Studio**: Live animated PS5/Xbox controller visualizer, Betaflight Actual Rates curve editor, haptic tester, and SQLite profile persistence.

## Verification

```powershell
# Backend tests (physics, SciPy analysis, catalog, SQLite, REST & WebSocket)
cd backend
pytest -v

# Frontend typecheck, Vitest unit tests & production build
cd frontend
npx tsc -b --noEmit
npx vitest run
npm run build
```
