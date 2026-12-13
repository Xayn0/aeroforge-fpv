import { Gamepad2, Keyboard, Rocket, Volume2, VolumeX } from 'lucide-react';
import { useApp } from '../state/AppContext';
import { WORKSPACES } from './workspaces';

function Pill({
  dot,
  children,
  title,
  tone = 'neutral',
}: {
  dot?: string;
  children: React.ReactNode;
  title?: string;
  tone?: 'neutral' | 'cyan' | 'amber' | 'emerald' | 'rose';
}) {
  const tones = {
    neutral: { c: '#cbd5e1', b: 'rgba(148,163,184,0.22)', bg: 'rgba(148,163,184,0.06)' },
    cyan: { c: '#22d3ee', b: 'rgba(34,211,238,0.4)', bg: 'rgba(34,211,238,0.08)' },
    amber: { c: '#f59e0b', b: 'rgba(245,158,11,0.4)', bg: 'rgba(245,158,11,0.08)' },
    emerald: { c: '#10b981', b: 'rgba(16,185,129,0.4)', bg: 'rgba(16,185,129,0.08)' },
    rose: { c: '#f43f5e', b: 'rgba(244,63,94,0.4)', bg: 'rgba(244,63,94,0.08)' },
  }[tone];
  return (
    <span
      title={title}
      className="num inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[11.5px] font-semibold tracking-wide"
      style={{ color: tones.c, borderColor: tones.b, background: tones.bg }}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full" style={{ background: dot }} />}
      {children}
    </span>
  );
}

export default function TopBar() {
  const {
    view,
    drones,
    envs,
    droneId,
    setDroneId,
    envId,
    setEnvId,
    drone,
    backend,
    solver,
    effectiveSolver,
    liveSolver,
    solverLatencyMs,
    muted,
    setMuted,
    armed,
    controller,
    setView,
    catalogSource,
  } = useApp();

  const current = WORKSPACES.find((w) => w.id === view);
  const shownSolver = liveSolver ?? effectiveSolver;
  const fellBack = solver === 'python' && shownSolver === 'local';
  const hz = drone?.physics.loop_hz ?? 480;
  const lat = solverLatencyMs ?? (backend.latencyMs != null ? Math.round(backend.latencyMs) : null);

  const CtrlIcon = controller.kind === 'keyboard' ? Keyboard : Gamepad2;
  const ctrlTone = controller.kind === 'keyboard' ? 'neutral' : 'emerald';

  return (
    <header
      className="flex h-[52px] shrink-0 items-center gap-2 border-b px-2 sm:gap-3 sm:px-4"
      style={{ background: '#0b101a', borderColor: 'rgba(148,163,184,0.14)' }}
    >
      <div className="hidden min-w-0 pr-2 sm:block">
        <div className="truncate text-[14px] font-semibold tracking-tight">{current?.label}</div>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <label className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
          <span className="hidden sm:inline">Drone</span>
          <select
            value={droneId}
            onChange={(e) => setDroneId(e.target.value)}
            className="max-w-[140px] normal-case tracking-normal sm:max-w-[200px]"
            aria-label="Active drone"
          >
            {drones.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="hidden items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748b] lg:flex">
          World
          <select
            value={envId}
            onChange={(e) => setEnvId(e.target.value)}
            className="max-w-[200px] normal-case tracking-normal"
            aria-label="Active world"
          >
            {envs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        {catalogSource === 'fallback' && (
          <Pill tone="amber" title="Backend has never answered — showing built-in physics profiles only">
            OFFLINE CATALOG
          </Pill>
        )}
        {shownSolver === 'python' ? (
          <Pill tone="cyan" dot="#22d3ee" title="Python NumPy rigid-body solver over WebSocket">
            <span className="hidden sm:inline">PYTHON NUMPY {hz}Hz · </span>
            <span className="sm:hidden">PY </span>
            {lat != null ? `${lat}ms` : '—'}
          </Pill>
        ) : (
          <Pill
            tone={fellBack ? 'amber' : 'neutral'}
            dot={fellBack ? '#f59e0b' : '#94a3b8'}
            title={
              fellBack
                ? 'Backend unreachable — flying on the in-browser RK4 solver. It will switch back automatically.'
                : 'In-browser RK4 solver'
            }
          >
            LOCAL<span className="hidden sm:inline"> RK4{fellBack ? ' · backend offline' : ''}</span>
          </Pill>
        )}
        <span className="hidden md:inline-flex">
          <Pill tone={ctrlTone} dot={controller.connected ? '#10b981' : '#64748b'} title={controller.name}>
            <CtrlIcon size={12} />
            {controller.kind === 'dualsense'
              ? 'DUALSENSE'
              : controller.kind === 'xbox'
                ? 'XBOX'
                : controller.kind === 'gamepad'
                  ? 'GAMEPAD'
                  : 'KEYBOARD'}
          </Pill>
        </span>
        <span className="hidden sm:inline-flex">
          <Pill tone={armed ? 'emerald' : 'rose'} dot={armed ? '#10b981' : '#f43f5e'}>
            {armed ? 'ARMED' : 'DISARMED'}
          </Pill>
        </span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setMuted(!muted)}
          aria-pressed={muted}
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          title={muted ? 'Audio muted' : 'Audio on'}
        >
          {muted ? <VolumeX size={14} className="text-[#f43f5e]" /> : <Volume2 size={14} />}
        </button>
        <button type="button" className="btn btn-primary" onClick={() => setView('flight')} aria-label="Fly now">
          <Rocket size={14} />
          <span className="hidden sm:inline">Fly Now</span>
        </button>
      </div>
    </header>
  );
}
