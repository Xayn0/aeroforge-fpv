import type {
  BatteryChemistry,
  BlackboxFFTResult,
  BlackboxSample,
  BlackboxSessionDetail,
  BlackboxSessionSummary,
  BodePlotResult,
  ChallengeCompletion,
  ControlInput,
  ControllerProfile,
  CustomPreset,
  DroneSpec,
  EnvelopeResult,
  EnvironmentMeta,
  FirmwarePayload,
  FlightMode,
  InputDeviceKind,
  LapRecord,
  PIDConfig,
  RatesConfig,
  SimState,
  StepResponseResult,
  StickMode,
  ThrottleMode,
  WhatIfResult,
} from '../types/drone';

export interface HealthResponse {
  status: string;
  version?: string;
  drones_count?: number;
  environments_count?: number;
  [key: string]: unknown;
}

export interface StepResponseRequest {
  drone_id: string;
  axis?: 'roll' | 'pitch' | 'yaw';
  pid?: PIDConfig;
  step_dps?: number;
  duration_s?: number;
}

export interface BodeRequest {
  drone_id: string;
  axis?: 'roll' | 'pitch' | 'yaw';
  pid?: PIDConfig;
}

export interface EnvelopeRequest {
  drone_id: string;
  payload_g?: number;
}

export interface WhatIfRequest {
  drone_id: string;
  battery_cells?: number | null;
  battery_capacity_mah?: number | null;
  battery_chemistry?: BatteryChemistry | null;
  prop_diameter_in?: number | null;
  payload_g?: number;
  pid?: PIDConfig | null;
}

export interface BlackboxAnalyzeRequest {
  samples: BlackboxSample[];
  sample_rate_hz?: number;
}

export interface BlackboxSessionCreate {
  drone_id: string;
  env_id: string;
  label: string;
  sample_rate_hz?: number;
  samples: BlackboxSample[];
}

export interface CustomPresetCreate {
  drone_id: string;
  name: string;
  pid: PIDConfig;
  rates: RatesConfig;
  camera_tilt_deg?: number;
  notes?: string;
}

export interface LapRecordCreate {
  env_id: string;
  drone_id: string;
  pilot_name?: string;
  lap_time_s: number;
  medal?: 'none' | 'bronze' | 'silver' | 'gold' | 'ace';
  input_device?: InputDeviceKind;
}

export interface ChallengeCompletionCreate {
  challenge_id: string;
  drone_id: string;
  score?: number;
  elapsed_s?: number;
}

export interface ControllerProfileCreate {
  name: string;
  device_type?: InputDeviceKind;
  throttle_mode?: ThrottleMode;
  stick_mode?: StickMode;
  deadzone?: number;
  rumble_enabled?: boolean;
  rumble_strength?: number;
  invert_pitch?: boolean;
  invert_roll?: boolean;
  invert_yaw?: boolean;
  rates: RatesConfig;
}

export interface SimConfigPayload {
  drone_id?: string;
  env_id?: string;
  pid?: PIDConfig;
  rates?: RatesConfig;
  wind_ms?: [number, number, number];
  flight_mode?: FlightMode;
  battery_soc?: number;
  payload_kg?: number;
  camera_tilt_deg?: number;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body && typeof body.detail === 'string') {
        detail = body.detail;
      }
    } catch {
      // Ignore non-JSON error payloads
    }
    throw new Error(`API ${path} failed: ${detail}`);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/api/health');
}

export function fetchDrones(): Promise<DroneSpec[]> {
  return apiRequest<DroneSpec[]>('/api/drones');
}

export function fetchDrone(droneId: string): Promise<DroneSpec> {
  return apiRequest<DroneSpec>(`/api/drones/${encodeURIComponent(droneId)}`);
}

export function fetchFirmware(droneId: string): Promise<FirmwarePayload> {
  return apiRequest<FirmwarePayload>(`/api/drones/${encodeURIComponent(droneId)}/firmware`);
}

export function fetchEnvironments(): Promise<EnvironmentMeta[]> {
  return apiRequest<EnvironmentMeta[]>('/api/environments');
}

export function postStepResponse(req: StepResponseRequest): Promise<StepResponseResult> {
  return apiRequest<StepResponseResult>('/api/analysis/step-response', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function postBode(req: BodeRequest): Promise<BodePlotResult> {
  return apiRequest<BodePlotResult>('/api/analysis/bode', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function postEnvelope(req: EnvelopeRequest): Promise<EnvelopeResult> {
  return apiRequest<EnvelopeResult>('/api/analysis/envelope', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function postWhatIf(req: WhatIfRequest): Promise<WhatIfResult> {
  return apiRequest<WhatIfResult>('/api/analysis/what-if', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function postBlackboxAnalyze(req: BlackboxAnalyzeRequest): Promise<BlackboxFFTResult> {
  return apiRequest<BlackboxFFTResult>('/api/blackbox/analyze', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function fetchBlackboxSessions(droneId?: string): Promise<BlackboxSessionSummary[]> {
  const qs = droneId ? `?drone_id=${encodeURIComponent(droneId)}` : '';
  return apiRequest<BlackboxSessionSummary[]>(`/api/blackbox/sessions${qs}`);
}

export function fetchBlackboxSession(sessionId: string): Promise<BlackboxSessionDetail> {
  return apiRequest<BlackboxSessionDetail>(`/api/blackbox/sessions/${encodeURIComponent(sessionId)}`);
}

export function createBlackboxSession(payload: BlackboxSessionCreate): Promise<BlackboxSessionSummary> {
  return apiRequest<BlackboxSessionSummary>('/api/blackbox/sessions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteBlackboxSession(sessionId: string): Promise<{ deleted?: boolean } | void> {
  return apiRequest<{ deleted?: boolean } | void>(`/api/blackbox/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

export function fetchPresets(droneId?: string): Promise<CustomPreset[]> {
  const qs = droneId ? `?drone_id=${encodeURIComponent(droneId)}` : '';
  return apiRequest<CustomPreset[]>(`/api/presets${qs}`);
}

export function createPreset(payload: CustomPresetCreate): Promise<CustomPreset> {
  return apiRequest<CustomPreset>('/api/presets', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deletePreset(presetId: string): Promise<{ deleted?: boolean } | void> {
  return apiRequest<{ deleted?: boolean } | void>(`/api/presets/${encodeURIComponent(presetId)}`, {
    method: 'DELETE',
  });
}

export function fetchLaps(envId?: string, droneId?: string): Promise<LapRecord[]> {
  const params = new URLSearchParams();
  if (envId) params.set('env_id', envId);
  if (droneId) params.set('drone_id', droneId);
  const qs = params.toString() ? `?${params.toString()}` : '';
  return apiRequest<LapRecord[]>(`/api/laps${qs}`);
}

export function createLap(payload: LapRecordCreate): Promise<LapRecord> {
  return apiRequest<LapRecord>('/api/laps', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchChallenges(): Promise<ChallengeCompletion[]> {
  return apiRequest<ChallengeCompletion[]>('/api/challenges');
}

export function completeChallenge(payload: ChallengeCompletionCreate): Promise<ChallengeCompletion> {
  return apiRequest<ChallengeCompletion>('/api/challenges/complete', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchControllerProfiles(): Promise<ControllerProfile[]> {
  return apiRequest<ControllerProfile[]>('/api/controller-profiles');
}

export function saveControllerProfile(payload: ControllerProfileCreate): Promise<ControllerProfile> {
  return apiRequest<ControllerProfile>('/api/controller-profiles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteControllerProfile(profileId: string): Promise<{ deleted?: boolean } | void> {
  return apiRequest<{ deleted?: boolean } | void>(`/api/controller-profiles/${encodeURIComponent(profileId)}`, {
    method: 'DELETE',
  });
}

type StateCallback = (
  state: SimState,
  rttMs: number,
  recording: { active: boolean; sample_count: number },
  hoverThrottle?: number,
) => void;
type StatusCallback = (connected: boolean) => void;
type RecordSavedCallback = (session: BlackboxSessionSummary) => void;
type ConfigAckCallback = (ack: { drone_id: string; env_id: string; hover_throttle: number }) => void;
type ErrorCallback = (detail: string) => void;

interface WsServerMessage {
  type: string;
  seq?: number;
  echo_ts_ms?: number;
  state?: SimState;
  recording?: { active: boolean; sample_count: number; session_id?: string };
  session?: BlackboxSessionSummary;
  drone_id?: string;
  env_id?: string;
  hover_throttle?: number;
  detail?: string;
}

export class SimWebSocketClient {
  private ws: WebSocket | null = null;
  private seq = 0;
  private intentionalClose = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private onState: StateCallback | null = null;
  private onStatus: StatusCallback | null = null;
  private onRecordSaved?: RecordSavedCallback;
  private onConfigAck?: ConfigAckCallback;
  private onError?: ErrorCallback;
  private lastConfig: SimConfigPayload | null = null;
  private lastPaused = false;

  public connect(
    onState: StateCallback,
    onStatus: StatusCallback,
    onRecordSaved?: RecordSavedCallback,
    onConfigAck?: ConfigAckCallback,
    onError?: ErrorCallback,
  ): void {
    this.disconnect();
    this.intentionalClose = false;
    this.reconnectAttempt = 0;
    this.onState = onState;
    this.onStatus = onStatus;
    this.onRecordSaved = onRecordSaved;
    this.onConfigAck = onConfigAck;
    this.onError = onError;
    this.openSocket();
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public sendInput(control: ControlInput): void {
    this.sendRaw({
      type: 'input',
      seq: ++this.seq,
      timestamp_ms: performance.now(),
      control,
    });
  }

  public sendConfig(cfg: SimConfigPayload): void {
    this.lastConfig = { ...(this.lastConfig ?? {}), ...cfg };
    this.sendRaw({
      type: 'config',
      ...cfg,
    });
  }

  /** Freeze / resume the authoritative solver (Flight Deck hidden, tab in background). */
  public sendPause(paused: boolean): void {
    this.lastPaused = paused;
    this.sendRaw({ type: 'pause', paused });
  }

  public sendReset(opts?: {
    position?: [number, number, number];
    yaw_rad?: number;
    fresh_battery?: boolean;
  }): void {
    this.sendRaw({
      type: 'reset',
      ...(opts ?? {}),
    });
  }

  public sendRecord(action: 'start' | 'stop', label?: string): void {
    this.sendRaw({
      type: 'record',
      action,
      ...(label ? { label } : {}),
    });
  }

  public disconnect(): void {
    this.intentionalClose = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.onStatus?.(false);
  }

  private buildWsUrl(): string {
    if (typeof window === 'undefined' || !window.location) {
      return 'ws://127.0.0.1:8000/ws/sim';
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws/sim`;
  }

  private openSocket(): void {
    if (this.intentionalClose) return;
    if (typeof WebSocket === 'undefined') return;

    try {
      const ws = new WebSocket(this.buildWsUrl());
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempt = 0;
        this.onStatus?.(true);
        if (this.lastConfig) {
          this.sendRaw({ type: 'config', ...this.lastConfig });
        }
        if (this.lastPaused) this.sendRaw({ type: 'pause', paused: true });
      };

      ws.onmessage = (event: MessageEvent) => {
        if (typeof event.data !== 'string') return;
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(event.data) as WsServerMessage;
        } catch {
          return;
        }
        if (msg.type === 'state' && msg.state) {
          const rttMs =
            typeof msg.echo_ts_ms === 'number'
              ? Math.max(0, performance.now() - msg.echo_ts_ms)
              : 0;
          const recording = msg.recording
            ? { active: Boolean(msg.recording.active), sample_count: Number(msg.recording.sample_count || 0) }
            : { active: false, sample_count: 0 };
          const hoverThrottle = typeof msg.hover_throttle === 'number' ? msg.hover_throttle : undefined;
          this.onState?.(msg.state, rttMs, recording, hoverThrottle);
        } else if (msg.type === 'error') {
          this.onError?.(typeof msg.detail === 'string' && msg.detail ? msg.detail : 'Solver error');
        } else if (msg.type === 'record_saved' && msg.session) {
          this.onRecordSaved?.(msg.session);
        } else if (
          msg.type === 'config_ack' &&
          typeof msg.drone_id === 'string' &&
          typeof msg.env_id === 'string' &&
          typeof msg.hover_throttle === 'number'
        ) {
          this.onConfigAck?.({
            drone_id: msg.drone_id,
            env_id: msg.env_id,
            hover_throttle: msg.hover_throttle,
          });
        }
      };

      ws.onerror = () => {
        // Error will be followed by onclose
      };

      ws.onclose = () => {
        this.ws = null;
        this.onStatus?.(false);
        if (!this.intentionalClose) {
          this.scheduleReconnect();
        }
      };
    } catch {
      this.ws = null;
      this.onStatus?.(false);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionalClose || this.reconnectTimer !== null) return;
    const delayMs = Math.min(8000, 500 * Math.pow(2, this.reconnectAttempt));
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 6);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {
      // Drop frame if socket is closing
    }
  }
}
