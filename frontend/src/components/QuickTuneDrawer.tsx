import { useCallback, useEffect, useState } from 'react';
import { Circle, RotateCcw, Save, Square, Trash2, X } from 'lucide-react';
import type {
  CameraMode,
  CustomPreset,
  DroneSpec,
  FlightMode,
  PIDConfig,
  RatesConfig,
  ThrottleMode,
} from '../types/drone';
import { createPreset, deletePreset, fetchPresets } from '../api/client';
import { ACADEMY_MISSIONS } from '../sim/gameManager';
import type { GameMode } from '../sim/gameManager';
import type { SolverKind } from '../state/AppContext';
import { COLORS, Segmented, SliderRow } from '../lib/ui';

type Axis = 'roll' | 'pitch' | 'yaw';
const AXIS_IDX: Record<Axis, 0 | 1 | 2> = { roll: 0, pitch: 1, yaw: 2 };

export interface QuickTuneProps {
  open: boolean;
  onClose: () => void;
  drone: DroneSpec;
  pid: PIDConfig;
  onPid: (p: PIDConfig) => void;
  rates: RatesConfig;
  onRates: (r: RatesConfig) => void;
  windMs: number;
  onWind: (v: number) => void;
  cameraTilt: number;
  onCameraTilt: (v: number) => void;
  flightMode: FlightMode;
  onFlightMode: (m: FlightMode) => void;
  throttleMode: ThrottleMode;
  onThrottleMode: (m: ThrottleMode) => void;
  cameraMode: CameraMode;
  onCameraMode: (m: CameraMode) => void;
  gameMode: GameMode;
  onGameMode: (m: GameMode) => void;
  missionId: string;
  onMission: (id: string) => void;
  solver: SolverKind;
  onSolver: (s: SolverKind) => void;
  backendOnline: boolean;
  recording: boolean;
  recordSamples: number;
  onToggleRecord: () => void;
  onResetDefaults: () => void;
  notify: (text: string, tone?: 'info' | 'ok' | 'warn' | 'error') => void;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b px-4 py-3" style={{ borderColor: COLORS.line }}>
      <h4 className="panel-title mb-2">{title}</h4>
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}

export default function QuickTuneDrawer(p: QuickTuneProps) {
  const { drone, pid, rates, notify } = p;
  const [axis, setAxis] = useState<Axis>('roll');
  const [presets, setPresets] = useState<CustomPreset[]>([]);
  const [presetsOk, setPresetsOk] = useState(true);
  const [presetName, setPresetName] = useState('');
  const k = AXIS_IDX[axis];
  const g = pid[axis];

  const loadPresets = useCallback(() => {
    fetchPresets(drone.id)
      .then((r) => {
        setPresets(r);
        setPresetsOk(true);
      })
      .catch(() => setPresetsOk(false));
  }, [drone.id]);

  useEffect(() => {
    if (p.open) loadPresets();
  }, [p.open, loadPresets]);

  const setGain = (key: 'p' | 'i' | 'd' | 'ff', v: number) => p.onPid({ ...pid, [axis]: { ...g, [key]: v } });
  const setRate = (key: 'center_dps' | 'max_dps' | 'expo', v: number) => {
    const next: [number, number, number] = [...rates[key]];
    next[k] = v;
    p.onRates({ ...rates, [key]: next });
  };

  const savePreset = async () => {
    const name =
      presetName.trim() ||
      `${drone.name.split(' ')[0]} tune ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    try {
      await createPreset({ drone_id: drone.id, name, pid, rates, camera_tilt_deg: p.cameraTilt });
      setPresetName('');
      loadPresets();
      notify(`Preset “${name}” saved`, 'ok');
    } catch {
      notify('Could not save preset — is the backend running?', 'error');
    }
  };

  const loadPreset = (pr: CustomPreset) => {
    p.onPid(pr.pid);
    p.onRates(pr.rates);
    p.onCameraTilt(pr.camera_tilt_deg);
    notify(`Loaded “${pr.name}”`, 'ok');
  };

  const removePreset = async (id: string) => {
    try {
      await deletePreset(id);
      loadPresets();
    } catch {
      notify('Delete failed', 'error');
    }
  };

  return (
    <aside
      className={`absolute bottom-0 right-0 top-0 z-20 flex w-[340px] max-w-full flex-col border-l transition-transform duration-200 ${p.open ? 'translate-x-0' : 'pointer-events-none translate-x-full'}`}
      style={{ background: 'rgba(15,21,34,0.94)', borderColor: COLORS.line, backdropFilter: 'blur(16px)' }}
      aria-hidden={!p.open}
    >
      <header className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: COLORS.line }}>
        <div>
          <div className="text-[14px] font-semibold">Quick tune</div>
          <div className="text-[11.5px] text-[#94a3b8]">{drone.name}</div>
        </div>
        <div className="flex gap-1.5">
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.onResetDefaults} title="Restore stock tune">
            <RotateCcw size={13} />
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={p.onClose} aria-label="Close quick tune">
            <X size={14} />
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Game mode">
          <Segmented
            size="sm"
            value={p.gameMode}
            onChange={p.onGameMode}
            options={[
              { value: 'free_flight' as GameMode, label: 'Free' },
              { value: 'time_trial' as GameMode, label: 'Time Trial' },
              { value: 'academy' as GameMode, label: 'Academy Mission' },
            ]}
          />
          {p.gameMode === 'academy' && (
            <select
              className="w-full"
              value={p.missionId}
              onChange={(e) => p.onMission(e.target.value)}
              aria-label="Academy mission"
            >
              {ACADEMY_MISSIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.index}. {m.title}
                </option>
              ))}
            </select>
          )}
          {p.gameMode === 'time_trial' && (
            <p className="text-[11.5px] text-[#94a3b8]">
              Fly through gate 0 to start the clock, then follow the highlighted gates to the finish.
            </p>
          )}
        </Section>

        <Section title="Control & camera">
          <div>
            <div className="mb-1 text-[11.5px] text-[#94a3b8]">Throttle mode</div>
            <Segmented
              size="sm"
              value={p.throttleMode}
              onChange={p.onThrottleMode}
              options={[
                {
                  value: 'smart_hover' as ThrottleMode,
                  label: 'Smart Hover',
                  title: 'Spring-centred stick = hover throttle',
                },
                {
                  value: 'trigger_assist' as ThrottleMode,
                  label: 'Trigger Assist',
                  title: 'R2 throttle, L2 hover assist',
                },
                {
                  value: 'raw_mode2' as ThrottleMode,
                  label: 'Raw Mode 2',
                  title: 'Full-range stick like a real radio',
                },
              ]}
            />
          </div>
          <div>
            <div className="mb-1 text-[11.5px] text-[#94a3b8]">Camera mode</div>
            <Segmented
              size="sm"
              value={p.cameraMode}
              onChange={p.onCameraMode}
              options={[
                { value: 'fpv' as CameraMode, label: 'FPV' },
                { value: 'chase' as CameraMode, label: 'Chase' },
                { value: 'los' as CameraMode, label: 'LOS' },
                { value: 'vectors' as CameraMode, label: 'Vectors' },
              ]}
            />
          </div>
          <div>
            <div className="mb-1 text-[11.5px] text-[#94a3b8]">Flight mode</div>
            <Segmented
              size="sm"
              value={p.flightMode}
              onChange={p.onFlightMode}
              options={[
                { value: 'angle' as FlightMode, label: 'Angle' },
                { value: 'horizon' as FlightMode, label: 'Horizon' },
                { value: 'acro' as FlightMode, label: 'Acro' },
              ]}
            />
          </div>
          <SliderRow
            label="Camera tilt"
            unit="°"
            value={p.cameraTilt}
            min={0}
            max={60}
            step={1}
            onChange={p.onCameraTilt}
          />
          <SliderRow
            label="Wind speed"
            unit=" m/s"
            digits={1}
            value={p.windMs}
            min={0}
            max={14}
            step={0.5}
            onChange={p.onWind}
          />
        </Section>

        <Section title="PID (live)">
          <Segmented
            size="sm"
            value={axis}
            onChange={setAxis}
            options={[
              { value: 'roll' as Axis, label: 'Roll' },
              { value: 'pitch' as Axis, label: 'Pitch' },
              { value: 'yaw' as Axis, label: 'Yaw' },
            ]}
          />
          <SliderRow label="P" value={g.p} min={0} max={200} step={1} onChange={(v) => setGain('p', v)} />
          <SliderRow label="I" value={g.i} min={0} max={200} step={1} onChange={(v) => setGain('i', v)} />
          <SliderRow label="D" value={g.d} min={0} max={200} step={1} onChange={(v) => setGain('d', v)} />
          <SliderRow label="FF" value={g.ff} min={0} max={250} step={1} onChange={(v) => setGain('ff', v)} />
        </Section>

        <Section title={`Rates · ${axis}`}>
          <SliderRow
            label="Center rate"
            unit="°/s"
            value={rates.center_dps[k]}
            min={20}
            max={400}
            step={5}
            onChange={(v) => setRate('center_dps', v)}
          />
          <SliderRow
            label="Max rate"
            unit="°/s"
            value={rates.max_dps[k]}
            min={100}
            max={1000}
            step={10}
            onChange={(v) => setRate('max_dps', v)}
          />
          <SliderRow
            label="Expo"
            digits={2}
            value={rates.expo[k]}
            min={0}
            max={0.9}
            step={0.01}
            onChange={(v) => setRate('expo', v)}
          />
        </Section>

        <Section title="Solver & recording">
          <Segmented
            size="sm"
            value={p.solver}
            onChange={p.onSolver}
            options={[
              { value: 'python' as SolverKind, label: 'Python NumPy' },
              { value: 'local' as SolverKind, label: 'Local RK4' },
            ]}
          />
          {p.solver === 'python' && !p.backendOnline && (
            <p className="text-[11.5px] text-[#fbbf24]">Backend offline — using Local RK4 until it comes back.</p>
          )}
          <button
            type="button"
            className={`btn w-full ${p.recording ? 'btn-danger' : ''}`}
            onClick={p.onToggleRecord}
            disabled={!p.backendOnline || p.solver !== 'python'}
          >
            {p.recording ? <Square size={13} /> : <Circle size={13} className="text-[#f43f5e]" />}
            {p.recording ? `Stop recording · ${p.recordSamples}` : 'Start blackbox recording'}
          </button>
          {(!p.backendOnline || p.solver !== 'python') && (
            <p className="text-[11.5px] text-[#64748b]">
              Blackbox logging runs on the Python solver and saves to SQLite.
            </p>
          )}
        </Section>

        <Section title="Presets (SQLite)">
          <div className="flex gap-2">
            <input
              type="text"
              className="min-w-0 flex-1"
              placeholder="Preset name"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
            />
            <button type="button" className="btn btn-primary" onClick={savePreset}>
              <Save size={13} />
              Save
            </button>
          </div>
          {!presetsOk && (
            <p className="text-[11.5px] text-[#fbbf24]">Presets need the backend — currently unreachable.</p>
          )}
          <ul className="space-y-1">
            {presets.map((pr) => (
              <li
                key={pr.id}
                className="flex items-center gap-2 rounded-md border px-2 py-1.5"
                style={{ borderColor: COLORS.line }}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-medium text-[#f1f5f9]">{pr.name}</div>
                  <div className="num mono text-[10.5px] text-[#64748b]">
                    P{pr.pid.roll.p} I{pr.pid.roll.i} D{pr.pid.roll.d}
                  </div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => loadPreset(pr)}>
                  Load
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void removePreset(pr.id)}
                  aria-label="Delete preset"
                >
                  <Trash2 size={12} />
                </button>
              </li>
            ))}
            {presetsOk && presets.length === 0 && (
              <li className="text-[11.5px] text-[#64748b]">No saved presets for this drone yet.</li>
            )}
          </ul>
        </Section>
      </div>
    </aside>
  );
}
