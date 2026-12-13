import { useMemo, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type { DroneSpec } from '../../types/drone';
import { Panel } from '../../lib/ui';
import { EQUATIONS, VARS, renderInline, renderTex, type EqDef } from './equations';

function EquationCard({
  eq,
  drone,
  active,
  onPick,
}: {
  eq: EqDef;
  drone: DroneSpec;
  active: string | null;
  onPick: (k: string | null) => void;
}) {
  const html = useMemo(() => eq.lines.map(renderTex), [eq]);
  const activeHere = active && eq.vars.includes(active) ? active : null;
  const onClickEq = (e: ReactMouseEvent<HTMLDivElement>) => {
    let el = e.target as HTMLElement | null;
    while (el && el !== e.currentTarget) {
      const m = /(?:^|\s)v-([A-Za-z0-9_]+)(?:\s|$)/.exec(el.getAttribute('class') ?? '');
      if (m) {
        onPick(m[1] === active ? null : m[1]);
        return;
      }
      el = el.parentElement;
    }
  };
  const css = activeHere
    ? `.eq-${eq.id} [class~="v-${activeHere}"], .eq-${eq.id} [class~="v-${activeHere}"] * { color:#22d3ee !important; } .eq-${eq.id} [class~="v-${activeHere}"] { background: rgba(34,211,238,0.14); border-radius:4px; box-shadow: 0 0 0 2px rgba(34,211,238,0.14); }`
    : '';
  return (
    <Panel title={eq.title} bodyClassName="p-4">
      <p className="mb-2 text-[12.5px] text-[#94a3b8]">{eq.blurb}</p>
      {css && <style>{css}</style>}
      <div
        className={`eq-${eq.id} cursor-pointer overflow-x-auto rounded-lg py-1`}
        style={{ background: 'rgba(8,11,18,0.5)' }}
        onClick={onClickEq}
      >
        {html.map((h, i) => (
          <div key={i} dangerouslySetInnerHTML={{ __html: h }} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {eq.vars.map((k) => {
          const on = activeHere === k;
          return (
            <button
              key={k}
              type="button"
              className="chip"
              data-active={on}
              onClick={() => onPick(on ? null : k)}
              title={VARS[k].name}
            >
              <span dangerouslySetInnerHTML={{ __html: renderInline(VARS[k].tex) }} />
              {on && <span className="num mono ml-1 text-[11px] text-[#f1f5f9]">= {VARS[k].value(drone)}</span>}
            </button>
          );
        })}
      </div>
      {activeHere && (
        <div
          className="fade-in mt-3 rounded-lg border p-3"
          style={{ borderColor: 'rgba(34,211,238,0.35)', background: 'rgba(34,211,238,0.05)' }}
        >
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[13px] font-semibold text-[#f1f5f9]">{VARS[activeHere].name}</span>
            <span className="num mono text-[13px] font-semibold text-[#22d3ee]">{VARS[activeHere].value(drone)}</span>
          </div>
          <p className="mt-1 text-[12.5px] text-[#cbd5e1]">{VARS[activeHere].meaning}</p>
          <div className="mt-1 text-[11px] text-[#64748b]">Live value for {drone.name}</div>
        </div>
      )}
    </Panel>
  );
}

export function EquationsTab({ drone }: { drone: DroneSpec }) {
  const [active, setActive] = useState<string | null>(null);
  return (
    <div className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-2">
      <div className="lg:col-span-2 text-[13px] text-[#94a3b8]">
        Click any symbol — in the equation or the badge row — to highlight it everywhere it appears and read its live
        value for <b className="text-[#f1f5f9]">{drone.name}</b>.
      </div>
      {EQUATIONS.map((eq) => (
        <EquationCard key={eq.id} eq={eq} drone={drone} active={active} onPick={setActive} />
      ))}
    </div>
  );
}
