import { Component, useEffect } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { AppProvider, useApp } from './state/AppContext';
import type { Toast, ViewId } from './state/AppContext';
import { detectGamepadType } from './input/controllerEngine';
import Sidebar from './components/Sidebar';
import { WORKSPACES } from './components/workspaces';
import TopBar from './components/TopBar';
import FlightDeckView from './components/FlightDeckView';
import HangarView from './components/HangarView';
import BlueprintStudioView from './components/BlueprintStudioView';
import PhysicsLabView from './components/PhysicsLabView';
import LearningHubView from './components/LearningHubView';
import ControllerStudioView from './components/ControllerStudioView';

class ViewBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.label}]`, error, info.componentStack);
  }
  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full items-center justify-center p-8">
          <div className="card max-w-lg p-6">
            <div className="flex items-center gap-2 text-[15px] font-semibold text-[#fda4af]">
              <AlertTriangle size={16} />
              {this.props.label} hit a snag
            </div>
            <pre className="mono mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-[11.5px] text-[#94a3b8]">
              {this.state.error.message}
            </pre>
            <button type="button" className="btn mt-3" onClick={() => this.setState({ error: null })}>
              Try again
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Keeps the TopBar controller pill honest even when the Flight Deck loop is idle. */
function useGamepadPresence(): void {
  const { setController } = useApp();
  useEffect(() => {
    let lastKey = '';
    const publish = (c: Parameters<typeof setController>[0]) => {
      const key = `${c.kind}|${c.name}|${c.connected}`;
      if (key === lastKey) return;
      lastKey = key;
      setController(c);
    };
    const scan = () => {
      const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
      const gp = Array.from(pads ?? []).find((p): p is Gamepad => !!p && p.connected);
      if (gp) {
        const kind = detectGamepadType(gp.id);
        const name = kind === 'dualsense' ? 'DualSense' : kind === 'xbox' ? 'Xbox' : 'Gamepad';
        publish({ kind, name: `${name} · ${gp.id}`, connected: true });
      } else {
        publish({ kind: 'keyboard', name: 'Keyboard', connected: true });
      }
    };
    scan();
    const id = window.setInterval(scan, 1000);
    window.addEventListener('gamepadconnected', scan);
    window.addEventListener('gamepaddisconnected', scan);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('gamepadconnected', scan);
      window.removeEventListener('gamepaddisconnected', scan);
    };
  }, [setController]);
}

function useWorkspaceHotkeys(): void {
  const { setView } = useApp();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.altKey && !e.ctrlKey && !e.metaKey)) return;
      const ws = WORKSPACES.find((w) => `Digit${w.key}` === e.code);
      if (ws) {
        e.preventDefault();
        setView(ws.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setView]);
}

const TOAST_STYLE: Record<Toast['tone'], { icon: ReactNode; border: string }> = {
  info: { icon: <Info size={15} className="text-[#22d3ee]" />, border: 'rgba(34,211,238,0.4)' },
  ok: { icon: <CheckCircle2 size={15} className="text-[#10b981]" />, border: 'rgba(16,185,129,0.4)' },
  warn: { icon: <AlertTriangle size={15} className="text-[#f59e0b]" />, border: 'rgba(245,158,11,0.45)' },
  error: { icon: <XCircle size={15} className="text-[#f43f5e]" />, border: 'rgba(244,63,94,0.45)' },
};

function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div
      className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="card-glass fade-in pointer-events-auto flex max-w-[520px] items-start gap-2 px-3 py-2 text-[12.5px]"
          style={{ borderColor: TOAST_STYLE[t.tone].border }}
        >
          <span className="mt-0.5">{TOAST_STYLE[t.tone].icon}</span>
          <span className="text-[#e2e8f0]">{t.text}</span>
          <button
            type="button"
            className="ml-1 text-[#64748b] hover:text-[#f1f5f9]"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss"
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

function OfflineStrip() {
  const { backend, solver, retryCatalog, catalogSource } = useApp();
  if (!backend.checked || backend.online) return null;
  return (
    <div
      className="flex shrink-0 items-center gap-2 border-b px-4 py-1 text-[11.5px]"
      style={{ background: 'rgba(245,158,11,0.07)', borderColor: 'rgba(245,158,11,0.25)', color: '#fde68a' }}
    >
      <span className="pulse h-1.5 w-1.5 rounded-full bg-[#f59e0b]" />
      <span>
        Backend offline — {solver === 'python' ? 'switched to ' : 'flying on '}
        <b>Local RK4</b>.{' '}
        {catalogSource === 'fallback'
          ? 'Blueprints, analysis and saves unlock when the API starts.'
          : 'Saves and live analysis resume when the API reconnects.'}
      </span>
      <button type="button" className="ml-auto underline decoration-dotted hover:text-white" onClick={retryCatalog}>
        Retry now
      </button>
    </div>
  );
}

const VIEWS: Record<Exclude<ViewId, 'flight'>, { label: string; render: () => ReactNode }> = {
  hangar: { label: 'Drone Hangar', render: () => <HangarView /> },
  blueprint: { label: 'Blueprint & PCB', render: () => <BlueprintStudioView /> },
  physics: { label: 'Physics & Lab', render: () => <PhysicsLabView /> },
  learn: { label: 'Learning Hub', render: () => <LearningHubView /> },
  controller: { label: 'Controller Studio', render: () => <ControllerStudioView /> },
};

function Shell() {
  const { view, catalogState } = useApp();
  useGamepadPresence();
  useWorkspaceHotkeys();

  return (
    <div className="flex h-full w-full" style={{ background: '#080b12' }}>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <OfflineStrip />
        <main className="relative min-h-0 flex-1">
          {catalogState === 'loading' && view !== 'learn' && view !== 'controller' && (
            <div
              className="absolute inset-0 z-10 flex items-center justify-center text-[13px] text-[#94a3b8]"
              style={{ background: '#080b12' }}
            >
              Loading fleet & worlds…
            </div>
          )}
          {/* The Flight Deck stays mounted (paused) so your flight survives tab switches. */}
          <div className={view === 'flight' ? 'h-full' : 'hidden'}>
            <ViewBoundary label="Flight Deck">
              <FlightDeckView active={view === 'flight'} />
            </ViewBoundary>
          </div>
          {view !== 'flight' && (
            <div className="h-full">
              <ViewBoundary key={view} label={VIEWS[view].label}>
                {VIEWS[view].render()}
              </ViewBoundary>
            </div>
          )}
        </main>
      </div>
      <Toasts />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
