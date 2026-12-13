import {
  BookOpen,
  ChevronsLeft,
  ChevronsRight,
  CircuitBoard,
  FlaskConical,
  Gamepad2,
  Plane,
  Warehouse,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useApp } from '../state/AppContext';
import type { ViewId } from '../state/AppContext';
import { useLocalStorage } from '../lib/ui';

export const WORKSPACES: { id: ViewId; label: string; hint: string; icon: ReactNode; key: string }[] = [
  { id: 'flight', label: 'Flight Deck', hint: '3D simulator & game', icon: <Plane size={17} />, key: '1' },
  { id: 'hangar', label: 'Drone Hangar', hint: 'Fleet & comparator', icon: <Warehouse size={17} />, key: '2' },
  {
    id: 'blueprint',
    label: 'Blueprint & PCB',
    hint: 'Wiring, PCB, BOM, code',
    icon: <CircuitBoard size={17} />,
    key: '3',
  },
  { id: 'physics', label: 'Physics & Lab', hint: 'Equations, tuning, FFT', icon: <FlaskConical size={17} />, key: '4' },
  { id: 'learn', label: 'Learning Hub', hint: 'Multirotor in 15 minutes', icon: <BookOpen size={17} />, key: '5' },
  { id: 'controller', label: 'Controller Studio', hint: 'PS5 / Xbox & rates', icon: <Gamepad2 size={17} />, key: '6' },
];

export default function Sidebar() {
  const { view, setView, backend, effectiveSolver } = useApp();
  const [collapsed, setCollapsed] = useLocalStorage<boolean>('aeroforge.sidebar.collapsed', false);

  return (
    <nav
      className="flex h-full shrink-0 flex-col border-r transition-[width] duration-150"
      style={{ width: collapsed ? 64 : 236, background: '#0b101a', borderColor: 'rgba(148,163,184,0.14)' }}
      aria-label="Workspaces"
    >
      <div
        className="flex h-[52px] items-center gap-2.5 border-b px-3.5"
        style={{ borderColor: 'rgba(148,163,184,0.14)' }}
      >
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0" aria-hidden>
          <rect width="32" height="32" rx="8" fill="#0f1522" stroke="rgba(34,211,238,0.5)" />
          <path
            d="M16 6l9 5.5v9L16 26l-9-5.5v-9z"
            fill="none"
            stroke="#22d3ee"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <circle cx="16" cy="16" r="3" fill="#22d3ee" />
        </svg>
        {!collapsed && (
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[14px] font-semibold tracking-tight">
              AeroForge <span className="text-[#22d3ee]">FPV</span>
            </div>
            <div className="truncate text-[10.5px] text-[#64748b]">Simulator · Blueprint Studio</div>
          </div>
        )}
      </div>

      <ul className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {WORKSPACES.map((w) => {
          const active = view === w.id;
          return (
            <li key={w.id}>
              <button
                type="button"
                onClick={() => setView(w.id)}
                title={collapsed ? `${w.label} (Alt+${w.key})` : undefined}
                aria-current={active ? 'page' : undefined}
                className="group relative flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors"
                style={{
                  background: active ? 'rgba(34,211,238,0.1)' : 'transparent',
                  color: active ? '#f1f5f9' : '#94a3b8',
                }}
                onMouseEnter={(e) => {
                  if (!active) e.currentTarget.style.background = 'rgba(148,163,184,0.08)';
                }}
                onMouseLeave={(e) => {
                  if (!active) e.currentTarget.style.background = 'transparent';
                }}
              >
                {active && (
                  <span className="absolute left-0 top-2 h-[calc(100%-16px)] w-[3px] rounded-r bg-[#22d3ee]" />
                )}
                <span className="shrink-0" style={{ color: active ? '#22d3ee' : undefined }}>
                  {w.icon}
                </span>
                {!collapsed && (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{w.label}</span>
                      <span className="block truncate text-[11px] text-[#64748b]">{w.hint}</span>
                    </span>
                    <kbd
                      className="mono rounded border px-1 text-[10px] text-[#64748b]"
                      style={{ borderColor: 'rgba(148,163,184,0.2)' }}
                    >
                      Alt+{w.key}
                    </kbd>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="border-t p-2" style={{ borderColor: 'rgba(148,163,184,0.14)' }}>
        <div
          className="flex items-center gap-2 rounded-lg px-2.5 py-2"
          title={backend.online ? 'Backend connected' : 'Backend unreachable — using local RK4'}
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${backend.checked && !backend.online ? 'pulse' : ''}`}
            style={{ background: !backend.checked ? '#64748b' : backend.online ? '#10b981' : '#f59e0b' }}
          />
          {!collapsed && (
            <div className="min-w-0 text-[11.5px] leading-tight">
              <div className="truncate text-[#cbd5e1]">
                {!backend.checked ? 'Connecting…' : backend.online ? 'Backend online' : 'Backend offline'}
              </div>
              <div className="num truncate text-[10.5px] text-[#64748b]">
                {backend.online && backend.latencyMs != null
                  ? `${backend.latencyMs.toFixed(0)} ms · NumPy`
                  : effectiveSolver === 'local'
                    ? 'Local RK4 fallback'
                    : ''}
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm mt-1 w-full"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? (
            <ChevronsRight size={14} />
          ) : (
            <>
              <ChevronsLeft size={14} />
              Collapse
            </>
          )}
        </button>
      </div>
    </nav>
  );
}
