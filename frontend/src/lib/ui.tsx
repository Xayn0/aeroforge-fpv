import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { BusType, DifficultyTier, DroneSpec } from '../types/drone';

export const COLORS = {
  canvas: '#080b12',
  card: '#0f1522',
  surface: '#161e2e',
  line: 'rgba(148,163,184,0.14)',
  ink: '#f1f5f9',
  muted: '#94a3b8',
  cyan: '#22d3ee',
  amber: '#f59e0b',
  emerald: '#10b981',
  rose: '#f43f5e',
  violet: '#a78bfa',
} as const;

export const BUS_COLORS: Record<BusType, string> = {
  power_vbat: '#f43f5e',
  power_5v: '#f59e0b',
  power_3v3: '#fb923c',
  signal_dshot: '#22d3ee',
  signal_pwm: '#38bdf8',
  bus_i2c: '#a78bfa',
  bus_uart: '#10b981',
  video_analog: '#f472b6',
  video_digital: '#e879f9',
};

export const BUS_LABELS: Record<BusType, string> = {
  power_vbat: 'Battery power (VBAT)',
  power_5v: '5 V rail',
  power_3v3: '3.3 V rail',
  signal_dshot: 'DShot digital motor signal',
  signal_pwm: 'PWM motor signal',
  bus_i2c: 'I²C bus',
  bus_uart: 'UART serial',
  video_analog: 'Analog video',
  video_digital: 'Digital video',
};

export const DIFFICULTY_BADGE: Record<DifficultyTier, string> = {
  beginner: 'badge-emerald',
  intermediate: 'badge-amber',
  advanced: 'badge-rose',
};

export function usd(v: number): string {
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: v % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function fmt(v: number | null | undefined, digits = 1, unit = ''): string {
  if (v == null || !isFinite(v)) return '—';
  return `${v.toFixed(digits)}${unit}`;
}

export function archLabel(d: DroneSpec): string {
  return d.physics.controller_arch === 'arduino_ymfc' ? 'Arduino' : 'Betaflight';
}

export function useLocalStorage<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw != null) return JSON.parse(raw) as T;
    } catch {
      /* storage unavailable */
    }
    return initial;
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore quota / private mode */
    }
  }, [key, value]);
  const set = useCallback((v: T | ((prev: T) => T)) => setValue(v), []);
  return [value, set];
}

/** True while the media query matches (e.g. a phone-width viewport). */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return Boolean(matches);
}

export function Panel({
  title,
  right,
  children,
  className = '',
  bodyClassName = 'p-4',
}: {
  title?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <header
          className="flex items-center justify-between gap-3 border-b px-4 py-2.5"
          style={{ borderColor: COLORS.line }}
        >
          <h3 className="panel-title">{title}</h3>
          <div className="flex items-center gap-2">{right}</div>
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  unit,
  tone = 'ink',
  sub,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  tone?: 'ink' | 'cyan' | 'amber' | 'emerald' | 'rose';
  sub?: ReactNode;
}) {
  const color = tone === 'ink' ? COLORS.ink : COLORS[tone];
  return (
    <div className="min-w-0">
      <div className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#94a3b8]">{label}</div>
      <div className="num mono text-[18px] font-semibold leading-tight" style={{ color }}>
        {value}
        {unit && <span className="ml-1 text-[11px] font-normal text-[#94a3b8]">{unit}</span>}
      </div>
      {sub && <div className="text-[11px] text-[#64748b]">{sub}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-[12px] text-[#94a3b8]">
      <span
        className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-t-transparent"
        style={{ borderColor: COLORS.cyan, borderTopColor: 'transparent' }}
      />
      {label}
    </span>
  );
}

export function SliderRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
  unit,
  digits = 0,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  unit?: string;
  digits?: number;
  hint?: string;
}) {
  return (
    <label className="block" title={hint}>
      <div className="mb-0.5 flex items-center justify-between text-[12px]">
        <span className="text-[#94a3b8]">{label}</span>
        <span className="num mono text-[#f1f5f9]">
          {value.toFixed(digits)}
          {unit && <span className="ml-0.5 text-[10.5px] text-[#94a3b8]">{unit}</span>}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  size = 'md',
}: {
  options: { value: T; label: ReactNode; title?: string }[];
  value: T;
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      className="inline-flex rounded-lg border p-0.5"
      style={{ borderColor: 'rgba(148,163,184,0.2)', background: '#0b111c' }}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            title={o.title}
            onClick={() => onChange(o.value)}
            className={`rounded-md font-medium transition-colors ${size === 'sm' ? 'h-6 px-2 text-[11.5px]' : 'h-7 px-3 text-[12.5px]'}`}
            style={{
              background: active ? 'rgba(34,211,238,0.14)' : 'transparent',
              color: active ? COLORS.cyan : COLORS.muted,
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ icon, title, body }: { icon?: ReactNode; title: string; body?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="text-[#64748b]">{icon}</div>}
      <div className="text-[14px] font-semibold text-[#f1f5f9]">{title}</div>
      {body && <div className="max-w-md text-[12.5px] text-[#94a3b8]">{body}</div>}
    </div>
  );
}

export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
