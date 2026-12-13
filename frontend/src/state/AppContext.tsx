import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  DroneSpec,
  EnvironmentMeta,
  InputDeviceKind,
  PIDConfig,
  PhysicsParams,
  RatesConfig,
} from '../types/drone';
import { fetchDrones, fetchEnvironments } from '../api/client';
import { FALLBACK_DRONE_CONFIGS, FALLBACK_ENVIRONMENTS } from '../sim/localPhysics';
import { DEFAULT_CONTROLLER_SETTINGS } from '../input/controllerEngine';
import type { ControllerSettings } from '../input/controllerEngine';

export type ViewId = 'flight' | 'hangar' | 'blueprint' | 'physics' | 'learn' | 'controller';
export type SolverKind = 'python' | 'local';
export type BlueprintTab = 'wiring' | 'pcb' | 'bom' | 'assembly' | 'code';
export type PhysicsTab = 'equations' | 'tuning' | 'blackbox';

/** A one-shot request to configure the Flight Deck (e.g. "Apply & Test in 3D Flight Deck"). */
export interface FlightLaunch {
  nonce: number;
  label: string;
  pid?: PIDConfig;
  rates?: RatesConfig;
  payload_g?: number;
  physics?: PhysicsParams;
}

export interface ControllerStatus {
  kind: InputDeviceKind;
  name: string;
  connected: boolean;
}

export interface BackendStatus {
  checked: boolean;
  online: boolean;
  latencyMs: number | null;
}

export type CatalogSource = 'backend' | 'cache' | 'fallback';

export interface Toast {
  id: number;
  tone: 'info' | 'ok' | 'warn' | 'error';
  text: string;
}

interface AppState {
  view: ViewId;
  setView: (v: ViewId) => void;
  blueprintTab: BlueprintTab;
  setBlueprintTab: (t: BlueprintTab) => void;
  physicsTab: PhysicsTab;
  setPhysicsTab: (t: PhysicsTab) => void;

  drones: DroneSpec[];
  envs: EnvironmentMeta[];
  catalogState: 'loading' | 'ready' | 'error';
  /** Where the drone/environment catalog came from — `fallback` means the backend has never been reachable. */
  catalogSource: CatalogSource;
  retryCatalog: () => void;

  droneId: string;
  setDroneId: (id: string) => void;
  envId: string;
  setEnvId: (id: string) => void;
  drone: DroneSpec | null;
  env: EnvironmentMeta | null;

  backend: BackendStatus;
  solver: SolverKind;
  setSolver: (s: SolverKind) => void;
  /** Solver actually in use: Python only counts when the backend is reachable. */
  effectiveSolver: SolverKind;
  solverLatencyMs: number | null;
  setSolverLatencyMs: (ms: number | null) => void;
  /** Solver the Flight Deck is actually stepping right now (null while it is not running). */
  liveSolver: SolverKind | null;
  setLiveSolver: (s: SolverKind | null) => void;

  muted: boolean;
  setMuted: (m: boolean) => void;
  armed: boolean;
  setArmed: (a: boolean) => void;
  controller: ControllerStatus;
  setController: (c: ControllerStatus) => void;
  ctrlSettings: ControllerSettings;
  setCtrlSettings: (patch: Partial<ControllerSettings>) => void;
  /** Rates edited in Controller Studio; null = use the active drone's stock rates. */
  ratesOverride: RatesConfig | null;
  setRatesOverride: (r: RatesConfig | null) => void;

  launch: FlightLaunch | null;
  requestFlight: (opts?: Partial<Omit<FlightLaunch, 'nonce' | 'label'>> & { label?: string; droneId?: string }) => void;
  consumeLaunch: () => void;

  toasts: Toast[];
  notify: (text: string, tone?: Toast['tone']) => void;
  dismissToast: (id: number) => void;
}

const Ctx = createContext<AppState | null>(null);

const CACHE_DRONES = 'aeroforge.cache.drones.v1';
const CACHE_ENVS = 'aeroforge.cache.envs.v1';

function readCache<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function writeCache(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota exceeded — cache is best-effort */
  }
}

const FALLBACK_META: Record<
  string,
  Pick<DroneSpec, 'name' | 'tagline' | 'category' | 'difficulty' | 'price_usd' | 'auw_g' | 'wheelbase_mm' | 'prop_size_label' | 'visual_accent'>
> = {
  nanobuzz_arduino: { name: 'NanoBuzz DIY', tagline: 'Arduino Nano + MPU-6050 + 8520 brushed', category: 'diy_arduino', difficulty: 'beginner', price_usd: 39, auw_g: 68, wheelbase_mm: 110, prop_size_label: '55 mm', visual_accent: '#f59e0b' },
  tinywhoop_65: { name: 'Meteor65-Class 65mm Whoop', tagline: '1S brushless TinyWhoop', category: 'tinywhoop', difficulty: 'beginner', price_usd: 110, auw_g: 31, wheelbase_mm: 65, prop_size_label: '31 mm', visual_accent: '#34d399' },
  cinewhoop_3: { name: 'CineLog30-Class 3" Cinewhoop', tagline: '4S ducted cinewhoop', category: 'cinewhoop', difficulty: 'intermediate', price_usd: 290, auw_g: 255, wheelbase_mm: 127, prop_size_label: '3"', visual_accent: '#38bdf8' },
  toothpick_35: { name: 'Crux35-Class 3.5" Toothpick', tagline: 'Sub-250 g freestyle', category: 'toothpick', difficulty: 'intermediate', price_usd: 185, auw_g: 178, wheelbase_mm: 150, prop_size_label: '3.5"', visual_accent: '#a78bfa' },
  freestyle_5: { name: 'Apex5 / Nazgul-Class 5" Freestyle', tagline: '6S pro FPV freestyle', category: 'freestyle', difficulty: 'advanced', price_usd: 385, auw_g: 645, wheelbase_mm: 225, prop_size_label: '5"', visual_accent: '#22d3ee' },
  longrange_7: { name: 'Chimera7-Class 7" Long Range', tagline: '6S Li-Ion mountain cruiser', category: 'longrange', difficulty: 'advanced', price_usd: 525, auw_g: 1160, wheelbase_mm: 315, prop_size_label: '7"', visual_accent: '#f43f5e' },
};

/** Minimal specs (physics only) so the Flight Deck still works before the backend has ever answered. */
function buildFallbackDrones(): DroneSpec[] {
  return Object.values(FALLBACK_DRONE_CONFIGS).map((b) => {
    const m = FALLBACK_META[b.id];
    return {
      id: b.id,
      name: m?.name ?? b.id,
      tagline: m?.tagline ?? 'Offline physics profile',
      category: m?.category ?? 'freestyle',
      difficulty: m?.difficulty ?? 'intermediate',
      price_usd: m?.price_usd ?? 0,
      auw_g: m?.auw_g ?? Math.round(b.physics.mass_kg * 1000),
      wheelbase_mm: m?.wheelbase_mm ?? 200,
      prop_size_label: m?.prop_size_label ?? '',
      description: 'Offline profile — start the backend for the full blueprint.',
      flight_feel_summary: 'Local RK4 physics profile. Start the backend for the full engineering catalog.',
      visual_accent: m?.visual_accent ?? '#22d3ee',
      radar_scores: {},
      physics: b.physics,
      default_pid: b.default_pid,
      default_rates: b.default_rates,
      bom: [],
      wiring_nodes: [],
      wiring_edges: [],
      pcb: {
        board_name: 'Unavailable offline',
        board_dims_mm: [40, 40],
        mounting_pattern_mm: '',
        layers: 2,
        copper_oz: 1,
        summary: 'PCB data is served by the backend.',
        schematic_notes: [],
        pads: [],
        traces: [],
        open_source_url: '',
      },
      assembly_steps: [],
      patterns: [],
      resources: [],
      firmware_filename: '',
      firmware_language: b.physics.controller_arch === 'arduino_ymfc' ? 'cpp' : 'cli',
    };
  });
}

function readPref<T extends string>(key: string, fallback: T): T {
  try {
    return (window.localStorage.getItem(key) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [view, setViewRaw] = useState<ViewId>(() => readPref<ViewId>('aeroforge.view', 'flight'));
  const [blueprintTab, setBlueprintTab] = useState<BlueprintTab>('wiring');
  const [physicsTab, setPhysicsTab] = useState<PhysicsTab>('equations');

  const [drones, setDrones] = useState<DroneSpec[]>(() => readCache<DroneSpec[]>(CACHE_DRONES) ?? []);
  const [envs, setEnvs] = useState<EnvironmentMeta[]>(() => readCache<EnvironmentMeta[]>(CACHE_ENVS) ?? []);
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'error'>(
    drones.length > 0 && envs.length > 0 ? 'ready' : 'loading',
  );
  const [catalogSource, setCatalogSource] = useState<CatalogSource>(drones.length > 0 ? 'cache' : 'fallback');
  const [catalogTick, setCatalogTick] = useState(0);

  const [droneId, setDroneIdRaw] = useState<string>(() => readPref('aeroforge.drone', 'freestyle_5'));
  const [envId, setEnvIdRaw] = useState<string>(() => readPref('aeroforge.env', 'bando_park'));

  const [backend, setBackend] = useState<BackendStatus>({ checked: false, online: false, latencyMs: null });
  const [solver, setSolverRaw] = useState<SolverKind>(() => readPref<SolverKind>('aeroforge.solver', 'python'));
  const [solverLatencyMs, setSolverLatencyMs] = useState<number | null>(null);
  const [liveSolver, setLiveSolver] = useState<SolverKind | null>(null);
  const [ctrlSettings, setCtrlSettingsRaw] = useState<ControllerSettings>(() => {
    const saved = readCache<Partial<ControllerSettings>>('aeroforge.ctrl.settings.v1');
    return { ...DEFAULT_CONTROLLER_SETTINGS, ...(saved ?? {}) };
  });
  const [ratesOverride, setRatesOverride] = useState<RatesConfig | null>(null);

  const [muted, setMutedRaw] = useState<boolean>(() => readPref<string>('aeroforge.muted', 'false') === 'true');
  const [armed, setArmed] = useState(false);
  const [controller, setController] = useState<ControllerStatus>({
    kind: 'keyboard',
    name: 'Keyboard',
    connected: true,
  });

  const [launch, setLaunch] = useState<FlightLaunch | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nonceRef = useRef(1);
  const toastRef = useRef(1);
  const backendOnlineRef = useRef(false);

  const setView = useCallback((v: ViewId) => {
    setViewRaw(v);
    writePref('aeroforge.view', v);
  }, []);
  const setDroneId = useCallback((id: string) => {
    setDroneIdRaw(id);
    writePref('aeroforge.drone', id);
  }, []);
  const setEnvId = useCallback((id: string) => {
    setEnvIdRaw(id);
    writePref('aeroforge.env', id);
  }, []);
  const setSolver = useCallback((s: SolverKind) => {
    setSolverRaw(s);
    writePref('aeroforge.solver', s);
  }, []);
  const setMuted = useCallback((m: boolean) => {
    setMutedRaw(m);
    writePref('aeroforge.muted', String(m));
  }, []);

  const setCtrlSettings = useCallback((patch: Partial<ControllerSettings>) => {
    setCtrlSettingsRaw((prev) => {
      const next = { ...prev, ...patch };
      writeCache('aeroforge.ctrl.settings.v1', next);
      return next;
    });
  }, []);

  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const notify = useCallback(
    (text: string, tone: Toast['tone'] = 'info') => {
      const id = toastRef.current++;
      setToasts((t) => [...t.slice(-3), { id, tone, text }]);
      window.setTimeout(() => dismissToast(id), 4200);
    },
    [dismissToast],
  );

  // Catalog (drones + environments). Cached copy keeps the UI usable while the backend is down.
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchDrones(), fetchEnvironments()])
      .then(([d, e]) => {
        if (cancelled) return;
        setDrones(d);
        setEnvs(e);
        writeCache(CACHE_DRONES, d);
        writeCache(CACHE_ENVS, e);
        setCatalogSource('backend');
        setCatalogState('ready');
      })
      .catch(() => {
        if (cancelled) return;
        // Backend unreachable: keep any cached catalog, otherwise fall back to the built-in physics profiles.
        setDrones((prev) => (prev.length > 0 ? prev : buildFallbackDrones()));
        setEnvs((prev) => (prev.length > 0 ? prev : Object.values(FALLBACK_ENVIRONMENTS)));
        setCatalogState('ready');
      });
    return () => {
      cancelled = true;
    };
  }, [catalogTick]);

  const retryCatalog = useCallback(() => {
    setCatalogState((s) => (s === 'ready' ? s : 'loading'));
    setCatalogTick((n) => n + 1);
  }, []);

  // Backend heartbeat — drives the solver pill and the offline fallback.
  useEffect(() => {
    let stop = false;
    let timer = 0;
    const ping = async () => {
      const t0 = performance.now();
      try {
        const ctl = new AbortController();
        const to = window.setTimeout(() => ctl.abort(), 2500);
        const res = await fetch('/api/health', { signal: ctl.signal });
        window.clearTimeout(to);
        if (stop) return;
        const ms = performance.now() - t0;
        // Backend just came back: refresh the catalog (side effect lives outside the state updater).
        if (!backendOnlineRef.current && res.ok) setCatalogTick((n) => n + 1);
        backendOnlineRef.current = res.ok;
        setBackend({ checked: true, online: res.ok, latencyMs: res.ok ? ms : null });
      } catch {
        if (!stop) {
          backendOnlineRef.current = false;
          setBackend({ checked: true, online: false, latencyMs: null });
        }
      }
      if (!stop) timer = window.setTimeout(ping, 4000);
    };
    void ping();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, []);

  // Keep selections valid when the catalog changes.
  useEffect(() => {
    if (drones.length > 0 && !drones.some((d) => d.id === droneId)) setDroneIdRaw(drones[0].id);
  }, [drones, droneId]);
  useEffect(() => {
    if (envs.length > 0 && !envs.some((e) => e.id === envId)) setEnvIdRaw(envs[0].id);
  }, [envs, envId]);

  useEffect(() => setRatesOverride(null), [droneId]);

  const drone = useMemo(() => drones.find((d) => d.id === droneId) ?? null, [drones, droneId]);
  const env = useMemo(() => envs.find((e) => e.id === envId) ?? null, [envs, envId]);

  const requestFlight = useCallback<AppState['requestFlight']>(
    (opts) => {
      if (opts?.droneId) setDroneId(opts.droneId);
      const { droneId: _ignored, ...rest } = opts ?? {};
      void _ignored;
      setLaunch({
        nonce: nonceRef.current++,
        label: rest.label ?? 'Flight Deck',
        pid: rest.pid,
        rates: rest.rates,
        payload_g: rest.payload_g,
        physics: rest.physics,
      });
      setView('flight');
    },
    [setDroneId, setView],
  );
  const consumeLaunch = useCallback(() => setLaunch(null), []);

  const effectiveSolver: SolverKind = solver === 'python' && backend.online ? 'python' : 'local';

  const value = useMemo<AppState>(
    () => ({
      view,
      setView,
      blueprintTab,
      setBlueprintTab,
      physicsTab,
      setPhysicsTab,
      drones,
      envs,
      catalogState,
      catalogSource,
      retryCatalog,
      droneId,
      setDroneId,
      envId,
      setEnvId,
      drone,
      env,
      backend,
      solver,
      setSolver,
      effectiveSolver,
      solverLatencyMs,
      setSolverLatencyMs,
      liveSolver,
      setLiveSolver,
      muted,
      setMuted,
      armed,
      setArmed,
      controller,
      setController,
      ctrlSettings,
      setCtrlSettings,
      ratesOverride,
      setRatesOverride,
      launch,
      requestFlight,
      consumeLaunch,
      toasts,
      notify,
      dismissToast,
    }),
    [view, setView, blueprintTab, setBlueprintTab, physicsTab, setPhysicsTab, drones, envs, catalogState, catalogSource, retryCatalog, droneId, setDroneId, envId, setEnvId, drone, env, backend, solver, setSolver, effectiveSolver, solverLatencyMs, setSolverLatencyMs, liveSolver, setLiveSolver, muted, setMuted, armed, setArmed, controller, setController, ctrlSettings, setCtrlSettings, ratesOverride, setRatesOverride, launch, requestFlight, consumeLaunch, toasts, notify, dismissToast],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside <AppProvider>');
  return v;
}
