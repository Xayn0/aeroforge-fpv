import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircuitBoard,
  ClipboardList,
  Code2,
  ExternalLink,
  Network,
  ShieldAlert,
  Table2,
  Wrench,
} from 'lucide-react';
import type { AssemblyStep, BOMItem, DroneSpec } from '../types/drone';
import { useApp } from '../state/AppContext';
import type { BlueprintTab } from '../state/AppContext';
import { COLORS, Panel, archLabel, useLocalStorage, usd } from '../lib/ui';
import SystemWiringSvg from './SystemWiringSvg';
import PcbLayoutSvg from './PcbLayoutSvg';
import CodeViewer from './CodeViewer';

const TABS: { id: BlueprintTab; label: string; icon: React.ReactNode }[] = [
  { id: 'wiring', label: 'System Wiring', icon: <Network size={14} /> },
  { id: 'pcb', label: 'PCB & Schematic', icon: <CircuitBoard size={14} /> },
  { id: 'bom', label: 'Bill of Materials', icon: <Table2 size={14} /> },
  { id: 'assembly', label: 'Build & Assembly', icon: <ClipboardList size={14} /> },
  { id: 'code', label: 'Firmware & Code', icon: <Code2 size={14} /> },
];

const CATEGORY_LABEL: Record<BOMItem['category'], string> = {
  frame: 'Frame',
  fc: 'Flight controller',
  esc_mosfet: 'ESC / MOSFET',
  motor: 'Motors',
  prop: 'Props',
  battery: 'Battery',
  rx: 'Receiver',
  vtx_cam: 'VTX & camera',
  misc: 'Misc',
};

function isHttp(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function BomTable({ drone }: { drone: DroneSpec }) {
  const [cat, setCat] = useState<BOMItem['category'] | 'all'>('all');
  const [q, setQ] = useState('');
  const cats = useMemo(() => Array.from(new Set(drone.bom.map((b) => b.category))), [drone.bom]);
  const rows = drone.bom.filter(
    (b) =>
      (cat === 'all' || b.category === cat) &&
      (q.trim() === '' || `${b.name} ${b.spec} ${b.purpose}`.toLowerCase().includes(q.trim().toLowerCase())),
  );
  const sum = (items: BOMItem[], f: (b: BOMItem) => number) => items.reduce((s, b) => s + f(b), 0);
  const totalW = sum(drone.bom, (b) => b.qty * b.unit_weight_g);
  const totalP = sum(drone.bom, (b) => b.qty * b.unit_price_usd);
  const shownW = sum(rows, (b) => b.qty * b.unit_weight_g);
  const shownP = sum(rows, (b) => b.qty * b.unit_price_usd);
  const filtered = rows.length !== drone.bom.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5" style={{ borderColor: COLORS.line }}>
        <button type="button" className="chip" data-active={cat === 'all'} onClick={() => setCat('all')}>
          All ({drone.bom.length})
        </button>
        {cats.map((c) => (
          <button key={c} type="button" className="chip" data-active={cat === c} onClick={() => setCat(c)}>
            {CATEGORY_LABEL[c]} ({drone.bom.filter((b) => b.category === c).length})
          </button>
        ))}
        <input
          type="text"
          className="ml-auto w-56"
          placeholder="Filter parts…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Filter parts"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Part</th>
              <th className="text-right">Qty</th>
              <th className="text-right">Weight</th>
              <th className="text-right">Price</th>
              <th>Purpose</th>
              <th>Link</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td>
                  <div className="font-medium text-[#f1f5f9]">{b.name}</div>
                  <div className="text-[11.5px] text-[#94a3b8]">{b.spec}</div>
                  <span className="badge mt-1">{CATEGORY_LABEL[b.category]}</span>
                </td>
                <td className="num mono text-right">{b.qty}</td>
                <td className="num mono text-right">
                  {(b.qty * b.unit_weight_g).toFixed(1)} g
                  {b.qty > 1 && <div className="text-[10.5px] text-[#64748b]">{b.unit_weight_g} g ea</div>}
                </td>
                <td className="num mono text-right">
                  {usd(b.qty * b.unit_price_usd)}
                  {b.qty > 1 && <div className="text-[10.5px] text-[#64748b]">{usd(b.unit_price_usd)} ea</div>}
                </td>
                <td className="max-w-[360px] text-[12.5px] text-[#cbd5e1]">{b.purpose}</td>
                <td>
                  {isHttp(b.url) ? (
                    <a
                      href={b.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[12px] text-[#22d3ee] hover:underline"
                    >
                      Source <ExternalLink size={11} />
                    </a>
                  ) : (
                    <span className="text-[#64748b]">—</span>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-8 text-center text-[#64748b]">
                  No parts match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <footer
        className="flex flex-wrap items-center gap-x-8 gap-y-2 border-t px-4 py-3"
        style={{ borderColor: COLORS.line, background: COLORS.card }}
      >
        <div>
          <div className="panel-title">Total AUW (parts)</div>
          <div className="num mono text-[18px] font-semibold text-[#f59e0b]">{totalW.toFixed(1)} g</div>
        </div>
        <div>
          <div className="panel-title">Total cost</div>
          <div className="num mono text-[18px] font-semibold text-[#10b981]">{usd(Number(totalP.toFixed(2)))}</div>
        </div>
        {filtered && (
          <div>
            <div className="panel-title">Filtered subtotal</div>
            <div className="num mono text-[14px] text-[#cbd5e1]">
              {shownW.toFixed(1)} g · {usd(Number(shownP.toFixed(2)))}
            </div>
          </div>
        )}
        <div className="ml-auto text-[11.5px] text-[#64748b]">
          {drone.auw_g} g AUW · ≈ {usd(drone.price_usd)}. Prices are rough estimates; links are supplier search pages,
          not specific products.
        </div>
      </footer>
    </div>
  );
}

/** Quad-X motor numbering and prop direction, viewed from above. Front of the drone is up. */
function QuadXDiagram() {
  const motors = [
    { id: 'M1', x: 220, y: 70, cw: false, name: 'Front-Right' },
    { id: 'M3', x: 80, y: 70, cw: true, name: 'Front-Left' },
    { id: 'M0', x: 220, y: 210, cw: true, name: 'Rear-Right' },
    { id: 'M2', x: 80, y: 210, cw: false, name: 'Rear-Left' },
  ];
  const arc = (cx: number, cy: number, cw: boolean) => {
    const r = 30;
    const a0 = (-150 * Math.PI) / 180;
    const a1 = (110 * Math.PI) / 180;
    const [s, e] = cw ? [a0, a1] : [a1, a0];
    const sx = cx + r * Math.cos(s);
    const sy = cy + r * Math.sin(s);
    const ex = cx + r * Math.cos(e);
    const ey = cy + r * Math.sin(e);
    const large = 1;
    const sweep = cw ? 1 : 0;
    // Arrow head tangent at end
    const tang = cw ? e + Math.PI / 2 : e - Math.PI / 2;
    const hx = ex + Math.cos(tang) * 7;
    const hy = ey + Math.sin(tang) * 7;
    const nx = Math.cos(e);
    const ny = Math.sin(e);
    return {
      d: `M${sx.toFixed(1)},${sy.toFixed(1)} A${r},${r} 0 ${large} ${sweep} ${ex.toFixed(1)},${ey.toFixed(1)}`,
      head: `${hx.toFixed(1)},${hy.toFixed(1)} ${(ex + nx * 4).toFixed(1)},${(ey + ny * 4).toFixed(1)} ${(ex - nx * 4).toFixed(1)},${(ey - ny * 4).toFixed(1)}`,
    };
  };
  return (
    <svg
      viewBox="0 0 300 290"
      className="mx-auto block w-full max-w-[320px]"
      role="img"
      aria-label="Quad-X motor rotation and prop direction"
    >
      <text x="150" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#22d3ee">
        ▲ FRONT (camera)
      </text>
      <line x1="80" y1="70" x2="220" y2="210" stroke="#334155" strokeWidth="6" strokeLinecap="round" />
      <line x1="220" y1="70" x2="80" y2="210" stroke="#334155" strokeWidth="6" strokeLinecap="round" />
      <rect x="120" y="108" width="60" height="64" rx="10" fill="#161e2e" stroke="#475569" />
      <text x="150" y="136" textAnchor="middle" fontSize="10" fill="#94a3b8">
        FC + ESC
      </text>
      <text x="150" y="150" textAnchor="middle" fontSize="9" fill="#64748b">
        battery below
      </text>
      <path d="M150 100 L143 112 L157 112 Z" fill="#22d3ee" />
      {motors.map((m) => {
        const a = arc(m.x, m.y, m.cw);
        const color = m.cw ? '#f59e0b' : '#22d3ee';
        return (
          <g key={m.id}>
            <circle
              cx={m.x}
              cy={m.y}
              r="30"
              fill={color}
              fillOpacity="0.08"
              stroke={color}
              strokeOpacity="0.3"
              strokeDasharray="3 3"
            />
            <circle cx={m.x} cy={m.y} r="11" fill="#0f1522" stroke={color} strokeWidth="2" />
            <text x={m.x} y={m.y + 3.5} textAnchor="middle" fontSize="10" fontWeight="700" fill="#f1f5f9">
              {m.id}
            </text>
            <path d={a.d} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
            <polygon points={a.head} fill={color} />
            <text
              x={m.x}
              y={m.y + (m.y < 140 ? -40 : 52)}
              textAnchor="middle"
              fontSize="10"
              fontWeight="600"
              fill={color}
            >
              {m.cw ? 'CW' : 'CCW'}
            </text>
            <text x={m.x} y={m.y + (m.y < 140 ? -52 : 63)} textAnchor="middle" fontSize="9" fill="#94a3b8">
              {m.name}
            </text>
          </g>
        );
      })}
      <text x="150" y="284" textAnchor="middle" fontSize="10" fill="#94a3b8">
        Props-IN (Betaflight default) · viewed from above
      </text>
    </svg>
  );
}

function StepCard({
  s,
  done,
  open,
  onToggleDone,
  onToggleOpen,
}: {
  s: AssemblyStep;
  done: boolean;
  open: boolean;
  onToggleDone: () => void;
  onToggleOpen: () => void;
}) {
  return (
    <li className="card overflow-hidden" style={{ borderColor: done ? 'rgba(16,185,129,0.35)' : undefined }}>
      <div className="flex items-start gap-3 p-3">
        <input
          type="checkbox"
          className="mt-1"
          checked={done}
          onChange={onToggleDone}
          aria-label={`Mark step ${s.step} done`}
        />
        <button type="button" className="min-w-0 flex-1 text-left" onClick={onToggleOpen} aria-expanded={open}>
          <div className="flex items-center gap-2">
            <span className="num mono text-[11px] font-semibold text-[#22d3ee]">
              STEP {String(s.step).padStart(2, '0')}
            </span>
            {s.safety_warning && (
              <span className="badge badge-rose">
                <ShieldAlert size={11} />
                Safety
              </span>
            )}
            {done && (
              <span className="badge badge-emerald">
                <CheckCircle2 size={11} />
                Done
              </span>
            )}
          </div>
          <div
            className={`text-[14px] font-semibold ${done ? 'text-[#94a3b8] line-through decoration-[#475569]' : 'text-[#f1f5f9]'}`}
          >
            {s.title}
          </div>
          <div className="text-[12.5px] text-[#94a3b8]">{s.summary}</div>
        </button>
      </div>
      {open && (
        <div className="slide-in space-y-3 border-t px-4 py-3" style={{ borderColor: COLORS.line }}>
          {s.safety_warning && (
            <div
              className="flex gap-2 rounded-lg border p-2.5 text-[12.5px]"
              style={{ borderColor: 'rgba(244,63,94,0.45)', background: 'rgba(244,63,94,0.08)', color: '#fecdd3' }}
            >
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[#f43f5e]" />
              <span>{s.safety_warning}</span>
            </div>
          )}
          <ul className="list-disc space-y-1 pl-5 text-[12.5px] text-[#cbd5e1] marker:text-[#475569]">
            {s.details.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-1.5">
            <Wrench size={12} className="text-[#64748b]" />
            {s.tools_needed.map((t) => (
              <span key={t} className="badge">
                {t}
              </span>
            ))}
          </div>
          <div
            className="flex gap-2 rounded-lg border p-2.5 text-[12.5px]"
            style={{ borderColor: 'rgba(16,185,129,0.35)', background: 'rgba(16,185,129,0.06)' }}
          >
            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[#10b981]" />
            <span className="text-[#d1fae5]">
              <b>Verify:</b> {s.verify_check}
            </span>
          </div>
        </div>
      )}
    </li>
  );
}

function AssemblyGuide({ drone }: { drone: DroneSpec }) {
  const [doneSteps, setDoneSteps] = useLocalStorage<number[]>(`aeroforge.assembly.${drone.id}`, []);
  const [openStep, setOpenStep] = useState<number | null>(drone.assembly_steps[0]?.step ?? null);
  const total = drone.assembly_steps.length;
  const doneCount = drone.assembly_steps.filter((s) => doneSteps.includes(s.step)).length;
  const allTools = useMemo(
    () => Array.from(new Set(drone.assembly_steps.flatMap((s) => s.tools_needed))),
    [drone.assembly_steps],
  );

  return (
    <div className="grid grid-cols-1 gap-5 p-5 xl:grid-cols-[1fr_360px]">
      <div className="min-w-0 space-y-3">
        <div className="card p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[13px] font-semibold text-[#f1f5f9]">Build progress</div>
            <div className="num mono text-[13px] text-[#94a3b8]">
              {doneCount} / {total}
            </div>
          </div>
          <div className="h-2 overflow-hidden rounded-full" style={{ background: 'rgba(148,163,184,0.15)' }}>
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${total ? (doneCount / total) * 100 : 0}%`, background: COLORS.emerald }}
            />
          </div>
          <div
            className="mt-3 flex items-start gap-2 rounded-lg border p-2.5 text-[12.5px]"
            style={{ borderColor: 'rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.07)', color: '#fde68a' }}
          >
            <ShieldAlert size={15} className="mt-0.5 shrink-0 text-[#f59e0b]" />
            <span>
              <b>Props OFF</b> for every bench test. Use a <b>smoke stopper</b> (or current-limited supply) for the
              first power-up, and never plug in a battery while holding the drone.
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="panel-title mr-1">Tools</span>
            {allTools.map((t) => (
              <span key={t} className="badge">
                {t}
              </span>
            ))}
          </div>
          {doneCount > 0 && (
            <button type="button" className="btn btn-ghost btn-sm mt-2" onClick={() => setDoneSteps([])}>
              Reset checklist
            </button>
          )}
        </div>
        <ol className="space-y-2.5">
          {drone.assembly_steps.map((s) => (
            <StepCard
              key={s.step}
              s={s}
              done={doneSteps.includes(s.step)}
              open={openStep === s.step}
              onToggleOpen={() => setOpenStep(openStep === s.step ? null : s.step)}
              onToggleDone={() =>
                setDoneSteps((p) => (p.includes(s.step) ? p.filter((x) => x !== s.step) : [...p, s.step]))
              }
            />
          ))}
        </ol>
      </div>
      <aside className="space-y-4">
        <Panel title="Quad-X rotation & prop direction">
          <QuadXDiagram />
          <ul className="mt-3 space-y-1.5 text-[12.5px] text-[#cbd5e1]">
            <li>
              <span className="font-semibold text-[#f59e0b]">CW motors</span> (M0 rear-right, M3 front-left) spin
              clockwise from above.
            </li>
            <li>
              <span className="font-semibold text-[#22d3ee]">CCW motors</span> (M1 front-right, M2 rear-left) spin
              counter-clockwise.
            </li>
            <li className="text-[#94a3b8]">
              Wrong prop direction or wrong motor order = the drone flips on take-off. Confirm in the configurator motor
              tab (props OFF) before the first flight.
            </li>
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

export default function BlueprintStudioView() {
  const { drone, drones, droneId, setDroneId, blueprintTab, setBlueprintTab, catalogState } = useApp();

  if (!drone) {
    return (
      <div className="p-8 text-center text-[13px] text-[#94a3b8]">
        {catalogState === 'loading'
          ? 'Loading blueprint data…'
          : 'Blueprint data unavailable — start the backend to load drone specs.'}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header
        className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-5 pt-3"
        style={{ borderColor: COLORS.line }}
      >
        <div className="flex items-center gap-3 pb-2">
          <div>
            <h1 className="text-[16px] font-semibold tracking-tight">Blueprint & PCB Studio</h1>
            <div className="text-[12px] text-[#94a3b8]">
              {drone.name} · {drone.prop_size_label} · {archLabel(drone)}
            </div>
          </div>
          <select
            value={droneId}
            onChange={(e) => setDroneId(e.target.value)}
            aria-label="Blueprint drone"
            className="ml-2"
          >
            {drones.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <nav className="-mb-px ml-auto flex overflow-x-auto" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={blueprintTab === t.id}
              className="tab"
              data-active={blueprintTab === t.id}
              onClick={() => setBlueprintTab(t.id)}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {blueprintTab === 'wiring' && <SystemWiringSvg drone={drone} />}
        {blueprintTab === 'pcb' && <PcbLayoutSvg drone={drone} />}
        {blueprintTab === 'bom' && (
          <div className="h-full min-h-[480px]">
            <BomTable drone={drone} />
          </div>
        )}
        {blueprintTab === 'assembly' && <AssemblyGuide key={drone.id} drone={drone} />}
        {blueprintTab === 'code' && <CodeViewer drone={drone} />}
      </div>
    </div>
  );
}
