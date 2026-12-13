import type { RatesConfig, ThrottleMode } from '../../types/drone';
import { ControllerEngine } from '../../input/controllerEngine';

/* ───────────────────────── Mapping curves ───────────────────────── */

export function ThrottleCurve({ mode, hover, live }: { mode: ThrottleMode; hover: number; live: number | null }) {
  const W = 260;
  const H = 150;
  const pad = 22;
  const iw = W - pad * 2;
  const ih = H - pad * 1.6;
  const pts: [number, number][] = [];
  for (let i = 0; i <= 80; i++) {
    const x = mode === 'trigger_assist' ? i / 80 : -1 + (2 * i) / 80;
    let y: number;
    if (mode === 'smart_hover') y = ControllerEngine.mapSmartHoverThrottle(x, hover);
    else if (mode === 'raw_mode2') y = (x + 1) / 2;
    else y = x;
    pts.push([x, y]);
  }
  const sx = (x: number) => pad + (mode === 'trigger_assist' ? x : (x + 1) / 2) * iw;
  const sy = (y: number) => 8 + (1 - y) * ih;
  const path = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join('');
  const liveY =
    live == null
      ? null
      : mode === 'smart_hover'
        ? ControllerEngine.mapSmartHoverThrottle(live, hover)
        : mode === 'raw_mode2'
          ? (live + 1) / 2
          : live;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Throttle mapping curve">
      <rect x={pad} y={8} width={iw} height={ih} fill="rgba(8,11,18,0.5)" stroke="rgba(148,163,184,0.25)" />
      <line
        x1={pad}
        x2={pad + iw}
        y1={sy(hover)}
        y2={sy(hover)}
        stroke="#f59e0b"
        strokeDasharray="4 3"
        strokeOpacity="0.8"
      />
      <text x={pad + iw - 3} y={sy(hover) - 3} textAnchor="end" fontSize="9" fill="#f59e0b">
        hover {(hover * 100).toFixed(0)}%
      </text>
      {mode !== 'trigger_assist' && (
        <line x1={sx(0)} x2={sx(0)} y1={8} y2={8 + ih} stroke="rgba(34,211,238,0.35)" strokeDasharray="3 3" />
      )}
      <path d={path} fill="none" stroke="#22d3ee" strokeWidth="2.4" />
      {live != null && liveY != null && (
        <circle cx={sx(live)} cy={sy(liveY)} r="5" fill="#f1f5f9" stroke="#22d3ee" strokeWidth="2" />
      )}
      <text x={pad} y={H - 4} fontSize="9" fill="#94a3b8">
        {mode === 'trigger_assist' ? 'R2 released' : 'stick down'}
      </text>
      <text x={pad + iw / 2} y={H - 4} textAnchor="middle" fontSize="9" fill="#94a3b8">
        {mode === 'trigger_assist' ? '' : 'centre'}
      </text>
      <text x={pad + iw} y={H - 4} textAnchor="end" fontSize="9" fill="#94a3b8">
        {mode === 'trigger_assist' ? 'R2 full' : 'stick up'}
      </text>
      <text x={4} y={14} fontSize="9" fill="#94a3b8">
        100%
      </text>
      <text x={4} y={8 + ih} fontSize="9" fill="#94a3b8">
        0%
      </text>
    </svg>
  );
}

export function RateCurve({ rates, live }: { rates: RatesConfig; live: [number, number, number] }) {
  const W = 360;
  const H = 220;
  const P = { l: 40, r: 10, t: 10, b: 24 };
  const iw = W - P.l - P.r;
  const ih = H - P.t - P.b;
  const maxRate = Math.max(...rates.max_dps, 100) * 1.05;
  const sx = (s: number) => P.l + ((s + 1) / 2) * iw;
  const sy = (v: number) => P.t + ih / 2 - (v / maxRate) * (ih / 2);
  const colors = ['#22d3ee', '#a78bfa', '#10b981'];
  const names = ['Roll', 'Pitch', 'Yaw'];
  const ticks = [-1, -0.5, 0, 0.5, 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Rate curves">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={sx(t)} x2={sx(t)} y1={P.t} y2={P.t + ih} stroke="rgba(148,163,184,0.1)" />
          <text x={sx(t)} y={H - 8} textAnchor="middle" fontSize="9" fill="#94a3b8">
            {t}
          </text>
        </g>
      ))}
      {[-1, -0.5, 0, 0.5, 1].map((t) => (
        <g key={`y${t}`}>
          <line x1={P.l} x2={P.l + iw} y1={sy(t * maxRate)} y2={sy(t * maxRate)} stroke="rgba(148,163,184,0.1)" />
          <text x={P.l - 4} y={sy(t * maxRate) + 3} textAnchor="end" fontSize="9" fill="#94a3b8" className="num">
            {(t * maxRate).toFixed(0)}
          </text>
        </g>
      ))}
      <rect x={P.l} y={P.t} width={iw} height={ih} fill="none" stroke="rgba(148,163,184,0.25)" />
      {[0, 1, 2].map((k) => {
        let d = '';
        for (let i = 0; i <= 60; i++) {
          const s = -1 + (2 * i) / 60;
          const v = ControllerEngine.applyActualRates(s, rates.center_dps[k], rates.max_dps[k], rates.expo[k]);
          d += `${i ? 'L' : 'M'}${sx(s).toFixed(1)},${sy(v).toFixed(1)}`;
        }
        const ls = live[k];
        const lv = ControllerEngine.applyActualRates(ls, rates.center_dps[k], rates.max_dps[k], rates.expo[k]);
        return (
          <g key={k}>
            <path d={d} fill="none" stroke={colors[k]} strokeWidth="2" />
            <circle cx={sx(ls)} cy={sy(lv)} r="4.5" fill={colors[k]} stroke="#080b12" strokeWidth="1.5" />
          </g>
        );
      })}
      {names.map((n, i) => (
        <g key={n} transform={`translate(${P.l + 8 + i * 58} ${P.t + 12})`}>
          <rect width="10" height="3" y="-3" fill={colors[i]} />
          <text x="14" fontSize="10" fill="#cbd5e1">
            {n}
          </text>
        </g>
      ))}
    </svg>
  );
}
