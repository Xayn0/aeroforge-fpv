import type { ReactNode } from 'react';
import { BookOpen, Check, Plane } from 'lucide-react';
import { useApp } from '../state/AppContext';
import type { ViewId } from '../state/AppContext';
import { COLORS, useLocalStorage } from '../lib/ui';
import { BatterySection } from './learning/BatterySection';
import { MatrixSection } from './learning/MatrixSection';
import { MotorDriveSection } from './learning/MotorDriveSection';
import { PidSection } from './learning/PidSection';
import { ResourcesSection } from './learning/ResourcesSection';
import { StackSection } from './learning/StackSection';

/* ─────────────── Shell ─────────────── */

const CHAPTERS: { id: string; title: string; min: number }[] = [
  { id: 'ch-matrix', title: 'Size, KV & cells', min: 3 },
  { id: 'ch-motors', title: 'Brushed vs brushless', min: 2 },
  { id: 'ch-pid', title: 'PID tuning', min: 4 },
  { id: 'ch-battery', title: 'Batteries', min: 2 },
  { id: 'ch-stack', title: 'Radio & video', min: 2 },
  { id: 'ch-more', title: 'Resources', min: 2 },
];

export default function LearningHubView() {
  const { setView } = useApp();
  const [done, setDone] = useLocalStorage<string[]>('aeroforge.learn.done', []);
  const toggle = (id: string) => setDone((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const total = CHAPTERS.reduce((s, c) => s + c.min, 0);
  const goto = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const chapterBlock = (id: string, node: ReactNode) => (
    <div id={id} className="scroll-mt-4">
      {node}
      <div className="mt-2 flex justify-end">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggle(id)}>
          <Check size={12} className={done.includes(id) ? 'text-[#10b981]' : 'text-[#64748b]'} />
          {done.includes(id) ? 'Completed' : 'Mark chapter done'}
        </button>
      </div>
    </div>
  );
  const goFlight = (v: ViewId) => setView(v);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1300px] space-y-6 p-6">
        <header className="card overflow-hidden">
          <div className="p-5">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#22d3ee]">
              <BookOpen size={13} />
              Learning Hub · ≈ {total} minutes
            </div>
            <h1 className="mt-1 text-[22px] font-semibold tracking-tight">
              Learn Multirotor Design & Flight in 15 Minutes
            </h1>
            <p className="mt-1 max-w-3xl text-[13.5px] text-[#94a3b8]">
              Six short, hands-on chapters — each one interactive and wired straight to the six drones in this
              simulator. Learn a pattern, then fly it.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {CHAPTERS.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  className="chip"
                  data-active={done.includes(c.id)}
                  onClick={() => goto(c.id)}
                >
                  {done.includes(c.id) ? <Check size={11} /> : <span className="num mono text-[10.5px]">{i + 1}</span>}
                  {c.title} · {c.min} min
                </button>
              ))}
            </div>
            <div
              className="mt-3 h-1.5 w-full max-w-md overflow-hidden rounded-full"
              style={{ background: 'rgba(148,163,184,0.15)' }}
            >
              <div
                className="h-full rounded-full"
                style={{ width: `${(done.length / CHAPTERS.length) * 100}%`, background: COLORS.emerald }}
              />
            </div>
          </div>
        </header>

        {chapterBlock('ch-matrix', <MatrixSection />)}
        {chapterBlock('ch-motors', <MotorDriveSection />)}
        {chapterBlock('ch-pid', <PidSection />)}
        {chapterBlock('ch-battery', <BatterySection />)}
        {chapterBlock('ch-stack', <StackSection />)}
        {chapterBlock('ch-more', <ResourcesSection />)}

        <div className="flex justify-center pb-6">
          <button type="button" className="btn btn-primary" onClick={() => goFlight('flight')}>
            <Plane size={14} />
            Take it to the Flight Deck
          </button>
        </div>
      </div>
    </div>
  );
}
