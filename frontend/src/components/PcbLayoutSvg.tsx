import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { ExternalLink, Layers, Maximize2, Minus, Plus } from 'lucide-react';
import type { DroneSpec, PcbPad } from '../types/drone';
import { BUS_COLORS, COLORS, usd } from '../lib/ui';

const COPPER = { top: '#d9b24c', bottom: '#5ba4cf', through: '#ecd58f' } as const;

function PadShape({ p, dim, active }: { p: PcbPad; dim: boolean; active: boolean }) {
  const { x_mm: x, y_mm: y, w_mm: w, h_mm: h } = p;
  const cu = COPPER[p.layer];
  const stroke = active ? '#f1f5f9' : 'rgba(0,0,0,0.55)';
  const sw = active ? 0.22 : 0.08;
  const op = dim ? 0.3 : 1;
  switch (p.component_type) {
    case 'hole':
      return (
        <g opacity={op}>
          <circle cx={x} cy={y} r={Math.max(w, h) / 2 + 0.55} fill={cu} stroke={stroke} strokeWidth={sw} />
          <circle cx={x} cy={y} r={Math.max(w, h) / 2} fill="#05080d" />
        </g>
      );
    case 'ic':
      return (
        <g opacity={op}>
          <rect
            x={x - w / 2}
            y={y - h / 2}
            width={w}
            height={h}
            rx={0.35}
            fill="#151b27"
            stroke={active ? '#f1f5f9' : '#64748b'}
            strokeWidth={active ? 0.25 : 0.12}
          />
          <circle
            cx={x - w / 2 + Math.min(0.7, w * 0.15)}
            cy={y - h / 2 + Math.min(0.7, h * 0.15)}
            r={Math.min(0.28, w * 0.07)}
            fill="#94a3b8"
          />
          {/* gold pin stubs on the long edges */}
          {Array.from({ length: Math.max(2, Math.floor(w / 1.3)) }).map((_, i, arr) => {
            const px = x - w / 2 + ((i + 0.5) / arr.length) * w;
            return (
              <g key={i}>
                <rect x={px - 0.22} y={y - h / 2 - 0.45} width={0.44} height={0.5} fill={cu} />
                <rect x={px - 0.22} y={y + h / 2 - 0.05} width={0.44} height={0.5} fill={cu} />
              </g>
            );
          })}
        </g>
      );
    case 'mosfet':
      return (
        <g opacity={op}>
          <rect
            x={x - w / 2}
            y={y - h / 2}
            width={w}
            height={h}
            rx={0.2}
            fill="#1b2230"
            stroke={active ? '#f1f5f9' : '#7c8aa5'}
            strokeWidth={active ? 0.25 : 0.12}
          />
          <rect x={x - w / 2 - 0.35} y={y - h * 0.18} width={0.45} height={h * 0.36} fill={cu} />
          <rect x={x + w / 2 - 0.1} y={y - h * 0.38} width={0.45} height={h * 0.22} fill={cu} />
          <rect x={x + w / 2 - 0.1} y={y + h * 0.16} width={0.45} height={h * 0.22} fill={cu} />
        </g>
      );
    case 'diode':
      return (
        <g opacity={op}>
          <rect
            x={x - w / 2}
            y={y - h / 2}
            width={w}
            height={h}
            rx={0.15}
            fill="#2a2030"
            stroke={active ? '#f1f5f9' : '#a78bfa'}
            strokeWidth={active ? 0.25 : 0.1}
          />
          <rect
            x={x + w / 2 - Math.min(0.5, w * 0.25)}
            y={y - h / 2}
            width={Math.min(0.5, w * 0.25)}
            height={h}
            fill="#cbd5e1"
          />
        </g>
      );
    case 'resistor':
      return (
        <g opacity={op}>
          <rect
            x={x - w / 2}
            y={y - h / 2}
            width={w}
            height={h}
            rx={0.1}
            fill="#0f1218"
            stroke={active ? '#f1f5f9' : '#475569'}
            strokeWidth={active ? 0.22 : 0.08}
          />
          <rect x={x - w / 2} y={y - h / 2} width={w * 0.2} height={h} fill={cu} />
          <rect x={x + w / 2 - w * 0.2} y={y - h / 2} width={w * 0.2} height={h} fill={cu} />
        </g>
      );
    case 'cap':
      return (
        <g opacity={op}>
          <rect
            x={x - w / 2}
            y={y - h / 2}
            width={w}
            height={h}
            rx={Math.min(w, h) * 0.25}
            fill="#3a2a17"
            stroke={active ? '#f1f5f9' : '#b45309'}
            strokeWidth={active ? 0.22 : 0.1}
          />
          <line
            x1={x - w * 0.12}
            x2={x - w * 0.12}
            y1={y - h * 0.3}
            y2={y + h * 0.3}
            stroke="#fbbf24"
            strokeWidth={0.12}
          />
          <line
            x1={x + w * 0.12}
            x2={x + w * 0.12}
            y1={y - h * 0.3}
            y2={y + h * 0.3}
            stroke="#fbbf24"
            strokeWidth={0.12}
          />
        </g>
      );
    case 'header':
      return (
        <g opacity={op}>
          <rect
            x={x - w / 2}
            y={y - h / 2}
            width={w}
            height={h}
            rx={0.2}
            fill="#10151e"
            stroke={active ? '#f1f5f9' : '#64748b'}
            strokeWidth={active ? 0.22 : 0.1}
          />
          {Array.from({ length: Math.max(1, Math.round(Math.max(w, h) / 2.54)) }).map((_, i, arr) => {
            const horiz = w >= h;
            const t = (i + 0.5) / arr.length;
            return (
              <circle
                key={i}
                cx={horiz ? x - w / 2 + t * w : x}
                cy={horiz ? y : y - h / 2 + t * h}
                r={Math.min(0.55, Math.min(w, h) * 0.3)}
                fill={COPPER.through}
              />
            );
          })}
        </g>
      );
    default:
      return (
        <rect
          x={x - w / 2}
          y={y - h / 2}
          width={w}
          height={h}
          rx={Math.min(w, h) * 0.2}
          fill={cu}
          stroke={stroke}
          strokeWidth={sw}
          opacity={op}
        />
      );
  }
}

export default function PcbLayoutSvg({ drone }: { drone: DroneSpec }) {
  const pcb = drone.pcb;
  const [showTop, setShowTop] = useState(true);
  const [showBottom, setShowBottom] = useState(true);
  const [showSilk, setShowSilk] = useState(true);
  const [hover, setHover] = useState<PcbPad | null>(null);
  const [selected, setSelected] = useState<PcbPad | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [view, setView] = useState({ tx: 0, ty: 0, k: 1 });
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean } | null>(null);

  useEffect(() => {
    setSelected(null);
    setHover(null);
    setView({ tx: 0, ty: 0, k: 1 });
  }, [drone.id]);

  const bbox = useMemo(() => {
    const [bw, bh] = pcb.board_dims_mm;
    let minX = 0;
    let minY = 0;
    let maxX = bw;
    let maxY = bh;
    for (const p of pcb.pads) {
      minX = Math.min(minX, p.x_mm - p.w_mm / 2);
      minY = Math.min(minY, p.y_mm - p.h_mm / 2);
      maxX = Math.max(maxX, p.x_mm + p.w_mm / 2);
      maxY = Math.max(maxY, p.y_mm + p.h_mm / 2);
    }
    for (const t of pcb.traces)
      for (const [x, y] of t.points_mm) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    const pad = Math.max(bw, bh) * 0.06;
    return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
  }, [pcb]);

  const activeNet = (hover ?? selected)?.net ?? null;
  const bomById = useMemo(() => new Map(drone.bom.map((b) => [b.id, b])), [drone.bom]);
  const selectedBom = selected?.bom_ref ? bomById.get(selected.bom_ref) : undefined;

  const layerVisible = (layer: 'top' | 'bottom' | 'through') =>
    layer === 'through' ? showTop || showBottom : layer === 'top' ? showTop : showBottom;

  const fontSize = Math.max(bbox.w, bbox.h) / 55;

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      const ratio = Math.max(bbox.w / r.width, bbox.h / r.height);
      const offX = (r.width - bbox.w / ratio) / 2;
      const offY = (r.height - bbox.h / ratio) / 2;
      const ux = bbox.x + (ev.clientX - r.left - offX) * ratio;
      const uy = bbox.y + (ev.clientY - r.top - offY) * ratio;
      setView((v) => {
        const k = Math.min(8, Math.max(0.5, v.k * (ev.deltaY < 0 ? 1.15 : 1 / 1.15)));
        const f = k / v.k;
        return { k, tx: ux - (ux - v.tx) * f, ty: uy - (uy - v.ty) * f };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [bbox]);

  const ratio = () => {
    const r = svgRef.current?.getBoundingClientRect();
    return r ? Math.max(bbox.w / r.width, bbox.h / r.height) : 1;
  };
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    dragRef.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const wrap = wrapRef.current?.getBoundingClientRect();
    if (wrap) setCursor({ x: e.clientX - wrap.left, y: e.clientY - wrap.top });
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.moved) {
      const rr = ratio();
      setView((v) => ({ ...v, tx: d.tx + dx * rr, ty: d.ty + dy * rr }));
    }
  };
  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d && !d.moved) setSelected(null);
  };

  const [bw, bh] = pcb.board_dims_mm;
  const padsByRef = useMemo(
    () => [...pcb.pads].sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true })),
    [pcb.pads],
  );
  const bomRows = padsByRef.filter((p) => p.bom_ref);

  const traceOrder = (['bottom', 'top'] as const).filter((l) => (l === 'top' ? showTop : showBottom));

  return (
    <div className="grid min-h-[560px] grid-cols-1 lg:grid-cols-[1fr_360px]">
      <div ref={wrapRef} className="relative min-h-[460px] overflow-hidden" style={{ background: '#0a0f1a' }}>
        <svg
          ref={svgRef}
          viewBox={`${bbox.x} ${bbox.y} ${bbox.w} ${bbox.h}`}
          className="block h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={() => setCursor(null)}
          role="img"
          aria-label={`${pcb.board_name} PCB layout`}
        >
          <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`}>
            <rect
              x={0}
              y={0}
              width={bw}
              height={bh}
              rx={Math.min(bw, bh) * 0.04}
              fill="#0b2b25"
              stroke="#1f6f5c"
              strokeWidth={0.35}
            />
            <rect
              x={0.8}
              y={0.8}
              width={bw - 1.6}
              height={bh - 1.6}
              rx={Math.min(bw, bh) * 0.03}
              fill="none"
              stroke="rgba(110,231,183,0.12)"
              strokeWidth={0.12}
              strokeDasharray="1 1"
            />

            {traceOrder.map((layer) => (
              <g key={layer} opacity={layer === 'bottom' && showTop ? 0.55 : 1}>
                {pcb.traces
                  .filter((t) => t.layer === layer)
                  .map((t) => {
                    const lit = activeNet != null && t.net === activeNet;
                    const base = layer === 'top' ? BUS_COLORS[t.bus_type] : '#5ba4cf';
                    return (
                      <polyline
                        key={t.id}
                        points={t.points_mm.map((p) => p.join(',')).join(' ')}
                        fill="none"
                        stroke={lit ? '#ffffff' : base}
                        strokeOpacity={activeNet != null && !lit ? 0.25 : 0.92}
                        strokeWidth={lit ? t.width_mm + 0.25 : t.width_mm}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    );
                  })}
              </g>
            ))}

            {(['bottom', 'through', 'top'] as const).map((layer) => (
              <g key={layer}>
                {pcb.pads
                  .filter((p) => p.layer === layer && layerVisible(layer))
                  .map((p) => {
                    const active = selected?.id === p.id || hover?.id === p.id;
                    const dim = activeNet != null && p.net !== activeNet && !active;
                    return (
                      <g
                        key={p.id}
                        style={{ cursor: 'pointer' }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseEnter={() => setHover(p)}
                        onMouseLeave={() => setHover((h) => (h?.id === p.id ? null : h))}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelected(p);
                        }}
                      >
                        <PadShape p={p} dim={dim} active={active} />
                        {/* generous invisible hit-area for tiny passives */}
                        <rect
                          x={p.x_mm - Math.max(p.w_mm, 1.4) / 2}
                          y={p.y_mm - Math.max(p.h_mm, 1.4) / 2}
                          width={Math.max(p.w_mm, 1.4)}
                          height={Math.max(p.h_mm, 1.4)}
                          fill="transparent"
                        />
                      </g>
                    );
                  })}
              </g>
            ))}

            {showSilk && (
              <g pointerEvents="none" fontFamily="JetBrains Mono, monospace" fill="#e2e8f0" opacity={0.9}>
                <text x={bw / 2} y={bh - 0.9} textAnchor="middle" fontSize={fontSize * 0.9} fill="#a7f3d0">
                  {pcb.board_name} · {bw}×{bh} mm
                </text>
                {pcb.pads
                  .filter((p) => layerVisible(p.layer))
                  .map((p) => (
                    <text
                      key={p.id}
                      x={p.x_mm}
                      y={p.y_mm - Math.max(p.h_mm, 0.8) / 2 - fontSize * 0.25}
                      textAnchor="middle"
                      fontSize={fontSize * 0.75}
                      style={{ paintOrder: 'stroke' }}
                      stroke="#0b2b25"
                      strokeWidth={fontSize * 0.2}
                    >
                      {p.ref}
                    </text>
                  ))}
              </g>
            )}
          </g>
        </svg>

        <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
          <div className="card-glass flex items-center gap-1 p-1">
            <Layers size={13} className="ml-1.5 text-[#94a3b8]" />
            {[
              { label: 'Top Copper', on: showTop, set: setShowTop, c: COPPER.top },
              { label: 'Bottom Copper', on: showBottom, set: setShowBottom, c: COPPER.bottom },
              { label: 'Silkscreen', on: showSilk, set: setShowSilk, c: '#e2e8f0' },
            ].map((l) => (
              <button
                key={l.label}
                type="button"
                className="chip"
                data-active={l.on}
                onClick={() => l.set(!l.on)}
                style={l.on ? { borderColor: l.c, color: l.c } : undefined}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: l.on ? l.c : 'transparent', border: `1px solid ${l.c}` }}
                />
                {l.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setView((v) => ({ ...v, k: Math.min(8, v.k * 1.25) }))}
            aria-label="Zoom in"
          >
            <Plus size={13} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setView((v) => ({ ...v, k: Math.max(0.5, v.k / 1.25) }))}
            aria-label="Zoom out"
          >
            <Minus size={13} />
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setView({ tx: 0, ty: 0, k: 1 })}>
            <Maximize2 size={12} />
            Fit
          </button>
        </div>

        {hover && cursor && (
          <div
            className="pointer-events-none absolute z-10 max-w-[260px] rounded-lg border px-2.5 py-2 text-[12px]"
            style={{
              left: Math.min(cursor.x + 14, (wrapRef.current?.clientWidth ?? 600) - 270),
              top: cursor.y + 14,
              background: 'rgba(8,11,18,0.95)',
              borderColor: 'rgba(148,163,184,0.3)',
            }}
          >
            <div className="flex items-center gap-2">
              <span className="mono font-semibold text-[#22d3ee]">{hover.ref}</span>
              <span className="text-[#f1f5f9]">{hover.label}</span>
            </div>
            <div className="mt-0.5 text-[11px] text-[#94a3b8]">
              net <span className="mono text-[#f59e0b]">{hover.net}</span> · {hover.component_type} · {hover.layer}
            </div>
            <div className="mt-1 text-[11.5px] text-[#cbd5e1]">{hover.tooltip}</div>
          </div>
        )}
      </div>

      <aside
        className="max-h-[calc(100vh-190px)] overflow-y-auto border-l"
        style={{ borderColor: COLORS.line, background: COLORS.card }}
      >
        <div className="space-y-4 p-4">
          <div>
            <h4 className="text-[14px] font-semibold text-[#f1f5f9]">{pcb.board_name}</h4>
            <p className="mt-1 rounded-md border border-[rgba(245,158,11,0.35)] bg-[rgba(245,158,11,0.06)] px-2 py-1 text-[11.5px] text-[#fbbf24]">
              Generated teaching diagram: part placement and nets are illustrative, not a real or fabricated board.
            </p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[#94a3b8]">{pcb.summary}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="badge num">
                {bw} × {bh} mm
              </span>
              <span className="badge num">{pcb.layers} layer</span>
              <span className="badge num">{pcb.copper_oz} oz Cu</span>
              <span className="badge">{pcb.mounting_pattern_mm}</span>
            </div>
            <a className="btn btn-sm mt-3" href={pcb.open_source_url} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={12} />
              Related reference
            </a>
          </div>

          {selected && (
            <div
              className="slide-in rounded-lg border p-3"
              style={{ borderColor: 'rgba(34,211,238,0.35)', background: 'rgba(34,211,238,0.04)' }}
            >
              <div className="flex items-center gap-2">
                <span className="mono font-semibold text-[#22d3ee]">{selected.ref}</span>
                <span className="text-[13px] font-semibold text-[#f1f5f9]">{selected.label}</span>
              </div>
              <div className="mt-0.5 text-[11.5px] text-[#94a3b8]">
                net <span className="mono text-[#f59e0b]">{selected.net}</span> · {selected.component_type} ·{' '}
                {selected.layer} · {selected.w_mm}×{selected.h_mm} mm
              </div>
              <p className="mt-1.5 text-[12.5px] text-[#e2e8f0]">{selected.tooltip}</p>
              {selectedBom && (
                <div className="mt-2 rounded-md border p-2 text-[12px]" style={{ borderColor: COLORS.line }}>
                  <div className="panel-title mb-0.5">BOM cross-reference</div>
                  <div className="font-medium text-[#f1f5f9]">{selectedBom.name}</div>
                  <div className="text-[#94a3b8]">{selectedBom.spec}</div>
                  <div className="num mono mt-0.5 text-[#cbd5e1]">
                    ×{selectedBom.qty} · {usd(selectedBom.unit_price_usd)} · {selectedBom.unit_weight_g} g
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <div className="panel-title mb-1.5">Schematic design notes</div>
            <ol className="space-y-1.5">
              {pcb.schematic_notes.map((n, i) => (
                <li key={i} className="flex gap-2 text-[12.5px] leading-relaxed text-[#cbd5e1]">
                  <span className="num mono mt-0.5 shrink-0 text-[11px] text-[#22d3ee]">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  {n}
                </li>
              ))}
            </ol>
          </div>

          <div>
            <div className="panel-title mb-1.5">Components ↔ BOM</div>
            <div className="overflow-hidden rounded-lg border" style={{ borderColor: COLORS.line }}>
              <table className="tbl">
                <tbody>
                  {bomRows.length === 0 && (
                    <tr>
                      <td className="text-[#64748b]">No BOM-linked components on this board.</td>
                    </tr>
                  )}
                  {bomRows.map((p) => {
                    const b = p.bom_ref ? bomById.get(p.bom_ref) : undefined;
                    return (
                      <tr
                        key={p.id}
                        className="cursor-pointer"
                        onClick={() => setSelected(p)}
                        style={{ background: selected?.id === p.id ? 'rgba(34,211,238,0.07)' : undefined }}
                      >
                        <td className="mono w-14 text-[#22d3ee]">{p.ref}</td>
                        <td className="text-[12px] text-[#e2e8f0]">{b?.name ?? p.label}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
