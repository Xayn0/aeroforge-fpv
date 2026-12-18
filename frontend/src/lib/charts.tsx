import { useMemo, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  x: number[];
  y: number[];
  dashed?: boolean;
  width?: number;
  fill?: boolean;
}

export interface ChartMarker {
  value: number;
  label?: string;
  color?: string;
}

interface LineChartProps {
  series: ChartSeries[];
  height?: number;
  xLabel?: string;
  yLabel?: string;
  xLog?: boolean;
  xDomain?: [number, number];
  yDomain?: [number, number];
  hMarkers?: ChartMarker[];
  vMarkers?: ChartMarker[];
  xFormat?: (v: number) => string;
  yFormat?: (v: number) => string;
  empty?: ReactNode;
}

const VB_W = 640;
const PAD = { l: 52, r: 14, t: 12, b: 34 };

function niceTicks(lo: number, hi: number, target = 5): number[] {
  if (!isFinite(lo) || !isFinite(hi) || lo === hi) return [lo];
  const span = hi - lo;
  const raw = span / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const start = Math.ceil(lo / step) * step;
  const out: number[] = [];
  for (let v = start; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

function logTicks(lo: number, hi: number): number[] {
  const out: number[] = [];
  const a = Math.floor(Math.log10(lo));
  const b = Math.ceil(Math.log10(hi));
  for (let e = a; e <= b; e++) {
    const v = Math.pow(10, e);
    if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v);
  }
  return out;
}

function defaultFmt(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  if (a === 0) return '0';
  return v.toFixed(3);
}

/** Crisp responsive SVG line chart with crosshair readout. */
export function LineChart({
  series,
  height = 220,
  xLabel,
  yLabel,
  xLog = false,
  xDomain,
  yDomain,
  hMarkers,
  vMarkers,
  xFormat = defaultFmt,
  yFormat = defaultFmt,
  empty,
}: LineChartProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const W = VB_W;
  const H = height;
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;

  const geom = useMemo(() => {
    let xmin = Infinity;
    let xmax = -Infinity;
    let ymin = Infinity;
    let ymax = -Infinity;
    for (const s of series) {
      const n = Math.min(s.x.length, s.y.length);
      for (let i = 0; i < n; i++) {
        const xv = s.x[i];
        const yv = s.y[i];
        if (!isFinite(xv) || !isFinite(yv)) continue;
        if (xLog && xv <= 0) continue;
        if (xv < xmin) xmin = xv;
        if (xv > xmax) xmax = xv;
        if (yv < ymin) ymin = yv;
        if (yv > ymax) ymax = yv;
      }
    }
    if (!isFinite(xmin)) return null;
    if (xDomain) [xmin, xmax] = xDomain;
    if (yDomain) [ymin, ymax] = yDomain;
    else {
      const pad = (ymax - ymin) * 0.08 || 1;
      ymin -= pad;
      ymax += pad;
    }
    if (xmin === xmax) xmax = xmin + 1;
    const sx = (v: number) =>
      xLog
        ? PAD.l + ((Math.log10(Math.max(v, 1e-9)) - Math.log10(xmin)) / (Math.log10(xmax) - Math.log10(xmin))) * iw
        : PAD.l + ((v - xmin) / (xmax - xmin)) * iw;
    const sy = (v: number) => PAD.t + ih - ((v - ymin) / (ymax - ymin)) * ih;
    const xt = xLog ? logTicks(xmin, xmax) : niceTicks(xmin, xmax, 6);
    const yt = niceTicks(ymin, ymax, 5);
    return { xmin, xmax, ymin, ymax, sx, sy, xt, yt };
  }, [series, xLog, xDomain, yDomain, iw, ih]);

  if (!geom) {
    return (
      <div className="flex items-center justify-center text-[12px] text-[#64748b]" style={{ height }}>
        {empty ?? 'No data'}
      </div>
    );
  }
  const { sx, sy, xt, yt, xmin, xmax, ymin, ymax } = geom;

  const paths = series.map((s) => {
    const n = Math.min(s.x.length, s.y.length);
    const stride = Math.max(1, Math.ceil(n / 700));
    let d = '';
    let first = true;
    for (let i = 0; i < n; i += stride) {
      const xv = s.x[i];
      const yv = s.y[i];
      if (!isFinite(xv) || !isFinite(yv) || (xLog && xv <= 0)) continue;
      d += `${first ? 'M' : 'L'}${sx(xv).toFixed(1)},${sy(Math.min(ymax, Math.max(ymin, yv))).toFixed(1)}`;
      first = false;
    }
    return d;
  });

  const handleMove = (e: MouseEvent<SVGSVGElement>) => {
    const el = svgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    if (px < PAD.l || px > W - PAD.r) {
      setHoverX(null);
      return;
    }
    const f = (px - PAD.l) / iw;
    const xv = xLog
      ? Math.pow(10, Math.log10(xmin) + f * (Math.log10(xmax) - Math.log10(xmin)))
      : xmin + f * (xmax - xmin);
    setHoverX(xv);
  };

  const hoverRows =
    hoverX == null
      ? []
      : series.map((s) => {
          let best = 0;
          let bd = Infinity;
          const n = Math.min(s.x.length, s.y.length);
          for (let i = 0; i < n; i++) {
            const dd = Math.abs(xLog ? Math.log10(Math.max(s.x[i], 1e-9)) - Math.log10(hoverX) : s.x[i] - hoverX);
            if (dd < bd) {
              bd = dd;
              best = i;
            }
          }
          return { s, xv: s.x[best], yv: s.y[best] };
        });
  const hx = hoverRows.length ? sx(hoverRows[0].xv) : 0;

  return (
    <div className="relative">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="block w-full select-none"
        style={{ height: 'auto', aspectRatio: `${W} / ${H}` }}
        onMouseMove={handleMove}
        onMouseLeave={() => setHoverX(null)}
        role="img"
      >
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} stroke="rgba(148,163,184,0.10)" />
            <text x={PAD.l - 6} y={sy(v) + 3.5} textAnchor="end" fontSize="10" fill="#94a3b8" className="num">
              {yFormat(v)}
            </text>
          </g>
        ))}
        {xt.map((v) => (
          <g key={`x${v}`}>
            <line x1={sx(v)} x2={sx(v)} y1={PAD.t} y2={H - PAD.b} stroke="rgba(148,163,184,0.07)" />
            <text x={sx(v)} y={H - PAD.b + 14} textAnchor="middle" fontSize="10" fill="#94a3b8" className="num">
              {xFormat(v)}
            </text>
          </g>
        ))}
        <rect x={PAD.l} y={PAD.t} width={iw} height={ih} fill="none" stroke="rgba(148,163,184,0.22)" />
        {hMarkers?.map((m, i) =>
          m.value >= ymin && m.value <= ymax ? (
            <g key={`hm${i}`}>
              <line
                x1={PAD.l}
                x2={W - PAD.r}
                y1={sy(m.value)}
                y2={sy(m.value)}
                stroke={m.color ?? '#f59e0b'}
                strokeDasharray="4 3"
                strokeOpacity="0.7"
              />
              {m.label && (
                <text x={W - PAD.r - 4} y={sy(m.value) - 4} textAnchor="end" fontSize="9.5" fill={m.color ?? '#f59e0b'}>
                  {m.label}
                </text>
              )}
            </g>
          ) : null,
        )}
        {vMarkers?.map((m, i) =>
          m.value >= xmin && m.value <= xmax ? (
            <g key={`vm${i}`}>
              <line
                x1={sx(m.value)}
                x2={sx(m.value)}
                y1={PAD.t}
                y2={H - PAD.b}
                stroke={m.color ?? '#f43f5e'}
                strokeDasharray="4 3"
                strokeOpacity="0.75"
              />
              {m.label && (
                <text x={sx(m.value) + 4} y={PAD.t + 10} fontSize="9.5" fill={m.color ?? '#f43f5e'}>
                  {m.label}
                </text>
              )}
            </g>
          ) : null,
        )}
        {series.map((s, i) => (
          <g key={s.id}>
            {s.fill && paths[i] && (
              <path
                d={`${paths[i]}L${sx(xmax).toFixed(1)},${(PAD.t + ih).toFixed(1)}L${sx(xmin).toFixed(1)},${(PAD.t + ih).toFixed(1)}Z`}
                fill={s.color}
                opacity="0.09"
              />
            )}
            <path
              d={paths[i]}
              fill="none"
              stroke={s.color}
              strokeWidth={s.width ?? 1.7}
              strokeDasharray={s.dashed ? '5 4' : undefined}
              strokeLinejoin="round"
            />
          </g>
        ))}
        {hoverX != null && hoverRows.length > 0 && (
          <g pointerEvents="none">
            <line x1={hx} x2={hx} y1={PAD.t} y2={H - PAD.b} stroke="rgba(241,245,249,0.35)" />
            {hoverRows.map((r) => (
              <circle
                key={r.s.id}
                cx={sx(r.xv)}
                cy={sy(Math.min(ymax, Math.max(ymin, r.yv)))}
                r="3.2"
                fill={r.s.color}
              />
            ))}
          </g>
        )}
        {xLabel && (
          <text x={PAD.l + iw / 2} y={H - 4} textAnchor="middle" fontSize="10.5" fill="#94a3b8">
            {xLabel}
          </text>
        )}
        {yLabel && (
          <text
            transform={`translate(11 ${PAD.t + ih / 2}) rotate(-90)`}
            textAnchor="middle"
            fontSize="10.5"
            fill="#94a3b8"
          >
            {yLabel}
          </text>
        )}
      </svg>
      {hoverX != null && hoverRows.length > 0 && (
        <div
          className="pointer-events-none absolute top-1 rounded-md border px-2 py-1 text-[11px] num"
          style={{
            left: hx / W > 0.62 ? undefined : `${(hx / W) * 100 + 2}%`,
            right: hx / W > 0.62 ? `${100 - (hx / W) * 100 + 2}%` : undefined,
            background: 'rgba(8,11,18,0.92)',
            borderColor: 'rgba(148,163,184,0.25)',
          }}
        >
          <div className="text-[#94a3b8]">
            {xLabel ?? 'x'} = {xFormat(hoverRows[0].xv)}
          </div>
          {hoverRows.map((r) => (
            <div key={r.s.id} style={{ color: r.s.color }}>
              {r.s.label}: {yFormat(r.yv)}
            </div>
          ))}
        </div>
      )}
      {series.length > 1 && (
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 px-2 text-[11px] text-[#94a3b8]">
          {series.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-[2px] w-3.5"
                style={{
                  background: s.dashed
                    ? `repeating-linear-gradient(90deg, ${s.color} 0 4px, transparent 4px 7px)`
                    : s.color,
                }}
              />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
