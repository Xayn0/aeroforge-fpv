/* ───────────── Sticks ───────────── */

export function StickBox({ x, y, label }: { x: number; y: number; label: string }) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <svg
        viewBox="-1.2 -1.2 2.4 2.4"
        className="h-[58px] w-[58px] rounded-md"
        style={{ background: 'rgba(8,11,18,0.55)', border: '1px solid rgba(148,163,184,0.3)' }}
      >
        <line x1="-1" x2="1" y1="0" y2="0" stroke="rgba(148,163,184,0.3)" strokeWidth="0.03" />
        <line x1="0" x2="0" y1="-1" y2="1" stroke="rgba(148,163,184,0.3)" strokeWidth="0.03" />
        <circle cx={Math.max(-1, Math.min(1, x))} cy={-Math.max(-1, Math.min(1, y))} r="0.17" fill="#22d3ee" />
      </svg>
      <span className="text-[9px] uppercase tracking-wider text-[#94a3b8]">{label}</span>
    </div>
  );
}
