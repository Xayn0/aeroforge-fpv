import { Activity, FlaskConical, Sigma, Waves } from 'lucide-react';
import { useApp } from '../state/AppContext';
import type { PhysicsTab } from '../state/AppContext';
import { COLORS } from '../lib/ui';
import BlackboxAnalyzer from './BlackboxAnalyzer';
import { EquationsTab } from './physicsLab/EquationsTab';
import { TuningTab } from './physicsLab/TuningTab';

/* ───────────────────────── Shell ───────────────────────── */

const SUBTABS: { id: PhysicsTab; label: string; icon: React.ReactNode }[] = [
  { id: 'equations', label: 'Live Equations', icon: <Sigma size={14} /> },
  { id: 'tuning', label: 'Tuning & What-If', icon: <FlaskConical size={14} /> },
  { id: 'blackbox', label: 'Blackbox & FFT', icon: <Waves size={14} /> },
];

export default function PhysicsLabView() {
  const { drone, drones, droneId, setDroneId, physicsTab, setPhysicsTab, catalogState } = useApp();
  if (!drone) {
    return (
      <div className="p-8 text-center text-[13px] text-[#94a3b8]">
        {catalogState === 'loading' ? 'Loading lab…' : 'Lab needs drone data — start the backend to continue.'}
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header
        className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-5 pt-3"
        style={{ borderColor: COLORS.line }}
      >
        <div className="flex items-center gap-3 pb-2">
          <Activity size={18} className="text-[#22d3ee]" />
          <div>
            <h1 className="text-[16px] font-semibold tracking-tight">Physics & Lab</h1>
            <div className="text-[12px] text-[#94a3b8]">
              The model behind the simulator, evaluated for the selected drone.
            </div>
          </div>
          <select value={droneId} onChange={(e) => setDroneId(e.target.value)} className="ml-2" aria-label="Lab drone">
            {drones.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <nav className="-mb-px ml-auto flex overflow-x-auto" role="tablist">
          {SUBTABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={physicsTab === t.id}
              className="tab"
              data-active={physicsTab === t.id}
              onClick={() => setPhysicsTab(t.id)}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {physicsTab === 'equations' && <EquationsTab drone={drone} />}
        {physicsTab === 'tuning' && <TuningTab key={drone.id} drone={drone} />}
        {physicsTab === 'blackbox' && <BlackboxAnalyzer />}
      </div>
    </div>
  );
}
