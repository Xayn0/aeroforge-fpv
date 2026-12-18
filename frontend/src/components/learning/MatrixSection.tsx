import { useState } from 'react';
import { Plane, Wrench } from 'lucide-react';
import type { DroneSpec } from '../../types/drone';
import { useApp } from '../../state/AppContext';
import { COLORS, Panel } from '../../lib/ui';

/* ─────────────── 1. Frame × KV × Cells ─────────────── */

interface FrameRow {
  id: string;
  label: string;
  propIn: number;
  vtip: number;
  recommended: number[];
  droneIds: string[];
}

const FRAMES: FrameRow[] = [
  {
    id: 'micro',
    label: '65 mm whoop · 31 mm props',
    propIn: 1.2,
    vtip: 90,
    recommended: [1, 2],
    droneIds: ['nanobuzz_arduino', 'tinywhoop_65'],
  },
  { id: 'cine3', label: '3″ cinewhoop', propIn: 3.0, vtip: 165, recommended: [3, 4], droneIds: ['cinewhoop_3'] },
  { id: 'tooth35', label: '3.5″ toothpick', propIn: 3.5, vtip: 180, recommended: [3, 4], droneIds: ['toothpick_35'] },
  { id: 'five', label: '5″ freestyle', propIn: 5.0, vtip: 190, recommended: [4, 6], droneIds: ['freestyle_5'] },
  { id: 'seven', label: '7″ long range', propIn: 7.0, vtip: 160, recommended: [4, 6], droneIds: ['longrange_7'] },
];
const CELLS = [1, 2, 3, 4, 5, 6];

function optimalKv(f: FrameRow, cells: number): { kv: number; rpm: number } {
  const dM = f.propIn * 0.0254;
  const rpm = (f.vtip / (Math.PI * dM)) * 60;
  const kv = rpm / (cells * 3.7 * 0.8);
  return { kv, rpm };
}

function kvFmt(kv: number): string {
  return kv >= 10000 ? `${(kv / 1000).toFixed(1)}k` : kv.toFixed(0);
}

export function MatrixSection() {
  const { drones, setDroneId, setView, requestFlight } = useApp();
  const [sel, setSel] = useState<{ f: string; c: number }>({ f: 'five', c: 6 });
  const frame = FRAMES.find((f) => f.id === sel.f) ?? FRAMES[0];
  const { kv, rpm } = optimalKv(frame, sel.c);
  const linked = frame.droneIds.map((id) => drones.find((d) => d.id === id)).filter((d): d is DroneSpec => !!d);
  const ampsFor1kW = 1000 / (sel.c * 3.7);

  return (
    <Panel title="1 · Frame size × Motor KV × Cell count" bodyClassName="p-4">
      <p className="mb-3 max-w-3xl text-[13px] text-[#cbd5e1]">
        Props must spin near a safe <b>tip speed</b>. Bigger props need fewer RPM, so lower KV. More cells raise
        voltage, so you need <i>lower</i> KV to keep the same RPM — and the same power flows at fewer amps (cooler
        wires, less sag). Click a cell to see the sweet-spot KV.
      </p>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-1 text-center text-[12.5px]">
            <thead>
              <tr>
                <th className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                  Frame ↓ / Cells →
                </th>
                {CELLS.map((c) => (
                  <th key={c} className="num mono text-[12px] text-[#94a3b8]">
                    {c}S
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FRAMES.map((f) => (
                <tr key={f.id}>
                  <td className="pr-2 text-left text-[12.5px] text-[#e2e8f0]">{f.label}</td>
                  {CELLS.map((c) => {
                    const o = optimalKv(f, c);
                    const rec = f.recommended.includes(c);
                    const on = sel.f === f.id && sel.c === c;
                    const ours = drones.filter((d) => f.droneIds.includes(d.id) && d.physics.battery_cells === c);
                    return (
                      <td key={c}>
                        <button
                          type="button"
                          onClick={() => setSel({ f: f.id, c })}
                          className="num mono relative h-10 w-full rounded-md border text-[12px] font-semibold transition-colors"
                          style={{
                            borderColor: on ? COLORS.cyan : rec ? 'rgba(16,185,129,0.4)' : COLORS.line,
                            background: on
                              ? 'rgba(34,211,238,0.16)'
                              : rec
                                ? 'rgba(16,185,129,0.09)'
                                : 'rgba(148,163,184,0.03)',
                            color: rec || on ? '#f1f5f9' : '#64748b',
                          }}
                          title={`${f.label} on ${c}S → ≈${o.kv.toFixed(0)} KV`}
                        >
                          {kvFmt(o.kv)}
                          {ours.length > 0 && (
                            <span
                              className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px]"
                              style={{ background: COLORS.amber, color: '#1a1100' }}
                            >
                              ✈
                            </span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex flex-wrap gap-4 text-[11.5px] text-[#94a3b8]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-3 w-3 rounded-sm border"
                style={{ background: 'rgba(16,185,129,0.15)', borderColor: 'rgba(16,185,129,0.5)' }}
              />
              Typical build
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full" style={{ background: COLORS.amber }} />
              One of our six drones
            </span>
            <span>Values = ideal motor KV (RPM per volt, unloaded)</span>
          </div>
        </div>

        <div
          className="rounded-lg border p-3"
          style={{ borderColor: COLORS.line, background: 'rgba(148,163,184,0.04)' }}
        >
          <div className="text-[13px] font-semibold text-[#f1f5f9]">
            {frame.label} · {sel.c}S
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
            <div>
              <dt className="panel-title">Sweet-spot KV</dt>
              <dd className="num mono text-[18px] font-semibold text-[#22d3ee]">{kv.toFixed(0)}</dd>
            </div>
            <div>
              <dt className="panel-title">Loaded RPM</dt>
              <dd className="num mono text-[18px] font-semibold text-[#f1f5f9]">{(rpm / 1000).toFixed(1)}k</dd>
            </div>
            <div>
              <dt className="panel-title">Tip speed</dt>
              <dd className="num mono text-[14px] text-[#cbd5e1]">{frame.vtip} m/s</dd>
            </div>
            <div>
              <dt className="panel-title">Amps @ 1 kW</dt>
              <dd className="num mono text-[14px] text-[#cbd5e1]">{ampsFor1kW.toFixed(0)} A</dd>
            </div>
          </dl>
          <p className="mt-2 text-[12px] leading-relaxed text-[#94a3b8]">
            {sel.c === 1 && 'Single cell = simplest and safest; limited power, so tiny props at very high KV.'}
            {sel.c >= 2 && sel.c <= 4 && 'Mid-voltage sweet spot: good punch without exotic motors or huge currents.'}
            {sel.c >= 5 &&
              'High voltage: big thrust at modest current — great for heavy 5–7″ builds, but needs capable ESCs and capacitors.'}
          </p>
          <div className="mt-3 space-y-2">
            {linked.map((d) => (
              <div key={d.id} className="rounded-md border p-2" style={{ borderColor: COLORS.line }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[12.5px] font-medium text-[#f1f5f9]">{d.name}</span>
                  <span className="num mono text-[11px] text-[#94a3b8]">
                    {d.physics.battery_cells}S · {d.physics.motor_kv} KV
                  </span>
                </div>
                <div className="mt-1.5 flex gap-1.5">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => requestFlight({ droneId: d.id, label: d.name })}
                  >
                    <Plane size={12} />
                    Fly
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setDroneId(d.id);
                      setView('blueprint');
                    }}
                  >
                    <Wrench size={12} />
                    Blueprint
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  );
}
