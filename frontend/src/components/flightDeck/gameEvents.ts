/** Side effects of a game tick: gate highlight, chimes and rumble, lap and mission results saved to the backend. */
import { completeChallenge, createLap } from '../../api/client';
import type { DroneSceneEngine } from '../../engine3d/DroneSceneEngine';
import type { ControllerEngine, ControllerSettings } from '../../input/controllerEngine';
import type { DroneAudioEngine } from '../../sim/audioEngine';
import type { GameMode, GameTickResult, MedalTier } from '../../sim/gameManager';
import type { DroneSpec, EnvironmentMeta, InputDeviceKind, SimState } from '../../types/drone';

export interface GameTickContext {
  live: {
    lastActiveGate: number;
    gameMode: GameMode;
    ctrl: ControllerSettings;
    deviceKind: InputDeviceKind;
    completedMissions: string[];
  };
  engine: DroneSceneEngine | null;
  audio: DroneAudioEngine;
  pad: ControllerEngine;
  notify: (text: string, tone?: 'info' | 'ok' | 'warn' | 'error') => void;
  drone: DroneSpec;
  env: EnvironmentMeta;
  /** Remembers the last gate chime so a held frame cannot play it twice. */
  audioCache: { gate: number };
}

export function applyGameTick(tick: GameTickResult, state: SimState, c: GameTickContext): void {
  if (tick.hud.activeGateIndex !== c.live.lastActiveGate) {
    c.live.lastActiveGate = tick.hud.activeGateIndex;
    c.engine?.setActiveGate(tick.hud.activeGateIndex);
  }
  if (
    tick.gateEvent &&
    c.live.gameMode !== 'free_flight' &&
    c.audioCache.gate !== tick.gateEvent.gateIndex + state.sim_time
  ) {
    c.audioCache.gate = tick.gateEvent.gateIndex + state.sim_time;
    c.audio.playGateChime(tick.gateEvent.gateIndex, tick.gateEvent.lapCompleted);
    c.pad.triggerRumble(0.15, 0.35, 60, c.live.ctrl);
    const ge = tick.gateEvent;
    if (ge.lapCompleted && ge.lapTimeS != null) {
      const medal: MedalTier = ge.medal ?? 'none';
      c.notify(
        `Lap ${ge.lapTimeS.toFixed(2)} s · ${medal === 'none' ? 'no medal' : medal.toUpperCase()}`,
        medal === 'none' ? 'info' : 'ok',
      );
      createLap({
        env_id: c.env.id,
        drone_id: c.drone.id,
        lap_time_s: ge.lapTimeS,
        medal,
        input_device: c.live.deviceKind,
      }).catch(() => undefined);
    }
  }
  if (tick.missionEvent) {
    const me = tick.missionEvent;
    c.notify(`Mission complete: ${me.mission.title} · ${me.score}/100`, 'ok');
    c.audio.playGateChime(7, true);
    c.live.completedMissions = Array.from(new Set([...c.live.completedMissions, me.mission.id]));
    completeChallenge({
      challenge_id: me.mission.id,
      drone_id: c.drone.id,
      score: me.score,
      elapsed_s: me.elapsedS,
    }).catch(() => undefined);
  }
}
