import { COLORS } from '../../lib/ui';

export function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'cyan' | 'amber' | 'emerald' | 'rose';
}) {
  const color = tone ? COLORS[tone] : COLORS.ink;
  return (
    <div
      className="rounded-lg border px-2.5 py-1.5"
      style={{ borderColor: COLORS.line, background: 'rgba(148,163,184,0.05)' }}
    >
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">{label}</div>
      <div className="num mono text-[15px] font-semibold" style={{ color }}>
        {value}
      </div>
    </div>
  );
}
