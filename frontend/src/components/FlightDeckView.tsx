import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gauge, Maximize2, Monitor, RotateCcw, SlidersHorizontal, Video } from 'lucide-react';
import type {
  CameraMode,
  ControlInput,
  DroneSpec,
  EnvironmentMeta,
  FlightMode,
  OsdStyle,
  PIDConfig,
  PhysicsParams,
  SimState,
} from '../types/drone';
import { DroneSceneEngine } from '../engine3d/DroneSceneEngine';
import { LocalDroneSimulator } from '../sim/localPhysics';
import { DroneAudioEngine } from '../sim/audioEngine';
import { ACADEMY_MISSIONS, GameManager } from '../sim/gameManager';
import type { GameHUDState, GameMode, MedalTier } from '../sim/gameManager';
import { ControllerEngine } from '../input/controllerEngine';
import type { ControllerActionEvent } from '../input/controllerEngine';
import { KeyboardEngine } from '../input/keyboardEngine';
import { SimWebSocketClient, completeChallenge, createLap, fetchChallenges } from '../api/client';
import type { SimConfigPayload } from '../api/client';
import { useApp } from '../state/AppContext';
import type { FlightLaunch } from '../state/AppContext';
import { clamp, useLocalStorage } from '../lib/ui';
import FpvHud from './FpvHud';
import type { HudData } from './FpvHud';
import MiniScope from './MiniScope';
import type { MiniScopeHandle } from './MiniScope';
import QuickTuneDrawer from './QuickTuneDrawer';

interface Tune {
  droneId: string;
  pid: PIDConfig;
  windMs: number;
  tilt: number;
  flightMode: FlightMode;
  payloadKg: number;
}

const CAMERA_ORDER: CameraMode[] = ['fpv', 'chase', 'los', 'vectors'];
const MODE_ORDER: FlightMode[] = ['angle', 'horizon', 'acro'];
const OSD_ORDER: OsdStyle[] = ['digital', 'analog', 'minimal'];

function windVector(env: EnvironmentMeta, speed: number): [number, number, number] {
  const [x, y, z] = env.default_wind_ms;
  const mag = Math.hypot(x, y, z);
  if (mag < 1e-6) return [speed, 0, -speed * 0.4];
  const f = speed / mag;
  return [x * f, y * f, z * f];
}

function freshTune(drone: DroneSpec, env: EnvironmentMeta): Tune {
  return {
    droneId: drone.id,
    pid: structuredClone(drone.default_pid),
    windMs: Math.hypot(...env.default_wind_ms),
    tilt: drone.physics.camera_tilt_deg,
    flightMode: 'angle',
    payloadKg: 0,
  };
}

export default function FlightDeckView({ active }: { active: boolean }) {
  const app = useApp();
  const { drone, env, drones, envs, solver, muted, ctrlSettings, ratesOverride, launch } = app;
  const ready = !!drone && !!env;

  // ── long-lived engines (stable for the lifetime of the view) ──────────────
  const [kbd] = useState(() => new KeyboardEngine());
  const [pad] = useState(() => new ControllerEngine());
  const [audio] = useState(() => new DroneAudioEngine());
  const [game] = useState(() => new GameManager());
  const [ws] = useState(() => new SimWebSocketClient());
  const [local] = useState(() => new LocalDroneSimulator());

  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<DroneSceneEngine | null>(null);
  const scopeRef = useRef<MiniScopeHandle>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // ── UI state ──────────────────────────────────────────────────────────────
  const [tune, setTune] = useState<Tune | null>(null);
  const [cameraMode, setCameraMode] = useState<CameraMode>('fpv');
  const [osd, setOsd] = useLocalStorage<OsdStyle>('aeroforge.osd', 'digital');
  const [gameMode, setGameModeState] = useState<GameMode>('free_flight');
  const [missionId, setMissionId] = useState<string>(ACADEMY_MISSIONS[0].id);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hud, setHud] = useState<HudData | null>(null);
  const [recording, setRecording] = useState({ active: false, samples: 0 });
  const [wsConnected, setWsConnected] = useState(false);

  const rates = ratesOverride ?? drone?.default_rates ?? null;
  const pendingMode = useRef<FlightMode | null>(null);
  // Ids the server session already knows about on the *current* socket. Mid-flight tune edits must not
  // resend drone_id/env_id: the server treats those as a drone/env switch and resets (disarms) the flight.
  const lastWsIdsRef = useRef({ droneId: '', envId: '' });
  // Hardware what-if physics currently loaded into the local solver (null = stock catalog physics).
  const physicsOverrideRef = useRef<PhysicsParams | null>(null);
  // Collision rumble is edge-triggered so stale / held frames never re-fire it.
  const prevCollidedRef = useRef(false);
  const prevRumbleSimTimeRef = useRef(-1);

  // ── refs mirrored from React state so the rAF loop never re-subscribes ───
  const live = useRef({
    drone,
    env,
    tune,
    cameraMode,
    solver,
    ctrl: ctrlSettings,
    gameMode,
    missionId,
    recording,
    armed: false,
    hover: 0.4,
    deviceKind: 'keyboard' as HudData['deviceKind'],
    wsState: null as null | { state: SimState; rtt: number; t: number },
    wsLive: false,
    lastState: null as SimState | null,
    lastActiveGate: -1,
    drones,
    completedMissions: [] as string[],
  });
  live.current.drone = drone;
  live.current.env = env;
  live.current.tune = tune;
  live.current.cameraMode = cameraMode;
  live.current.solver = solver;
  live.current.ctrl = ctrlSettings;
  live.current.gameMode = gameMode;
  live.current.missionId = missionId;
  live.current.recording = recording;
  live.current.drones = drones;

  const {
    notify,
    setArmed,
    setSolverLatencyMs,
    setLiveSolver,
    setDroneId,
    setEnvId,
    setRatesOverride,
    setCtrlSettings,
    setSolver,
    consumeLaunch,
  } = app;

  // Action handlers read the freshest props through a ref (updated every render).
  const actions = useRef<{ run: (e: ControllerActionEvent) => void }>({ run: () => undefined });

  // ── engine lifecycle ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!ready || !containerRef.current || !drone || !env) return;
    let eng: DroneSceneEngine | null = null;
    try {
      eng = new DroneSceneEngine({
        container: containerRef.current,
        drone,
        env,
        cameraMode: live.current.cameraMode,
        cameraTiltDeg: drone.physics.camera_tilt_deg,
      });
      engineRef.current = eng;
      setWebglError(null);
    } catch (e) {
      setWebglError(e instanceof Error ? e.message : 'WebGL could not start');
    }
    return () => {
      eng?.dispose();
      if (engineRef.current === eng) engineRef.current = null;
    };
    // The engine is created once per mount; drone/env swaps use setDrone/setEnvironment below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // WebSocket to the Python solver (auto-reconnects; local RK4 covers gaps).
  useEffect(() => {
    ws.connect(
      (state, rttMs, rec, hoverThrottle) => {
        live.current.wsState = { state, rtt: rttMs, t: performance.now() };
        if (hoverThrottle !== undefined && live.current.solver === 'python') live.current.hover = hoverThrottle;
        setRecording((prev) =>
          prev.active === rec.active && prev.samples === rec.sample_count
            ? prev
            : { active: rec.active, samples: rec.sample_count },
        );
      },
      (connected) => {
        // Every (re)connection starts a fresh server session: the first config must carry drone_id + env_id.
        lastWsIdsRef.current = { droneId: '', envId: '' };
        setWsConnected(connected);
        if (!connected) live.current.wsState = null;
      },
      (session) => notify(`Blackbox saved · ${session.label || 'flight'} (${session.duration_s.toFixed(1)} s)`, 'ok'),
      (ack) => {
        if (live.current.solver === 'python') live.current.hover = ack.hover_throttle;
      },
      (detail) => notify(detail, 'error'),
    );
    return () => ws.disconnect();
  }, [ws, notify]);

  // Freeze the authoritative solver while the Flight Deck is not visible (other workspace / hidden tab)
  // and disarm, so the drone can never keep flying off with no pilot input.
  useEffect(() => {
    const sync = () => {
      const paused = !active || document.hidden;
      ws.sendPause(paused);
      if (paused) {
        live.current.armed = false;
        setArmed(false);
        audio.silence();
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [active, ws, audio, setArmed]);

  // Audio: unlock on the first gesture anywhere, honour the global mute.
  useEffect(() => {
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      audio.dispose();
    };
  }, [audio]);
  useEffect(() => audio.setMuted(muted), [audio, muted]);

  // Completed academy missions (persisted in SQLite).
  useEffect(() => {
    fetchChallenges()
      .then((rows) => {
        const ids = Array.from(new Set(rows.map((r) => r.challenge_id)));
        live.current.completedMissions = ids;
        game.setCompletedMissions(ids);
      })
      .catch(() => undefined);
  }, [game, app.backend.online]);

  // ── drone / environment switching ────────────────────────────────────────
  useEffect(() => {
    if (!drone || !env) return;
    local.switchDrone(drone);
    local.switchEnvironment(env);
    physicsOverrideRef.current = null;
    engineRef.current?.setDrone(drone);
    engineRef.current?.setEnvironment(env);
    game.setDrone(drone.id);
    game.setEnvironment(env);
    live.current.armed = false;
    live.current.lastActiveGate = -1;
    setArmed(false);
    setTune({ ...freshTune(drone, env), flightMode: pendingMode.current ?? 'angle' });
    pendingMode.current = null;
    scopeRef.current?.clear();
    // Keyed on ids: a catalog refresh with identical ids must not reset a flight in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drone?.id, env?.id, local, game, setArmed]);

  // Push tune → both solvers + scene.
  useEffect(() => {
    if (!drone || !env || !tune || tune.droneId !== drone.id || !rates) return;
    const wind = windVector(env, tune.windMs);
    const cfg: SimConfigPayload = {
      pid: tune.pid,
      rates,
      wind_ms: wind,
      flight_mode: tune.flightMode,
      payload_kg: tune.payloadKg,
      camera_tilt_deg: tune.tilt,
    };
    const sent = lastWsIdsRef.current;
    if (sent.droneId !== drone.id) cfg.drone_id = drone.id;
    if (sent.envId !== env.id) cfg.env_id = env.id;
    ws.sendConfig(cfg);
    if (ws.isConnected()) lastWsIdsRef.current = { droneId: drone.id, envId: env.id };
    local.updateConfig({
      pid: tune.pid,
      rates,
      wind_ms: wind,
      flight_mode: tune.flightMode,
      payload_kg: tune.payloadKg,
      camera_tilt_deg: tune.tilt,
    });
    engineRef.current?.setWind(wind);
    engineRef.current?.setCameraTilt(tune.tilt);
    live.current.hover = local.getHoverThrottle();
  }, [drone, env, tune, rates, ws, local, wsConnected]);

  useEffect(() => engineRef.current?.setCameraMode(cameraMode), [cameraMode, ready]);

  // Game mode plumbing.
  useEffect(() => {
    if (gameMode === 'academy') game.startMission(missionId);
    else game.setMode(gameMode);
    game.setCompletedMissions(live.current.completedMissions);
  }, [game, gameMode, missionId]);

  // "Apply & Test", "Try Bad PID", etc. arrive as a one-shot launch request.
  useEffect(() => {
    if (!launch || !drone || !env) return;
    const l: FlightLaunch = launch;
    setTune((prev) => {
      const base = prev && prev.droneId === drone.id ? prev : freshTune(drone, env);
      return {
        ...base,
        pid: l.pid ? structuredClone(l.pid) : base.pid,
        payloadKg: l.payload_g != null ? l.payload_g / 1000 : base.payloadKg,
      };
    });
    if (l.rates) setRatesOverride(l.rates);
    if (l.physics) {
      // Battery/prop what-ifs only exist in the local solver.
      local.switchDrone({ ...drone, physics: l.physics });
      physicsOverrideRef.current = l.physics;
      setSolver('local');
    } else if (physicsOverrideRef.current) {
      // PID/payload-only launch: drop any earlier hardware what-if and keep the user's solver choice.
      local.switchDrone(drone);
      physicsOverrideRef.current = null;
    }
    live.current.armed = false;
    setArmed(false);
    local.reset({ fresh_battery: true });
    ws.sendReset({ fresh_battery: true });
    scopeRef.current?.clear();
    notify(
      `${l.label} loaded — press ${live.current.deviceKind === 'dualsense' ? '✕' : live.current.deviceKind === 'keyboard' ? 'F' : 'A'} to arm`,
      'info',
    );
    consumeLaunch();
  }, [launch, drone, env, local, ws, notify, setArmed, setRatesOverride, setSolver, consumeLaunch]);

  // ── controller / keyboard actions ────────────────────────────────────────
  const doReset = useCallback(() => {
    live.current.armed = false;
    setArmed(false);
    local.reset({ fresh_battery: false });
    ws.sendReset({ fresh_battery: false });
    game.resetRun();
    live.current.lastActiveGate = -1;
    scopeRef.current?.clear();
  }, [local, ws, game, setArmed]);

  actions.current.run = (e: ControllerActionEvent) => {
    const L = live.current;
    switch (e) {
      case 'toggle_arm': {
        if (L.lastState?.crashed) return;
        L.armed = !L.armed;
        setArmed(L.armed);
        if (L.armed) kbd.resetThrottle(L.hover);
        if (L.drone) audio.playArmChime(L.drone.physics.controller_arch, L.armed);
        break;
      }
      case 'reset_drone':
        doReset();
        break;
      case 'cycle_mode':
        setTune((t) =>
          t ? { ...t, flightMode: MODE_ORDER[(MODE_ORDER.indexOf(t.flightMode) + 1) % MODE_ORDER.length] } : t,
        );
        break;
      case 'cycle_camera':
        setCameraMode((m) => CAMERA_ORDER[(CAMERA_ORDER.indexOf(m) + 1) % CAMERA_ORDER.length]);
        break;
      case 'tilt_up':
        setTune((t) => (t ? { ...t, tilt: clamp(t.tilt + 2.5, 0, 60) } : t));
        break;
      case 'tilt_down':
        setTune((t) => (t ? { ...t, tilt: clamp(t.tilt - 2.5, 0, 60) } : t));
        break;
      case 'toggle_record':
        toggleRecord();
        break;
      case 'next_drone': {
        const ds = L.drones;
        if (ds.length > 0 && L.drone) setDroneId(ds[(ds.findIndex((d) => d.id === L.drone?.id) + 1) % ds.length].id);
        break;
      }
    }
  };

  const toggleRecord = () => {
    if (!live.current.drone) return;
    if (!ws.isConnected() || live.current.solver !== 'python') {
      notify('Blackbox recording needs the Python solver (backend online)', 'warn');
      return;
    }
    if (live.current.recording.active) ws.sendRecord('stop');
    else ws.sendRecord('start', `${live.current.drone.name} · ${live.current.env?.name ?? ''}`.trim());
  };

  // ── main loop ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!active || !ready) return;
    kbd.attach();
    let raf = 0;
    let last = performance.now();
    let hudT = 0;
    let latT = 0;
    let fps = 60;
    let lastLive: 'python' | 'local' | null = null;
    let hoverT = 0;
    const gameAudioCache = { gate: -1 };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const L = live.current;
      const dr = L.drone;
      const en = L.env;
      const tn = L.tune;
      const engine = engineRef.current;
      if (!dr || !en || !tn || tn.droneId !== dr.id) return;
      const dt = clamp((now - last) / 1000, 0, 0.1);
      last = now;
      if (dt <= 0) return;
      fps += (1 / dt - fps) * 0.08;

      if (now - hoverT > 500) {
        hoverT = now;
        if (!L.wsLive) L.hover = local.getHoverThrottle();
      }

      // 1 ── input ──────────────────────────────────────────────────────────
      const settings = { ...L.ctrl, hoverThrottle: L.hover, flightMode: tn.flightMode };
      const gp = pad.poll(settings, L.armed);
      const kb = kbd.update(dt, L.hover, L.armed, tn.flightMode);
      const usePad = gp.connected && !kb.active;
      const control: ControlInput = { ...(usePad ? gp.control : kb.control), arm: L.armed, flight_mode: tn.flightMode };
      L.deviceKind = usePad ? gp.deviceType : 'keyboard';
      for (const ev of gp.events) actions.current.run(ev);
      for (const ev of kb.events) actions.current.run(ev);
      control.arm = L.armed;

      // 2 ── simulation (python over WS when healthy, local RK4 otherwise) ──
      const ws0 = L.wsState;
      const wsLive = L.solver === 'python' && ws.isConnected() && ws0 != null && now - ws0.t < 500;
      if (wsLive !== L.wsLive) {
        // Python → local: carry the full rigid-body + electrical state over so the flight continues seamlessly.
        if (!wsLive && L.lastState) local.setState(L.lastState);
        L.wsLive = wsLive;
      }
      let state: SimState;
      if (L.solver === 'python' && ws.isConnected()) ws.sendInput(control);
      if (wsLive && ws0) {
        state = ws0.state;
      } else {
        state = local.step(dt, control);
      }
      L.lastState = state;
      const liveKind = wsLive ? 'python' : 'local';
      if (liveKind !== lastLive) {
        lastLive = liveKind;
        setLiveSolver(liveKind);
      }
      if (state.crashed && L.armed) {
        L.armed = false;
        setArmed(false);
      }

      // 3 ── render + side effects ─────────────────────────────────────────
      engine?.update(state, dt);
      audio.update(state, dr.category, dr.physics.controller_arch);
      if (!state.armed || state.crashed) audio.silence();
      scopeRef.current?.push(state.setpoint_dps, state.gyro_dps);

      // Rising-edge only, and only on a genuinely new solver frame (stale/held frames repeat sim_time).
      if (state.sim_time !== prevRumbleSimTimeRef.current) {
        if (state.collided && !prevCollidedRef.current && state.impact_intensity > 0.18) {
          const s = clamp(state.impact_intensity * 1.3, 0, 1);
          pad.triggerRumble(s, s * 0.7, 140, L.ctrl);
        }
        prevCollidedRef.current = state.collided;
        prevRumbleSimTimeRef.current = state.sim_time;
      }

      const tick = game.update(dt, state);
      const gh = tick.hud;
      if (gh.activeGateIndex !== L.lastActiveGate) {
        L.lastActiveGate = gh.activeGateIndex;
        engine?.setActiveGate(gh.activeGateIndex);
      }
      if (
        tick.gateEvent &&
        L.gameMode !== 'free_flight' &&
        gameAudioCache.gate !== tick.gateEvent.gateIndex + state.sim_time
      ) {
        gameAudioCache.gate = tick.gateEvent.gateIndex + state.sim_time;
        audio.playGateChime(tick.gateEvent.gateIndex, tick.gateEvent.lapCompleted);
        pad.triggerRumble(0.15, 0.35, 60, L.ctrl);
        const ge = tick.gateEvent;
        if (ge.lapCompleted && ge.lapTimeS != null) {
          const medal: MedalTier = ge.medal ?? 'none';
          notify(
            `Lap ${ge.lapTimeS.toFixed(2)} s · ${medal === 'none' ? 'no medal' : medal.toUpperCase()}`,
            medal === 'none' ? 'info' : 'ok',
          );
          createLap({
            env_id: en.id,
            drone_id: dr.id,
            lap_time_s: ge.lapTimeS,
            medal,
            input_device: L.deviceKind,
          }).catch(() => undefined);
        }
      }
      if (tick.missionEvent) {
        const me = tick.missionEvent;
        notify(`Mission complete: ${me.mission.title} · ${me.score}/100`, 'ok');
        audio.playGateChime(7, true);
        L.completedMissions = Array.from(new Set([...L.completedMissions, me.mission.id]));
        completeChallenge({
          challenge_id: me.mission.id,
          drone_id: dr.id,
          score: me.score,
          elapsed_s: me.elapsedS,
        }).catch(() => undefined);
      }

      // 4 ── throttled React HUD (~22 Hz) ──────────────────────────────────
      if (now - hudT > 45) {
        hudT = now;
        const nextGate = L.gameMode === 'time_trial' ? (en.gates[gh.activeGateIndex] ?? null) : null;
        setHud({
          state,
          game: gh as GameHUDState,
          control,
          stickMode: L.ctrl.stickMode,
          throttleMode: L.ctrl.throttleMode,
          hoverThrottle: L.hover,
          deviceKind: L.deviceKind,
          deviceConnected: gp.connected,
          rttMs: wsLive && ws0 ? ws0.rtt : null,
          solver: liveKind,
          recording: L.recording,
          nextGate,
          medals: en.medal_times_s,
          cells: (physicsOverrideRef.current ?? dr.physics).battery_cells,
          chemistry: (physicsOverrideRef.current ?? dr.physics).battery_chemistry,
          capacityMah: (physicsOverrideRef.current ?? dr.physics).battery_capacity_mah,
          cameraMode: L.cameraMode,
          fps,
        });
      }
      if (now - latT > 600) {
        latT = now;
        setSolverLatencyMs(wsLive && ws0 ? Math.round(ws0.rtt) : null);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      kbd.detach();
      audio.silence();
      setLiveSolver(null);
    };
  }, [active, ready, kbd, pad, audio, game, ws, local, notify, setArmed, setLiveSolver, setSolverLatencyMs]);

  // ── drawer wiring ────────────────────────────────────────────────────────
  const updateTune = useCallback((patch: Partial<Tune>) => setTune((t) => (t ? { ...t, ...patch } : t)), []);

  const selectMission = (id: string) => {
    setMissionId(id);
    const m = ACADEMY_MISSIONS.find((x) => x.id === id);
    if (!m) return;
    const switchDrone = live.current.drone?.id !== m.recommendedDroneId;
    const switchEnv = live.current.env?.id !== m.recommendedEnvId && envs.some((e) => e.id === m.recommendedEnvId);
    if (switchDrone) setDroneId(m.recommendedDroneId);
    if (switchEnv) setEnvId(m.recommendedEnvId);
    if (switchDrone || switchEnv) pendingMode.current = m.recommendedFlightMode;
    else updateTune({ flightMode: m.recommendedFlightMode });
    notify(`${m.title}: ${m.tip}`, 'info');
  };

  const resetDefaults = () => {
    if (!drone || !env) return;
    setTune(freshTune(drone, env));
    setRatesOverride(null);
    notify('Stock tune restored', 'ok');
  };

  const blurSlider = () => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement && el.type === 'range') el.blur();
    if (el instanceof HTMLSelectElement) el.blur();
  };

  const [fullscreen, setFullscreen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shellRef.current?.requestFullscreen?.().catch(() => undefined);
  };

  const missionForHud = useMemo(() => (gameMode === 'academy' ? missionId : null), [gameMode, missionId]);

  if (!drone || !env) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-[#94a3b8]">Loading flight deck…</div>
    );
  }

  return (
    <div ref={shellRef} className="relative h-full w-full overflow-hidden" style={{ background: '#05080d' }}>
      <div ref={containerRef} className="absolute inset-0" />
      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center p-8 text-center">
          <div className="card max-w-md p-6">
            <div className="text-[15px] font-semibold text-[#fda4af]">3D view unavailable</div>
            <p className="mt-1 text-[12.5px] text-[#94a3b8]">
              WebGL2 could not start ({webglError}). Enable hardware acceleration in your browser and reload.
            </p>
          </div>
        </div>
      )}

      <FpvHud data={hud} style={osd} missionId={missionForHud} />

      {/* Floating controls */}
      <div className="absolute right-3 top-[132px] z-10 flex flex-col gap-1.5">
        <button
          type="button"
          className="btn btn-sm card-glass"
          onClick={() => setOsd(OSD_ORDER[(OSD_ORDER.indexOf(osd) + 1) % OSD_ORDER.length])}
          title="Cycle OSD style"
        >
          <Monitor size={13} />
          OSD · {osd}
        </button>
        <button
          type="button"
          className="btn btn-sm card-glass"
          onClick={() => setCameraMode(CAMERA_ORDER[(CAMERA_ORDER.indexOf(cameraMode) + 1) % CAMERA_ORDER.length])}
          title="Cycle camera (C)"
        >
          <Video size={13} />
          {cameraMode.toUpperCase()}
        </button>
        <button type="button" className="btn btn-sm card-glass" onClick={doReset} title="Reset drone (R)">
          <RotateCcw size={13} />
          Reset
        </button>
        <button type="button" className="btn btn-sm card-glass" onClick={toggleFullscreen} title="Fullscreen">
          <Maximize2 size={13} />
          {fullscreen ? 'Exit' : 'Fullscreen'}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => setDrawerOpen((o) => !o)}
          aria-expanded={drawerOpen}
        >
          <SlidersHorizontal size={13} />
          Quick tune
        </button>
      </div>

      <div
        className="absolute bottom-[58px] right-3 z-10 hidden w-[260px] sm:block"
        style={{ right: drawerOpen ? 352 : 12, transition: 'right 0.2s' }}
      >
        <MiniScope ref={scopeRef} />
      </div>

      <div className="absolute left-3 bottom-[58px] z-10 hidden items-center gap-2 text-[11px] text-[#94a3b8] xl:flex">
        <Gauge size={12} />
        <span className="num">hover ≈ {(live.current.hover * 100).toFixed(0)}% throttle</span>
      </div>

      {tune && rates && (
        <div onPointerUpCapture={blurSlider} onChangeCapture={blurSlider}>
          <QuickTuneDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            drone={drone}
            pid={tune.pid}
            onPid={(pid) => updateTune({ pid })}
            rates={rates}
            onRates={(r) => setRatesOverride(r)}
            windMs={tune.windMs}
            onWind={(v) => updateTune({ windMs: v })}
            cameraTilt={tune.tilt}
            onCameraTilt={(v) => updateTune({ tilt: v })}
            flightMode={tune.flightMode}
            onFlightMode={(m) => updateTune({ flightMode: m })}
            throttleMode={ctrlSettings.throttleMode}
            onThrottleMode={(m) => setCtrlSettings({ throttleMode: m })}
            cameraMode={cameraMode}
            onCameraMode={setCameraMode}
            gameMode={gameMode}
            onGameMode={setGameModeState}
            missionId={missionId}
            onMission={selectMission}
            solver={solver}
            onSolver={setSolver}
            backendOnline={app.backend.online}
            recording={recording.active}
            recordSamples={recording.samples}
            onToggleRecord={toggleRecord}
            onResetDefaults={resetDefaults}
            notify={notify}
          />
        </div>
      )}
    </div>
  );
}
