import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plane, RotateCcw } from 'lucide-react';
import type {
  BatteryChemistry,
  BodePlotResult,
  DroneSpec,
  EnvelopeResult,
  PIDConfig,
  StepResponseResult,
  WhatIfResult,
} from '../../types/drone';
import { postBode, postEnvelope, postStepResponse, postWhatIf } from '../../api/client';
import { useApp } from '../../state/AppContext';
import { Panel, Segmented, SliderRow, Spinner } from '../../lib/ui';
import { Metric } from './Metric';
import { BodePanel, EndurancePanel, StepResponsePanel } from './ResultPanels';

/* ───────────────────────── Tuning & What-If ───────────────────────── */

type Axis = 'roll' | 'pitch' | 'yaw';

interface Mods {
  cells: number;
  capacity: number;
  chem: BatteryChemistry;
  propIn: number;
  payload: number;
  pid: PIDConfig;
}

function baselineMods(d: DroneSpec): Mods {
  return {
    cells: d.physics.battery_cells,
    capacity: d.physics.battery_capacity_mah,
    chem: d.physics.battery_chemistry,
    propIn: Number(((d.physics.prop_radius_m * 2) / 0.0254).toFixed(2)),
    payload: 0,
    pid: structuredClone(d.default_pid),
  };
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function TuningTab({ drone }: { drone: DroneSpec }) {
  const { requestFlight, notify } = useApp();
  const [axis, setAxis] = useState<Axis>('roll');
  const [mods, setMods] = useState<Mods>(() => baselineMods(drone));
  const base = useMemo(() => baselineMods(drone), [drone]);

  useEffect(() => setMods(baselineMods(drone)), [drone]);

  const dMods = useDebounced(mods, 320);
  const [step, setStep] = useState<StepResponseResult | null>(null);
  const [bode, setBode] = useState<BodePlotResult | null>(null);
  const [whatIf, setWhatIf] = useState<WhatIfResult | null>(null);
  const [payloadEnv, setPayloadEnv] = useState<EnvelopeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  useEffect(() => {
    const id = ++reqRef.current;
    setBusy(true);
    const pid = dMods.pid;
    const diff = <T,>(a: T, b: T): T | null => (a === b ? null : a);
    Promise.all([
      postStepResponse({ drone_id: drone.id, axis, pid }),
      postBode({ drone_id: drone.id, axis, pid }),
      postWhatIf({
        drone_id: drone.id,
        battery_cells: diff(dMods.cells, base.cells),
        battery_capacity_mah: diff(dMods.capacity, base.capacity),
        battery_chemistry: diff(dMods.chem, base.chem),
        prop_diameter_in: diff(dMods.propIn, base.propIn),
        payload_g: dMods.payload,
        pid,
      }),
      postEnvelope({ drone_id: drone.id, payload_g: dMods.payload }),
    ])
      .then(([s, b, w, e]) => {
        if (id !== reqRef.current) return;
        setStep(s);
        setBode(b);
        setWhatIf(w);
        setPayloadEnv(e);
        setError(null);
      })
      .catch((err: unknown) => {
        if (id !== reqRef.current) return;
        setError(err instanceof Error ? err.message : 'Analysis request failed');
      })
      .finally(() => {
        if (id === reqRef.current) setBusy(false);
      });
  }, [drone.id, axis, dMods, base]);

  const setPid = useCallback(
    (k: 'p' | 'i' | 'd' | 'ff', v: number) =>
      setMods((m) => ({ ...m, pid: { ...m.pid, [axis]: { ...m.pid[axis], [k]: v } } })),
    [axis],
  );
  const g = mods.pid[axis];
  const gBase = base.pid[axis];
  const dirty = JSON.stringify(mods) !== JSON.stringify(base);

  const apply = () => {
    // Only hardware what-ifs need the local solver's physics override; PID / payload-only edits
    // leave `physics` undefined so the user's chosen solver (Python or local) stays in charge.
    const hardwareChanged =
      mods.cells !== base.cells ||
      mods.capacity !== base.capacity ||
      mods.chem !== base.chem ||
      mods.propIn !== base.propIn;
    requestFlight({
      label: 'What-If config',
      pid: mods.pid,
      payload_g: mods.payload,
      physics: hardwareChanged ? whatIf?.modified_physics : undefined,
    });
    notify('Loaded your what-if build into the Flight Deck', 'ok');
  };

  return (
    <div className="grid grid-cols-1 gap-4 p-5 xl:grid-cols-[340px_1fr]">
      <div className="space-y-4">
        <Panel
          title="Airframe & power what-if"
          right={
            dirty && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMods(base)}>
                <RotateCcw size={12} />
                Reset
              </button>
            )
          }
        >
          <div className="space-y-4">
            <div>
              <div className="mb-1 text-[12px] text-[#94a3b8]">Battery cells</div>
              <Segmented
                size="sm"
                value={mods.cells}
                onChange={(v) => setMods((m) => ({ ...m, cells: v }))}
                options={[1, 2, 3, 4, 5, 6].map((c) => ({ value: c, label: `${c}S` }))}
              />
            </div>
            <div>
              <div className="mb-1 text-[12px] text-[#94a3b8]">Chemistry</div>
              <Segmented
                size="sm"
                value={mods.chem}
                onChange={(v) => setMods((m) => ({ ...m, chem: v }))}
                options={[
                  { value: 'lipo' as BatteryChemistry, label: 'LiPo' },
                  { value: 'liion' as BatteryChemistry, label: 'Li-Ion' },
                ]}
              />
            </div>
            <SliderRow
              label="Capacity"
              unit=" mAh"
              value={mods.capacity}
              min={150}
              max={6000}
              step={50}
              onChange={(v) => setMods((m) => ({ ...m, capacity: v }))}
            />
            <SliderRow
              label="Prop diameter"
              unit="″"
              digits={2}
              value={mods.propIn}
              min={Math.max(1, Number((base.propIn * 0.6).toFixed(1)))}
              max={Number((base.propIn * 1.5).toFixed(1))}
              step={0.05}
              onChange={(v) => setMods((m) => ({ ...m, propIn: v }))}
            />
            <SliderRow
              label="Payload"
              unit=" g"
              value={mods.payload}
              min={0}
              max={500}
              step={5}
              onChange={(v) => setMods((m) => ({ ...m, payload: v }))}
            />
          </div>
        </Panel>

        <Panel
          title="PID gains"
          right={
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
          }
        >
          <div className="space-y-3">
            <SliderRow
              label={`P  (stock ${gBase.p})`}
              value={g.p}
              min={0}
              max={Math.max(150, gBase.p * 2.5)}
              step={1}
              onChange={(v) => setPid('p', v)}
            />
            <SliderRow
              label={`I  (stock ${gBase.i})`}
              value={g.i}
              min={0}
              max={Math.max(150, gBase.i * 2.5)}
              step={1}
              onChange={(v) => setPid('i', v)}
            />
            <SliderRow
              label={`D  (stock ${gBase.d})`}
              value={g.d}
              min={0}
              max={Math.max(100, gBase.d * 2.5)}
              step={1}
              onChange={(v) => setPid('d', v)}
            />
            <SliderRow
              label={`FF (stock ${gBase.ff})`}
              value={g.ff}
              min={0}
              max={Math.max(250, gBase.ff * 2.5)}
              step={1}
              onChange={(v) => setPid('ff', v)}
            />
          </div>
        </Panel>

        <button type="button" className="btn btn-primary w-full" style={{ height: 38 }} onClick={apply}>
          <Plane size={15} />
          Apply & Test in 3D Flight Deck
        </button>
        {whatIf && whatIf.warnings.length > 0 && (
          <div className="space-y-1.5">
            {whatIf.warnings.map((w, i) => (
              <div
                key={i}
                className="rounded-lg border px-3 py-2 text-[12px]"
                style={{ borderColor: 'rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.07)', color: '#fde68a' }}
              >
                {w}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-4">
        <div className="flex items-center gap-3 text-[12px] text-[#94a3b8]">
          {busy && <Spinner label="Solving…" />}
          {error && (
            <span className="text-[#fda4af]">
              Analysis unavailable: {error}. Start the backend to run the NumPy solvers.
            </span>
          )}
        </div>

        {whatIf && (
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Metric
              label="Thrust : weight"
              value={`${whatIf.modified.twr.toFixed(2)} : 1`}
              tone={whatIf.delta_twr >= 0 ? 'emerald' : 'rose'}
            />
            <Metric
              label="Δ TWR"
              value={`${whatIf.delta_twr >= 0 ? '+' : ''}${whatIf.delta_twr.toFixed(2)}`}
              tone={whatIf.delta_twr >= 0 ? 'emerald' : 'rose'}
            />
            <Metric
              label="Ideal hover endurance"
              value={`${whatIf.modified.est_flight_time_min.toFixed(1)} min`}
              tone="cyan"
            />
            <Metric
              label="Δ Hover endurance"
              value={`${whatIf.delta_flight_time_min >= 0 ? '+' : ''}${whatIf.delta_flight_time_min.toFixed(1)} min`}
              tone={whatIf.delta_flight_time_min >= 0 ? 'emerald' : 'rose'}
            />
            <Metric label="Hover throttle" value={`${(whatIf.modified.hover_throttle * 100).toFixed(0)} %`} />
            <Metric label="Hover current" value={`${whatIf.modified.hover_current_a.toFixed(1)} A`} />
            <Metric label="Hover power" value={`${whatIf.modified.hover_power_w.toFixed(0)} W`} />
            <Metric label="Total mass" value={`${(whatIf.modified.total_mass_kg * 1000).toFixed(0)} g`} />
          </div>
        )}

        <StepResponsePanel axis={axis} step={step} busy={busy} />

        <BodePanel axis={axis} bode={bode} busy={busy} />

        <EndurancePanel drone={drone} whatIf={whatIf} payloadEnv={payloadEnv} busy={busy} />
      </div>
    </div>
  );
}
