import type { OsdStyle } from '../../types/drone';

/* ───────────── Artificial horizon ───────────── */

const PX_PER_DEG = 3.4;

export function Horizon({ roll, pitch, style }: { roll: number; pitch: number; style: OsdStyle }) {
  const analog = style === 'analog';
  const minimal = style === 'minimal';
  const col = analog ? '#d9ffe0' : '#e2f8ff';
  const rungs: number[] = [];
  for (let p = -60; p <= 60; p += 10) rungs.push(p);
  const ticks = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60];
  return (
    <svg
      viewBox="0 0 400 300"
      className="absolute left-1/2 top-1/2 h-[min(46vh,360px)] -translate-x-1/2 -translate-y-1/2"
      aria-hidden
    >
      <defs>
        <clipPath id="hz-clip">
          <circle cx="200" cy="150" r="118" />
        </clipPath>
      </defs>
      {!minimal && (
        <g transform={`rotate(${-roll} 200 150)`} stroke={col} strokeOpacity="0.85" fill="none" strokeWidth="1.5">
          {ticks.map((t) => {
            const a = (t * Math.PI) / 180;
            const r1 = 128;
            const r2 = t % 30 === 0 ? 142 : 136;
            return (
              <line
                key={t}
                x1={200 + Math.sin(a) * r1}
                y1={150 - Math.cos(a) * r1}
                x2={200 + Math.sin(a) * r2}
                y2={150 - Math.cos(a) * r2}
              />
            );
          })}
        </g>
      )}
      {!minimal && <path d="M200 20 l-6 -10 h12 z" fill={col} fillOpacity="0.9" transform="translate(0 4)" />}
      <g clipPath="url(#hz-clip)">
        <g transform={`rotate(${-roll} 200 150)`}>
          <g transform={`translate(0 ${pitch * PX_PER_DEG})`} stroke={col} strokeWidth={analog ? 1.6 : 1.4} fill={col}>
            <line x1="40" x2="360" y1="150" y2="150" strokeOpacity="0.9" />
            {!minimal &&
              rungs
                .filter((p) => p !== 0)
                .map((p) => {
                  const y = 150 - p * PX_PER_DEG;
                  const half = p % 20 === 0 ? 46 : 28;
                  return (
                    <g key={p}>
                      <line
                        x1={200 - half}
                        x2={200 - 12}
                        y1={y}
                        y2={y}
                        strokeOpacity="0.85"
                        strokeDasharray={p < 0 ? '6 4' : undefined}
                      />
                      <line
                        x1={200 + 12}
                        x2={200 + half}
                        y1={y}
                        y2={y}
                        strokeOpacity="0.85"
                        strokeDasharray={p < 0 ? '6 4' : undefined}
                      />
                      <text
                        x={200 - half - 6}
                        y={y + 3.5}
                        textAnchor="end"
                        fontSize="10"
                        stroke="none"
                        className="mono"
                      >
                        {Math.abs(p)}
                      </text>
                      <text x={200 + half + 6} y={y + 3.5} fontSize="10" stroke="none" className="mono">
                        {Math.abs(p)}
                      </text>
                    </g>
                  );
                })}
          </g>
        </g>
      </g>
      {/* Fixed aircraft reference */}
      <g stroke={analog ? '#f2fff4' : '#22d3ee'} strokeWidth="2.4" fill="none" strokeLinecap="round">
        <path d="M172 150 h18 l10 8 l10 -8 h18" />
        <circle cx="200" cy="150" r="1.6" fill={analog ? '#f2fff4' : '#22d3ee'} />
      </g>
    </svg>
  );
}
