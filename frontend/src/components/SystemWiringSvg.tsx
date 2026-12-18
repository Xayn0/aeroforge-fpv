import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import type { BusType, DroneSpec, WiringEdge, WiringNode } from '../types/drone';
import { BUS_COLORS, BUS_LABELS, COLORS } from '../lib/ui';

type Selection = { kind: 'node'; id: string } | { kind: 'edge'; id: string } | null;
type Side = 'l' | 'r' | 't' | 'b';

const CATEGORY_COLORS: Record<WiringNode['category'], string> = {
  mcu: '#22d3ee',
  imu: '#a78bfa',
  power: '#f43f5e',
  esc: '#f59e0b',
  motor: '#10b981',
  rx: '#38bdf8',
  vtx: '#f472b6',
  misc: '#94a3b8',
};

interface RoutedEdge {
  edge: WiringEdge;
  d: string;
  lx: number;
  ly: number;
}

function pickSides(a: WiringNode, b: WiringNode): [Side, Side] {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  const dx = bx - ax;
  const dy = by - ay;
  // Prefer horizontal routing when the nodes are clearly side by side.
  if (Math.abs(dx) * 0.7 >= Math.abs(dy) || a.x + a.width < b.x - 8 || b.x + b.width < a.x - 8) {
    return dx >= 0 ? ['r', 'l'] : ['l', 'r'];
  }
  return dy >= 0 ? ['b', 't'] : ['t', 'b'];
}

function route(nodes: WiringNode[], edges: WiringEdge[]): RoutedEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const sides = new Map<string, [Side, Side]>();
  // Collect attachments per node-side so parallel traces fan out instead of overlapping.
  const attach = new Map<string, { edgeId: string; end: 0 | 1; sortKey: number }[]>();
  for (const e of edges) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b) continue;
    const [sa, sb] = pickSides(a, b);
    sides.set(e.id, [sa, sb]);
    const keyA = `${a.id}:${sa}`;
    const keyB = `${b.id}:${sb}`;
    const horizA = sa === 'l' || sa === 'r';
    const horizB = sb === 'l' || sb === 'r';
    const ca = horizA ? b.y + b.height / 2 : b.x + b.width / 2;
    const cb = horizB ? a.y + a.height / 2 : a.x + a.width / 2;
    attach.set(keyA, [...(attach.get(keyA) ?? []), { edgeId: e.id, end: 0, sortKey: ca }]);
    attach.set(keyB, [...(attach.get(keyB) ?? []), { edgeId: e.id, end: 1, sortKey: cb }]);
  }
  const anchor = new Map<string, [number, number]>();
  for (const [key, list] of attach) {
    const [nid, side] = key.split(':') as [string, Side];
    const n = byId.get(nid);
    if (!n) continue;
    list.sort((p, q) => p.sortKey - q.sortKey);
    list.forEach((item, idx) => {
      const f = (idx + 1) / (list.length + 1);
      let x: number;
      let y: number;
      if (side === 'l') [x, y] = [n.x, n.y + n.height * f];
      else if (side === 'r') [x, y] = [n.x + n.width, n.y + n.height * f];
      else if (side === 't') [x, y] = [n.x + n.width * f, n.y];
      else [x, y] = [n.x + n.width * f, n.y + n.height];
      anchor.set(`${item.edgeId}:${item.end}`, [x, y]);
    });
  }
  const out: RoutedEdge[] = [];
  edges.forEach((e, i) => {
    const s = sides.get(e.id);
    const p1 = anchor.get(`${e.id}:0`);
    const p2 = anchor.get(`${e.id}:1`);
    if (!s || !p1 || !p2) return;
    const [x1, y1] = p1;
    const [x2, y2] = p2;
    const jitter = ((i % 5) - 2) * 4;
    let d: string;
    let lx: number;
    let ly: number;
    if (s[0] === 'l' || s[0] === 'r') {
      const mx = (x1 + x2) / 2 + jitter;
      d = `M${x1},${y1} H${mx} V${y2} H${x2}`;
      lx = mx;
      ly = (y1 + y2) / 2;
    } else {
      const my = (y1 + y2) / 2 + jitter;
      d = `M${x1},${y1} V${my} H${x2} V${y2}`;
      lx = (x1 + x2) / 2;
      ly = my;
    }
    out.push({ edge: e, d, lx, ly });
  });
  return out;
}

function Inspector({
  drone,
  selection,
  onSelect,
}: {
  drone: DroneSpec;
  selection: Selection;
  onSelect: (s: Selection) => void;
}) {
  const nodes = drone.wiring_nodes;
  const edges = drone.wiring_edges;
  const nodeById = (id: string) => nodes.find((n) => n.id === id);

  if (!selection) {
    return (
      <div className="p-4 text-[12.5px] text-[#94a3b8]">
        <div className="mb-1 text-[13px] font-semibold text-[#f1f5f9]">Inspector</div>
        Click any block or wire to see exact pins, voltage and current limits — with a plain-English explanation and the
        engineering detail behind it.
        <div className="mt-3 text-[11.5px] text-[#64748b]">Drag to pan · scroll to zoom</div>
      </div>
    );
  }

  if (selection.kind === 'node') {
    const n = nodeById(selection.id);
    if (!n) return null;
    const connected = edges.filter((e) => e.source === n.id || e.target === n.id);
    return (
      <div className="slide-in space-y-3 p-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: CATEGORY_COLORS[n.category] }} />
            <h4 className="text-[14px] font-semibold text-[#f1f5f9]">{n.label}</h4>
          </div>
          <div className="text-[12px] text-[#94a3b8]">{n.subtitle}</div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <span className="badge badge-amber num">{n.voltage}</span>
          <span className="badge">{n.category}</span>
        </div>
        <div>
          <div className="panel-title mb-1">Pins</div>
          <div className="flex flex-wrap gap-1">
            {n.pins.map((p) => (
              <span
                key={p}
                className="mono rounded border px-1.5 py-0.5 text-[11px] text-[#cbd5e1]"
                style={{ borderColor: COLORS.line }}
              >
                {p}
              </span>
            ))}
          </div>
        </div>
        <div>
          <div className="panel-title mb-1">In plain English</div>
          <p className="text-[12.5px] leading-relaxed text-[#e2e8f0]">{n.plain_explanation}</p>
        </div>
        <div>
          <div className="panel-title mb-1">Engineering detail</div>
          <p className="text-[12px] leading-relaxed text-[#94a3b8]">{n.engineer_detail}</p>
        </div>
        <div>
          <div className="panel-title mb-1">Connections ({connected.length})</div>
          <ul className="space-y-1">
            {connected.map((e) => {
              const other = nodeById(e.source === n.id ? e.target : e.source);
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] hover:bg-[rgba(148,163,184,0.08)]"
                    onClick={() => onSelect({ kind: 'edge', id: e.id })}
                  >
                    <span className="h-[3px] w-4 shrink-0 rounded" style={{ background: BUS_COLORS[e.bus_type] }} />
                    <span className="truncate text-[#e2e8f0]">{e.label}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-[#64748b]">{other?.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    );
  }

  const e = edges.find((x) => x.id === selection.id);
  if (!e) return null;
  const a = nodeById(e.source);
  const b = nodeById(e.target);
  return (
    <div className="slide-in space-y-3 p-4">
      <div>
        <div className="flex items-center gap-2">
          <span className="h-[4px] w-5 rounded" style={{ background: BUS_COLORS[e.bus_type] }} />
          <h4 className="text-[14px] font-semibold text-[#f1f5f9]">{e.label}</h4>
        </div>
        <div className="text-[12px] text-[#94a3b8]">{BUS_LABELS[e.bus_type]}</div>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-[12px]">
        <button
          type="button"
          className="rounded-md border p-2 text-left hover:bg-[rgba(148,163,184,0.08)]"
          style={{ borderColor: COLORS.line }}
          onClick={() => onSelect({ kind: 'node', id: e.source })}
        >
          <div className="truncate font-semibold text-[#f1f5f9]">{a?.label}</div>
          <div className="mono text-[11px] text-[#22d3ee]">{e.source_pin}</div>
        </button>
        <span className="text-[#64748b]">→</span>
        <button
          type="button"
          className="rounded-md border p-2 text-left hover:bg-[rgba(148,163,184,0.08)]"
          style={{ borderColor: COLORS.line }}
          onClick={() => onSelect({ kind: 'node', id: e.target })}
        >
          <div className="truncate font-semibold text-[#f1f5f9]">{b?.label}</div>
          <div className="mono text-[11px] text-[#22d3ee]">{e.target_pin}</div>
        </button>
      </div>
      {e.max_current_a != null && (
        <div className="flex items-baseline gap-2">
          <span className="panel-title">Max current</span>
          <span className="num mono text-[15px] font-semibold text-[#f59e0b]">{e.max_current_a} A</span>
        </div>
      )}
      <div>
        <div className="panel-title mb-1">Notes</div>
        <p className="text-[12.5px] leading-relaxed text-[#e2e8f0]">{e.notes}</p>
      </div>
    </div>
  );
}

export default function SystemWiringSvg({ drone }: { drone: DroneSpec }) {
  const nodes = drone.wiring_nodes;
  const edges = drone.wiring_edges;
  const [selection, setSelection] = useState<Selection>(null);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const [showLabels, setShowLabels] = useState(true);
  const [view, setView] = useState({ tx: 0, ty: 0, k: 1 });
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);

  useEffect(() => {
    setSelection(null);
    setView({ tx: 0, ty: 0, k: 1 });
  }, [drone.id]);

  const bbox = useMemo(() => {
    if (nodes.length === 0) return { x: 0, y: 0, w: 800, h: 500 };
    const minX = Math.min(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxX = Math.max(...nodes.map((n) => n.x + n.width));
    const maxY = Math.max(...nodes.map((n) => n.y + n.height));
    const pad = 40;
    return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
  }, [nodes]);

  const routed = useMemo(() => route(nodes, edges), [nodes, edges]);

  const { litEdges, litNodes } = useMemo(() => {
    const le = new Set<string>();
    const ln = new Set<string>();
    if (selection?.kind === 'node') {
      ln.add(selection.id);
      for (const e of edges) {
        if (e.source === selection.id || e.target === selection.id) {
          le.add(e.id);
          ln.add(e.source);
          ln.add(e.target);
        }
      }
    } else if (selection?.kind === 'edge') {
      const e = edges.find((x) => x.id === selection.id);
      if (e) {
        le.add(e.id);
        ln.add(e.source);
        ln.add(e.target);
      }
    }
    return { litEdges: le, litNodes: ln };
  }, [selection, edges]);

  const present = useMemo(() => Array.from(new Set(edges.map((e) => e.bus_type))) as BusType[], [edges]);

  const pxRatio = useCallback(() => {
    const el = svgRef.current;
    if (!el) return 1;
    const r = el.getBoundingClientRect();
    return Math.max(bbox.w / r.width, bbox.h / r.height);
  }, [bbox]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      const ratio = Math.max(bbox.w / r.width, bbox.h / r.height);
      // Cursor position in viewBox user units (accounting for letterboxing).
      const offX = (r.width - bbox.w / ratio) / 2;
      const offY = (r.height - bbox.h / ratio) / 2;
      const ux = bbox.x + (ev.clientX - r.left - offX) * ratio;
      const uy = bbox.y + (ev.clientY - r.top - offY) * ratio;
      setView((v) => {
        const k = Math.min(4, Math.max(0.4, v.k * (ev.deltaY < 0 ? 1.12 : 1 / 1.12)));
        const f = k / v.k;
        return { k, tx: ux - (ux - v.tx) * f, ty: uy - (uy - v.ty) * f };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [bbox]);

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    dragRef.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (!d.moved) return;
    const ratio = pxRatio();
    setView((v) => ({ ...v, tx: d.tx + dx * ratio, ty: d.ty + dy * ratio }));
  };
  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d && !d.moved) setSelection(null);
  };

  const zoomBy = (f: number) => setView((v) => ({ ...v, k: Math.min(4, Math.max(0.4, v.k * f)) }));
  const dimmed = selection != null;

  if (nodes.length === 0) {
    return <div className="p-8 text-center text-[13px] text-[#94a3b8]">This drone has no wiring diagram data.</div>;
  }

  return (
    <div className="grid h-full min-h-[520px] grid-cols-1 lg:grid-cols-[1fr_340px]">
      <div className="relative min-h-[420px] overflow-hidden" style={{ background: '#0a0f1a' }}>
        <svg
          ref={svgRef}
          viewBox={`${bbox.x} ${bbox.y} ${bbox.w} ${bbox.h}`}
          className="block h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          role="img"
          aria-label={`${drone.name} system wiring diagram`}
        >
          <defs>
            <pattern id="wire-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M24 0H0V24" fill="none" stroke="rgba(148,163,184,0.05)" strokeWidth="1" />
            </pattern>
          </defs>
          <rect
            x={bbox.x - 2000}
            y={bbox.y - 2000}
            width={bbox.w + 4000}
            height={bbox.h + 4000}
            fill="url(#wire-grid)"
          />
          <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`}>
            {routed.map(({ edge, d }) => {
              const lit = litEdges.has(edge.id);
              const hov = hoverEdge === edge.id;
              const color = BUS_COLORS[edge.bus_type];
              const width = edge.bus_type === 'power_vbat' ? 3.2 : edge.bus_type.startsWith('power') ? 2.4 : 1.8;
              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeWidth={lit || hov ? width + 1.6 : width}
                    strokeOpacity={dimmed && !lit ? 0.16 : hov || lit ? 1 : 0.78}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={edge.bus_type.startsWith('video') ? '6 3' : undefined}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    style={{ cursor: 'pointer' }}
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelection({ kind: 'edge', id: edge.id });
                    }}
                    onMouseEnter={() => setHoverEdge(edge.id)}
                    onMouseLeave={() => setHoverEdge(null)}
                  />
                </g>
              );
            })}

            {nodes.map((n) => {
              const lit = litNodes.has(n.id);
              const sel = selection?.kind === 'node' && selection.id === n.id;
              const color = CATEGORY_COLORS[n.category];
              const fs = Math.min(15, Math.max(10, n.height * 0.2));
              return (
                <g
                  key={n.id}
                  opacity={dimmed && !lit ? 0.35 : 1}
                  style={{ cursor: 'pointer' }}
                  onPointerDown={(ev) => ev.stopPropagation()}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setSelection({ kind: 'node', id: n.id });
                  }}
                >
                  <clipPath id={`clip-${n.id}`}>
                    <rect x={n.x + 2} y={n.y} width={n.width - 4} height={n.height} />
                  </clipPath>
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.width}
                    height={n.height}
                    rx={10}
                    fill="#111a2b"
                    stroke={sel ? '#f1f5f9' : lit ? color : 'rgba(148,163,184,0.3)'}
                    strokeWidth={sel ? 2.4 : lit ? 2 : 1.2}
                  />
                  <rect x={n.x} y={n.y + 8} width={4} height={n.height - 16} rx={2} fill={color} />
                  <g clipPath={`url(#clip-${n.id})`}>
                    <text x={n.x + 14} y={n.y + n.height * 0.38} fontSize={fs} fontWeight={600} fill="#f1f5f9">
                      {n.label}
                    </text>
                    <text x={n.x + 14} y={n.y + n.height * 0.38 + fs + 2} fontSize={Math.max(9, fs - 3)} fill="#94a3b8">
                      {n.subtitle}
                    </text>
                    <text
                      x={n.x + 14}
                      y={n.y + n.height - 9}
                      fontSize={Math.max(9, fs - 3.5)}
                      fill={color}
                      className="mono"
                    >
                      {n.voltage}
                    </text>
                  </g>
                </g>
              );
            })}

            {showLabels &&
              routed.map(({ edge, lx, ly }) => {
                const lit = litEdges.has(edge.id) || hoverEdge === edge.id;
                if (dimmed && !lit) return null;
                const w = edge.label.length * 5.4 + 10;
                return (
                  <g key={`l-${edge.id}`} pointerEvents="none">
                    <rect
                      x={lx - w / 2}
                      y={ly - 8}
                      width={w}
                      height={15}
                      rx={4}
                      fill="#080b12"
                      fillOpacity={0.9}
                      stroke={BUS_COLORS[edge.bus_type]}
                      strokeOpacity={0.5}
                    />
                    <text x={lx} y={ly + 3} textAnchor="middle" fontSize={9.5} fill="#e2e8f0">
                      {edge.label}
                    </text>
                  </g>
                );
              })}
          </g>
        </svg>

        <div className="absolute left-3 top-3 flex items-center gap-1.5">
          <button type="button" className="btn btn-sm" onClick={() => zoomBy(1.2)} aria-label="Zoom in">
            <Plus size={13} />
          </button>
          <button type="button" className="btn btn-sm" onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out">
            <Minus size={13} />
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setView({ tx: 0, ty: 0, k: 1 })}>
            <Maximize2 size={12} />
            Fit
          </button>
          <label className="ml-2 inline-flex items-center gap-1.5 text-[12px] text-[#94a3b8]">
            <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
            Wire labels
          </label>
        </div>

        <div className="card-glass absolute bottom-3 left-3 max-w-[calc(100%-24px)] px-3 py-2">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {present.map((b) => (
              <span key={b} className="inline-flex items-center gap-1.5 text-[11px] text-[#cbd5e1]">
                <span className="h-[3px] w-4 rounded" style={{ background: BUS_COLORS[b] }} />
                {BUS_LABELS[b]}
              </span>
            ))}
          </div>
        </div>
      </div>

      <aside className="overflow-y-auto border-l" style={{ borderColor: COLORS.line, background: COLORS.card }}>
        <Inspector drone={drone} selection={selection} onSelect={setSelection} />
      </aside>
    </div>
  );
}
