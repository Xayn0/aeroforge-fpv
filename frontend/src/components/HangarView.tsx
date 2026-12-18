import { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Cpu, Lightbulb, Plane, Ruler, Scale, Timer, Wrench, Zap } from 'lucide-react';
import type { DroneSpec } from '../types/drone';
import { useApp } from '../state/AppContext';
import { COLORS, DIFFICULTY_BADGE, Panel, archLabel, usd } from '../lib/ui';

const RADAR_AXES: { key: string; alt: string[]; label: string }[] = [
  { key: 'speed', alt: [], label: 'Speed' },
  { key: 'agility', alt: [], label: 'Agility' },
  { key: 'stability', alt: [], label: 'Stability' },
  { key: 'efficiency', alt: [], label: 'Efficiency' },
  { key: 'cost_value', alt: ['value', 'cost'], label: 'Cost Value' },
  { key: 'simplicity', alt: ['build_simplicity', 'build'], label: 'Build Simplicity' },
];

const CMP_COLORS = ['#22d3ee', '#f59e0b', '#a78bfa'];

function radarValue(d: DroneSpec, key: string, alt: string[]): number {
  const s = d.radar_scores;
  for (const k of [key, ...alt]) if (typeof s[k] === 'number') return s[k];
  return 0;
}

function RadarChart({ drones }: { drones: DroneSpec[] }) {
  const size = 320;
  const c = size / 2;
  const R = 112;
  const n = RADAR_AXES.length;
  const pt = (i: number, v: number): [number, number] => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const r = (v / 100) * R;
    return [c + Math.cos(a) * r, c + Math.sin(a) * r];
  };
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className="mx-auto block w-full max-w-[380px]"
      role="img"
      aria-label="Fleet radar comparison"
    >
      {[20, 40, 60, 80, 100].map((ring) => (
        <polygon
          key={ring}
          points={RADAR_AXES.map((_, i) => pt(i, ring).join(',')).join(' ')}
          fill={ring === 100 ? 'rgba(148,163,184,0.04)' : 'none'}
          stroke="rgba(148,163,184,0.16)"
        />
      ))}
      {RADAR_AXES.map((a, i) => {
        const [x, y] = pt(i, 100);
        const [lx, ly] = pt(i, 122);
        return (
          <g key={a.key}>
            <line x1={c} y1={c} x2={x} y2={y} stroke="rgba(148,163,184,0.18)" />
            <text
              x={lx}
              y={ly + 3.5}
              textAnchor={Math.abs(lx - c) < 6 ? 'middle' : lx > c ? 'start' : 'end'}
              fontSize="11"
              fontWeight="600"
              fill="#cbd5e1"
            >
              {a.label}
            </text>
          </g>
        );
      })}
      {drones.map((d, di) => {
        const color = CMP_COLORS[di % CMP_COLORS.length];
        const pts = RADAR_AXES.map((a, i) => pt(i, radarValue(d, a.key, a.alt)));
        return (
          <g key={d.id}>
            <polygon
              points={pts.map((p) => p.join(',')).join(' ')}
              fill={color}
              fillOpacity="0.14"
              stroke={color}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            {pts.map((p, i) => (
              <circle key={i} cx={p[0]} cy={p[1]} r="3" fill={color} stroke="#080b12" strokeWidth="1.5" />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function Spec({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5" style={{ background: 'rgba(148,163,184,0.06)' }}>
      <span className="text-[#64748b]">{icon}</span>
      <div className="min-w-0">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">{label}</div>
        <div className="num mono truncate text-[13px] font-semibold text-[#f1f5f9]">{value}</div>
      </div>
    </div>
  );
}

function DroneCard({
  d,
  active,
  compared,
  onToggleCompare,
  compareDisabled,
}: {
  d: DroneSpec;
  active: boolean;
  compared: boolean;
  onToggleCompare: () => void;
  compareDisabled: boolean;
}) {
  const { setDroneId, setView, requestFlight } = useApp();
  const [open, setOpen] = useState(false);
  const arduino = d.physics.controller_arch === 'arduino_ymfc';
  return (
    <article
      className="card fade-in flex flex-col overflow-hidden"
      style={{
        borderColor: active ? 'rgba(34,211,238,0.5)' : undefined,
        boxShadow: active ? '0 0 0 1px rgba(34,211,238,0.25)' : undefined,
      }}
    >
      <div className="h-[3px]" style={{ background: d.visual_accent || COLORS.cyan }} />
      <div className="flex flex-1 flex-col gap-3 p-4">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-[15px] font-semibold text-[#f1f5f9]">{d.name}</h3>
            <p className="mt-0.5 line-clamp-2 text-[12.5px] text-[#94a3b8]">{d.tagline}</p>
          </div>
          <div
            className="num mono shrink-0 text-right text-[18px] font-semibold text-[#f1f5f9]"
            title="Estimated parts cost"
          >
            ≈{usd(d.price_usd)}
          </div>
        </header>

        <div className="flex flex-wrap gap-1.5">
          <span className={`badge ${DIFFICULTY_BADGE[d.difficulty]}`}>{d.difficulty}</span>
          <span className={`badge ${arduino ? 'badge-amber' : 'badge-cyan'}`}>
            <Cpu size={11} />
            {archLabel(d)}
          </span>
          <span className="badge">{d.prop_size_label}</span>
          <span className="badge">
            {d.physics.battery_cells}S {d.physics.battery_chemistry === 'liion' ? 'Li-Ion' : 'LiPo'}
          </span>
          {active && <span className="badge badge-emerald">Active</span>}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <Spec icon={<Scale size={13} />} label="AUW" value={`${d.auw_g} g`} />
          <Spec icon={<Ruler size={13} />} label="Wheelbase" value={`${d.wheelbase_mm} mm`} />
          <Spec icon={<Zap size={13} />} label="Thrust / Weight" value={`${d.physics.twr.toFixed(1)} : 1`} />
          <Spec
            icon={<Timer size={13} />}
            label="Typical mixed flight"
            value={`${d.physics.est_flight_time_min.toFixed(1)} min`}
          />
        </div>

        <p className="text-[12.5px] leading-relaxed text-[#94a3b8]">{d.flight_feel_summary}</p>

        <button
          type="button"
          className="btn btn-ghost btn-sm self-start"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <Lightbulb size={13} className="text-[#f59e0b]" />
          Design notes
          {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
        {open && (
          <ul className="slide-in -mt-1 space-y-2">
            {d.patterns.map((p) => (
              <li
                key={p.title}
                className="rounded-lg border p-2.5"
                style={{ borderColor: COLORS.line, background: 'rgba(245,158,11,0.04)' }}
              >
                <div className="text-[12.5px] font-semibold text-[#fbbf24]">{p.title}</div>
                <div className="mt-0.5 text-[12.5px] text-[#e2e8f0]">{p.takeaway}</div>
                <div className="mt-0.5 text-[11.5px] text-[#94a3b8]">Why it matters: {p.why_it_matters}</div>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => requestFlight({ droneId: d.id, label: `Fly ${d.name}` })}
          >
            <Plane size={14} />
            Fly This Drone
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setDroneId(d.id);
              setView('blueprint');
            }}
          >
            <Wrench size={14} />
            Inspect Blueprint
          </button>
          <label
            className={`ml-auto inline-flex items-center gap-1.5 text-[12px] ${compareDisabled && !compared ? 'opacity-40' : 'cursor-pointer text-[#cbd5e1]'}`}
            title={compareDisabled && !compared ? 'Compare up to 3 drones' : 'Add to comparator'}
          >
            <input
              type="checkbox"
              checked={compared}
              disabled={compareDisabled && !compared}
              onChange={onToggleCompare}
            />
            Compare
          </label>
        </div>
      </div>
    </article>
  );
}

interface CmpRow {
  label: string;
  get: (d: DroneSpec) => number;
  fmt: (v: number) => string;
  better: 'high' | 'low' | 'none';
}

const CMP_ROWS: CmpRow[] = [
  { label: 'Price', get: (d) => d.price_usd, fmt: (v) => usd(v), better: 'low' },
  { label: 'All-up weight', get: (d) => d.auw_g, fmt: (v) => `${v} g`, better: 'low' },
  { label: 'Wheelbase', get: (d) => d.wheelbase_mm, fmt: (v) => `${v} mm`, better: 'none' },
  { label: 'Thrust-to-weight', get: (d) => d.physics.twr, fmt: (v) => `${v.toFixed(1)} : 1`, better: 'high' },
  {
    label: 'Typical mixed flight',
    get: (d) => d.physics.est_flight_time_min,
    fmt: (v) => `${v.toFixed(1)} min`,
    better: 'high',
  },
  {
    label: 'Max speed',
    get: (d) => d.physics.max_speed_ms,
    fmt: (v) => `${v.toFixed(0)} m/s · ${(v * 3.6).toFixed(0)} km/h`,
    better: 'high',
  },
  {
    label: 'Hover throttle',
    get: (d) => d.physics.hover_throttle_est * 100,
    fmt: (v) => `${v.toFixed(0)} %`,
    better: 'low',
  },
  {
    label: 'Battery',
    get: (d) => d.physics.battery_capacity_mah * d.physics.battery_cells,
    fmt: (v) => `${(v / 1000).toFixed(1)} Ah·S`,
    better: 'high',
  },
];

function Comparator({
  picks,
  drones,
  setPicks,
}: {
  picks: string[];
  drones: DroneSpec[];
  setPicks: (ids: string[]) => void;
}) {
  const chosen = picks.map((id) => drones.find((d) => d.id === id)).filter((d): d is DroneSpec => !!d);
  return (
    <Panel
      title="Fleet comparator"
      right={<span className="text-[11.5px] text-[#64748b]">Pick 2–3 drones</span>}
      bodyClassName="p-4"
    >
      <div className="mb-4 flex flex-wrap gap-1.5">
        {drones.map((d) => {
          const idx = picks.indexOf(d.id);
          const on = idx >= 0;
          return (
            <button
              key={d.id}
              type="button"
              className="chip"
              data-active={on}
              style={
                on
                  ? {
                      borderColor: CMP_COLORS[idx % 3],
                      color: CMP_COLORS[idx % 3],
                      background: 'rgba(148,163,184,0.06)',
                    }
                  : undefined
              }
              onClick={() => {
                if (on) setPicks(picks.filter((p) => p !== d.id));
                else if (picks.length < 3) setPicks([...picks, d.id]);
                else setPicks([...picks.slice(1), d.id]);
              }}
            >
              {on && <Check size={11} />}
              {d.name}
            </button>
          );
        })}
      </div>

      {chosen.length < 2 ? (
        <div className="py-10 text-center text-[13px] text-[#94a3b8]">
          Select at least two drones to see the side-by-side comparison.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(280px,380px)_1fr]">
          <div>
            <RadarChart drones={chosen} />
            <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1">
              {chosen.map((d, i) => (
                <span key={d.id} className="inline-flex items-center gap-1.5 text-[12px] text-[#cbd5e1]">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: CMP_COLORS[i % 3] }} />
                  {d.name}
                </span>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th />
                  {chosen.map((d, i) => (
                    <th key={d.id} style={{ color: CMP_COLORS[i % 3] }}>
                      {d.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CMP_ROWS.map((r) => {
                  const vals = chosen.map(r.get);
                  const best = r.better === 'high' ? Math.max(...vals) : r.better === 'low' ? Math.min(...vals) : NaN;
                  return (
                    <tr key={r.label}>
                      <td className="text-[#94a3b8]">{r.label}</td>
                      {vals.map((v, i) => (
                        <td
                          key={chosen[i].id}
                          className="num mono"
                          style={{
                            color: v === best ? COLORS.emerald : COLORS.ink,
                            fontWeight: v === best ? 600 : 400,
                          }}
                        >
                          {r.fmt(v)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
                <tr>
                  <td className="text-[#94a3b8]">Firmware</td>
                  {chosen.map((d) => (
                    <td key={d.id}>
                      <span
                        className={`badge ${d.physics.controller_arch === 'arduino_ymfc' ? 'badge-amber' : 'badge-cyan'}`}
                      >
                        {archLabel(d)}
                      </span>
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="text-[#94a3b8]">Difficulty</td>
                  {chosen.map((d) => (
                    <td key={d.id}>
                      <span className={`badge ${DIFFICULTY_BADGE[d.difficulty]}`}>{d.difficulty}</span>
                    </td>
                  ))}
                </tr>
                {RADAR_AXES.map((a) => {
                  const vals = chosen.map((d) => radarValue(d, a.key, a.alt));
                  const best = Math.max(...vals);
                  return (
                    <tr key={a.key}>
                      <td className="text-[#94a3b8]">{a.label}</td>
                      {vals.map((v, i) => (
                        <td key={chosen[i].id}>
                          <div className="flex items-center gap-2">
                            <div
                              className="h-1.5 w-20 overflow-hidden rounded-full"
                              style={{ background: 'rgba(148,163,184,0.15)' }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${v}%`, background: CMP_COLORS[i % 3] }}
                              />
                            </div>
                            <span
                              className="num mono text-[12px]"
                              style={{ color: v === best ? COLORS.emerald : COLORS.muted }}
                            >
                              {v.toFixed(0)}
                            </span>
                          </div>
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Panel>
  );
}

export default function HangarView() {
  const { drones, droneId, catalogState } = useApp();
  const [picks, setPicks] = useState<string[]>(['nanobuzz_arduino', 'tinywhoop_65', 'freestyle_5']);
  const validPicks = useMemo(() => picks.filter((id) => drones.some((d) => d.id === id)), [picks, drones]);

  if (drones.length === 0) {
    return (
      <div className="p-8 text-center text-[13px] text-[#94a3b8]">
        {catalogState === 'loading'
          ? 'Loading fleet…'
          : 'Fleet data unavailable — start the backend to load the six drones.'}
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-[1500px] flex-col gap-6 p-6">
        <header>
          <h1 className="text-[20px] font-semibold tracking-tight">Drone Hangar</h1>
          <p className="mt-1 max-w-3xl text-[13px] text-[#94a3b8]">
            Six representative builds, from an Arduino brushed micro to a 7&Prime; Li-Ion cruiser. Specs and prices are
            estimates for each class, not measurements of a specific product; the simulator uses exactly these numbers.
          </p>
        </header>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {drones.map((d) => (
            <DroneCard
              key={d.id}
              d={d}
              active={d.id === droneId}
              compared={validPicks.includes(d.id)}
              compareDisabled={validPicks.length >= 3}
              onToggleCompare={() =>
                setPicks((p) => (p.includes(d.id) ? p.filter((x) => x !== d.id) : [...p, d.id].slice(-3)))
              }
            />
          ))}
        </div>

        <Comparator picks={validPicks} drones={drones} setPicks={setPicks} />
      </div>
    </div>
  );
}
