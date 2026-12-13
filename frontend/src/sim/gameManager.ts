import type { EnvironmentMeta, FlightMode, GateSpec, SimState } from '../types/drone';

export type GameMode = 'free_flight' | 'time_trial' | 'academy';
export type MedalTier = 'none' | 'bronze' | 'silver' | 'gold' | 'ace';

export interface AcademyMission {
  id: string;
  index: number;
  title: string;
  subtitle: string;
  objective: string;
  recommendedDroneId: string;
  recommendedEnvId: string;
  recommendedFlightMode: FlightMode;
  targetDurationS: number;
  tip: string;
}

export const ACADEMY_MISSIONS: AcademyMission[] = [
  {
    id: 'hover_mastery',
    index: 1,
    title: 'Hover Mastery',
    subtitle: 'Altitude & micro-throttle discipline',
    objective: 'Hold a steady hover between 1.2m and 3.8m AGL with low horizontal drift (< 1.4 m/s) for 5.0 seconds.',
    recommendedDroneId: 'freestyle_5',
    recommendedEnvId: 'bando_park',
    recommendedFlightMode: 'angle',
    targetDurationS: 5.0,
    tip: 'With PS5/Xbox Smart-Hover, center stick holds hover automatically — make tiny nudges!',
  },
  {
    id: 'coordinated_turns',
    index: 2,
    title: 'Coordinated Turns',
    subtitle: 'Synchronized roll & yaw banking',
    objective: 'Bank smoothly through 360° of cumulative yaw rotation while flying forward (> 2.2 m/s).',
    recommendedDroneId: 'toothpick_35',
    recommendedEnvId: 'bando_park',
    recommendedFlightMode: 'angle',
    targetDurationS: 12.0,
    tip: 'Lead turns with gentle roll and matching yaw in the same direction to keep the horizon flat.',
  },
  {
    id: 'arduino_drift',
    index: 3,
    title: 'Tame the Arduino Drift',
    subtitle: '250Hz MPU-6050 & 8-bit brushed PWM',
    objective: 'Fly the NanoBuzz DIY Arduino quad above 0.8m AGL for 8.0 continuous seconds without crashing.',
    recommendedDroneId: 'nanobuzz_arduino',
    recommendedEnvId: 'maker_loft',
    recommendedFlightMode: 'angle',
    targetDurationS: 8.0,
    tip: 'Feel the slower 8520 brushed motors and gyro bias drift — counteract smoothly without over-correcting.',
  },
  {
    id: 'whoop_slalom',
    index: 4,
    title: 'Indoor Whoop Slalom',
    subtitle: 'Precision ducted hoop navigation',
    objective: 'Thread through 4 sequential indoor hoop gates in Maker Loft.',
    recommendedDroneId: 'tinywhoop_65',
    recommendedEnvId: 'maker_loft',
    recommendedFlightMode: 'angle',
    targetDurationS: 20.0,
    tip: 'Keep throttle steady through corners and let ducts bounce softly if you clip a hoop.',
  },
  {
    id: 'acro_powerloop',
    index: 5,
    title: 'Acro Powerloop & Recovery',
    subtitle: 'Full 360° inverted maneuver in Acro',
    objective: 'In Acro mode, complete a 320°+ pitch or roll rotation and recover level above 1.5m AGL.',
    recommendedDroneId: 'freestyle_5',
    recommendedEnvId: 'bando_park',
    recommendedFlightMode: 'acro',
    targetDurationS: 10.0,
    tip: 'Climb to 8m, punch throttle slightly, drop throttle at the apex while pulling pitch back, then catch with throttle.',
  },
  {
    id: 'propwash_dive',
    index: 6,
    title: 'Propwash Dive Control',
    subtitle: 'High-altitude dive & clean pullout',
    objective: 'Climb above 11m AGL, enter a fast dive (descent > 4.5 m/s), and recover cleanly above 1.2m AGL without ground impact.',
    recommendedDroneId: 'longrange_7',
    recommendedEnvId: 'alpine_ridge',
    recommendedFlightMode: 'acro',
    targetDurationS: 15.0,
    tip: 'Add gentle forward pitch during pullout so rotors fly into clean air instead of your own turbulent downwash.',
  },
];

export interface GatePassEvent {
  gateIndex: number;
  lapCompleted: boolean;
  lapTimeS?: number;
  medal?: MedalTier;
}

export interface MissionCompletionEvent {
  mission: AcademyMission;
  score: number;
  elapsedS: number;
}

export interface GameHUDState {
  mode: GameMode;
  activeGateIndex: number;
  totalGates: number;
  lapActive: boolean;
  lapElapsedS: number;
  bestLapS: number | null;
  lastLapS: number | null;
  lastMedal: MedalTier;
  splitsS: number[];
  activeMissionId: string | null;
  missionProgress: number;
  missionStatusText: string;
  completedMissionIds: string[];
}

export interface GameTickResult {
  gateEvent: GatePassEvent | null;
  missionEvent: MissionCompletionEvent | null;
  hud: GameHUDState;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function evaluateMedal(lapTimeS: number, medalTimes: Record<string, number>): MedalTier {
  if (typeof medalTimes.ace === 'number' && lapTimeS <= medalTimes.ace) return 'ace';
  if (typeof medalTimes.gold === 'number' && lapTimeS <= medalTimes.gold) return 'gold';
  if (typeof medalTimes.silver === 'number' && lapTimeS <= medalTimes.silver) return 'silver';
  if (typeof medalTimes.bronze === 'number' && lapTimeS <= medalTimes.bronze) return 'bronze';
  return 'none';
}

export class GameManager {
  private mode: GameMode = 'free_flight';
  private env: EnvironmentMeta | null = null;
  private droneId = 'freestyle_5';

  private activeGateIndex = 0;
  private lapActive = false;
  private lapElapsedS = 0;
  private bestLapS: number | null = null;
  private lastLapS: number | null = null;
  private lastMedal: MedalTier = 'none';
  private splitsS: number[] = [];

  private prevPos: [number, number, number] | null = null;
  private gateCooldownS = 0;

  // Academy mission state
  private activeMission: AcademyMission | null = null;
  private completedMissionIds = new Set<string>();
  private missionElapsedS = 0;
  private missionProgress = 0;
  private missionStatusText = '';
  private missionCompletedThisRun = false;

  // Per-mission accumulators
  private hoverAccumS = 0;
  private yawAccumDeg = 0;
  private prevYawDeg: number | null = null;
  private arduinoAirAccumS = 0;
  private slalomGatesCleared = 0;
  private acroFlipAccumDeg = 0;
  private acroFlippedReady = false;
  private diveReachedPeak = false;
  private diveReachedFastDescent = false;

  public setMode(mode: GameMode): void {
    this.mode = mode;
    this.resetRun();
  }

  public setEnvironment(env: EnvironmentMeta): void {
    const changed = this.env?.id !== env.id;
    this.env = env;
    if (changed) {
      this.bestLapS = null;
      this.lastLapS = null;
      this.lastMedal = 'none';
      this.resetRun();
    }
  }

  public setDrone(droneId: string): void {
    this.droneId = droneId;
  }

  public setCompletedMissions(missionIds: string[]): void {
    this.completedMissionIds = new Set(missionIds);
  }

  public startMission(missionId: string): AcademyMission | null {
    const found = ACADEMY_MISSIONS.find((m) => m.id === missionId) ?? null;
    this.activeMission = found;
    if (found) {
      this.mode = 'academy';
    }
    this.resetRun();
    return found;
  }

  public resetRun(): void {
    this.activeGateIndex = 0;
    this.lapActive = false;
    this.lapElapsedS = 0;
    this.splitsS = [];
    this.prevPos = null;
    this.gateCooldownS = 0;

    this.missionElapsedS = 0;
    this.missionProgress = 0;
    this.missionCompletedThisRun = false;
    this.hoverAccumS = 0;
    this.yawAccumDeg = 0;
    this.prevYawDeg = null;
    this.arduinoAirAccumS = 0;
    this.slalomGatesCleared = 0;
    this.acroFlipAccumDeg = 0;
    this.acroFlippedReady = false;
    this.diveReachedPeak = false;
    this.diveReachedFastDescent = false;
    this.missionStatusText = this.activeMission ? this.activeMission.objective : '';
  }

  public update(dt: number, state: SimState): GameTickResult {
    const safeDt = clamp(dt, 0, 0.1);
    if (this.gateCooldownS > 0) {
      this.gateCooldownS = Math.max(0, this.gateCooldownS - safeDt);
    }
    if (this.lapActive && state.armed) {
      this.lapElapsedS += safeDt;
    }

    let gateEvent: GatePassEvent | null = null;
    let missionEvent: MissionCompletionEvent | null = null;

    if (this.env && this.env.gates.length > 0 && this.prevPos && this.gateCooldownS <= 0) {
      const gate = this.env.gates[this.activeGateIndex];
      if (gate && this.didCrossGate(this.prevPos, state.position, gate)) {
        this.gateCooldownS = 0.25;
        const passedIndex = this.activeGateIndex;
        const total = this.env.gates.length;

        if (passedIndex === 0) {
          this.lapActive = true;
          this.lapElapsedS = 0;
          this.splitsS = [0];
          this.activeGateIndex = total > 1 ? 1 : 0;
          gateEvent = { gateIndex: passedIndex, lapCompleted: false };
        } else if (passedIndex === total - 1 && this.lapActive) {
          const lapTime = Math.max(0.1, this.lapElapsedS);
          const medal = evaluateMedal(lapTime, this.env.medal_times_s);
          this.lastLapS = lapTime;
          this.lastMedal = medal;
          if (this.bestLapS === null || lapTime < this.bestLapS) {
            this.bestLapS = lapTime;
          }
          this.splitsS.push(lapTime);
          this.lapActive = false;
          this.activeGateIndex = 0;
          gateEvent = {
            gateIndex: passedIndex,
            lapCompleted: true,
            lapTimeS: lapTime,
            medal,
          };
        } else {
          if (this.lapActive) {
            this.splitsS.push(this.lapElapsedS);
          }
          this.activeGateIndex = (passedIndex + 1) % total;
          gateEvent = { gateIndex: passedIndex, lapCompleted: false };
        }

        if (this.activeMission?.id === 'whoop_slalom') {
          this.slalomGatesCleared += 1;
        }
      }
    }

    if (this.mode === 'academy' && this.activeMission && !this.missionCompletedThisRun) {
      missionEvent = this.evaluateActiveMission(safeDt, state, this.activeMission);
    }

    this.prevPos = [state.position[0], state.position[1], state.position[2]];

    return {
      gateEvent,
      missionEvent,
      hud: this.getHUDState(),
    };
  }

  private didCrossGate(
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    gate: GateSpec,
  ): boolean {
    // Gate plane normal along gate forward (-sin(yaw), 0, -cos(yaw))
    const nx = -Math.sin(gate.yaw_rad);
    const nz = -Math.cos(gate.yaw_rad);

    const d0 = (p0[0] - gate.position[0]) * nx + (p0[2] - gate.position[2]) * nz;
    const d1 = (p1[0] - gate.position[0]) * nx + (p1[2] - gate.position[2]) * nz;

    // Crossed plane in either direction (or touched exact center)
    if ((d0 < 0 && d1 >= 0) || (d0 > 0 && d1 <= 0) || Math.abs(d1) < 0.05) {
      const denom = d1 - d0;
      const t = Math.abs(denom) > 1e-6 ? clamp(-d0 / denom, 0, 1) : 1;
      const ix = p0[0] + (p1[0] - p0[0]) * t;
      const iy = p0[1] + (p1[1] - p0[1]) * t;
      const iz = p0[2] + (p1[2] - p0[2]) * t;

      const dist = Math.hypot(
        ix - gate.position[0],
        iy - gate.position[1],
        iz - gate.position[2],
      );
      return dist <= gate.radius_m * 1.18;
    }
    return false;
  }

  private evaluateActiveMission(
    dt: number,
    state: SimState,
    mission: AcademyMission,
  ): MissionCompletionEvent | null {
    if (state.armed) {
      this.missionElapsedS += dt;
    }

    let done = false;
    switch (mission.id) {
      case 'hover_mastery': {
        const inZone =
          state.armed &&
          state.altitude_agl >= 1.2 &&
          state.altitude_agl <= 3.8 &&
          state.speed_ms < 1.4;
        if (inZone) {
          this.hoverAccumS += dt;
        } else {
          this.hoverAccumS = Math.max(0, this.hoverAccumS - dt * 0.6);
        }
        this.missionProgress = clamp(this.hoverAccumS / 5.0, 0, 1);
        this.missionStatusText = inZone
          ? `Steady hover: ${this.hoverAccumS.toFixed(1)}s / 5.0s`
          : `Fly to 1.2–3.8m AGL & hold steady (${state.altitude_agl.toFixed(1)}m)`;
        done = this.hoverAccumS >= 5.0;
        break;
      }

      case 'coordinated_turns': {
        const yawDeg = state.euler_deg[2];
        if (this.prevYawDeg !== null && state.armed && state.altitude_agl > 0.8 && state.speed_ms >= 2.2) {
          let delta = yawDeg - this.prevYawDeg;
          if (delta > 180) delta -= 360;
          if (delta < -180) delta += 360;
          this.yawAccumDeg += Math.abs(delta);
        }
        this.prevYawDeg = yawDeg;
        this.missionProgress = clamp(this.yawAccumDeg / 360, 0, 1);
        this.missionStatusText = `Banked turn sweep: ${Math.round(this.yawAccumDeg)}° / 360°`;
        done = this.yawAccumDeg >= 360;
        break;
      }

      case 'arduino_drift': {
        const isArduino = this.droneId === 'nanobuzz_arduino';
        if (state.crashed) {
          this.arduinoAirAccumS = 0;
        } else if (state.armed && state.altitude_agl >= 0.8) {
          this.arduinoAirAccumS += dt;
        }
        this.missionProgress = clamp(this.arduinoAirAccumS / 8.0, 0, 1);
        this.missionStatusText = isArduino
          ? `Arduino airborne stability: ${this.arduinoAirAccumS.toFixed(1)}s / 8.0s`
          : `Tip: Switch to NanoBuzz Arduino! Airborne: ${this.arduinoAirAccumS.toFixed(1)}s / 8.0s`;
        done = this.arduinoAirAccumS >= 8.0;
        break;
      }

      case 'whoop_slalom': {
        this.missionProgress = clamp(this.slalomGatesCleared / 4, 0, 1);
        this.missionStatusText = `Indoor hoops cleared: ${this.slalomGatesCleared} / 4`;
        done = this.slalomGatesCleared >= 4;
        break;
      }

      case 'acro_powerloop': {
        if (state.crashed || state.altitude_agl < 0.25) {
          this.acroFlipAccumDeg = 0;
          this.acroFlippedReady = false;
        } else if (state.armed && state.flight_mode === 'acro') {
          const spinRate = Math.max(Math.abs(state.gyro_dps[0]), Math.abs(state.gyro_dps[1]));
          if (spinRate > 95) {
            this.acroFlipAccumDeg += spinRate * dt;
          }
          if (this.acroFlipAccumDeg >= 320) {
            this.acroFlippedReady = true;
          }
          const upright = Math.abs(state.euler_deg[0]) < 28 && Math.abs(state.euler_deg[1]) < 32;
          if (this.acroFlippedReady && upright && state.altitude_agl >= 1.5) {
            done = true;
          }
        }
        this.missionProgress = done
          ? 1
          : this.acroFlippedReady
            ? 0.85
            : clamp((this.acroFlipAccumDeg / 320) * 0.8, 0, 0.8);
        this.missionStatusText =
          state.flight_mode !== 'acro'
            ? 'Switch to ACRO mode (Triangle / Y / M) to begin loop!'
            : this.acroFlippedReady
              ? 'Flip complete! Level out cleanly above 1.5m AGL'
              : `Acro rotation: ${Math.round(this.acroFlipAccumDeg)}° / 320°`;
        break;
      }

      case 'propwash_dive': {
        if (state.crashed || state.collided) {
          this.diveReachedPeak = false;
          this.diveReachedFastDescent = false;
        } else if (state.armed) {
          if (state.altitude_agl >= 11.0) {
            this.diveReachedPeak = true;
          }
          if (this.diveReachedPeak && state.velocity[1] <= -4.5) {
            this.diveReachedFastDescent = true;
          }
          if (
            this.diveReachedFastDescent &&
            state.velocity[1] > -1.0 &&
            state.altitude_agl >= 1.2 &&
            state.altitude_agl <= 9.0
          ) {
            done = true;
          }
        }
        this.missionProgress = done
          ? 1
          : this.diveReachedFastDescent
            ? 0.72
            : this.diveReachedPeak
              ? 0.4
              : clamp((state.altitude_agl / 11.0) * 0.35, 0, 0.35);
        this.missionStatusText = !this.diveReachedPeak
          ? `Climb above 11m AGL (${state.altitude_agl.toFixed(1)}m)`
          : !this.diveReachedFastDescent
            ? 'Dive fast downward (> 4.5 m/s descent)!'
            : 'Pull out cleanly above 1.2m AGL without touching ground!';
        break;
      }
    }

    if (done) {
      this.missionCompletedThisRun = true;
      this.missionProgress = 1;
      this.completedMissionIds.add(mission.id);
      const speedBonus = clamp(mission.targetDurationS / Math.max(1, this.missionElapsedS), 0.7, 1.0);
      const score = Math.round(70 + 30 * speedBonus);
      this.missionStatusText = `Mission Complete! Score: ${score}/100`;
      return {
        mission,
        score,
        elapsedS: this.missionElapsedS,
      };
    }

    return null;
  }

  public getHUDState(): GameHUDState {
    return {
      mode: this.mode,
      activeGateIndex: this.activeGateIndex,
      totalGates: this.env?.gates.length ?? 0,
      lapActive: this.lapActive,
      lapElapsedS: this.lapElapsedS,
      bestLapS: this.bestLapS,
      lastLapS: this.lastLapS,
      lastMedal: this.lastMedal,
      splitsS: [...this.splitsS],
      activeMissionId: this.activeMission?.id ?? null,
      missionProgress: this.missionProgress,
      missionStatusText: this.missionStatusText,
      completedMissionIds: Array.from(this.completedMissionIds),
    };
  }
}
