import { useState } from 'react';
import { Check, ShieldAlert } from 'lucide-react';
import type { BatteryChemistry } from '../../types/drone';
import { useApp } from '../../state/AppContext';
import { COLORS, Panel, Segmented, SliderRow } from '../../lib/ui';

/* ─────────────── 4. Battery calculator ─────────────── */

export function BatterySection() {
  const { drones, drone } = useApp();
  const [chem, setChem] = useState<BatteryChemistry>('lipo');
  const [cells, setCells] = useState(6);
  const [cap, setCap] = useState(1300);
  const [c, setC] = useState(100);
  const [amps, setAmps] = useState(70);

  const k = chem === 'lipo' ? 0.0095 : 0.05;
  const ah = cap / 1000;
  const rPack = (cells * k) / ah;
  const maxA = c * ah;
  const sag = amps * rPack;
  const vOpen = cells * (chem === 'lipo' ? 4.2 : 4.2);
  const vLoad = vOpen - sag;
  const perCell = vLoad / cells;
  const cutoff = chem === 'lipo' ? 3.3 : 3.0;
  const headroom = maxA > 0 ? (maxA - amps) / maxA : -1;
  const wh = cells * (chem === 'lipo' ? 3.7 : 3.6) * ah;
  const massG = (wh / (chem === 'lipo' ? 170 : 240)) * 1000;
  const ok = amps <= maxA * 0.8 && perCell >= cutoff;
  const hoverMin = (ah * 0.8 * 60) / Math.max(1, amps * 0.18);

  const using = drones.filter((d) => d.physics.battery_chemistry === chem);

  return (
    <Panel title="4 · LiPo vs Li-Ion · safety & C-rating calculator" bodyClassName="p-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_1fr]">
        <div className="space-y-3">
          <Segmented
            value={chem}
            onChange={(v) => {
              setChem(v);
              setC(v === 'lipo' ? 100 : 10);
              setCap(v === 'lipo' ? 1300 : 4000);
              setAmps(v === 'lipo' ? 70 : 20);
            }}
            options={[
              { value: 'lipo' as BatteryChemistry, label: 'LiPo' },
              { value: 'liion' as BatteryChemistry, label: 'Li-Ion (18650/21700)' },
            ]}
          />
          <SliderRow label="Cells (S)" value={cells} min={1} max={6} step={1} onChange={setCells} />
          <SliderRow label="Capacity" unit=" mAh" value={cap} min={150} max={6000} step={50} onChange={setCap} />
          <SliderRow label="C-rating (continuous)" unit=" C" value={c} min={1} max={150} step={1} onChange={setC} />
          <SliderRow
            label="Peak current you’ll pull"
            unit=" A"
            value={amps}
            min={1}
            max={150}
            step={1}
            onChange={setAmps}
          />
          {drone && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setChem(drone.physics.battery_chemistry);
                setCells(drone.physics.battery_cells);
                setCap(drone.physics.battery_capacity_mah);
              }}
            >
              Load {drone.name} pack
            </button>
          )}
        </div>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {[
              { l: 'Max continuous', v: `${maxA.toFixed(0)} A`, t: COLORS.cyan },
              {
                l: 'Headroom',
                v: `${(headroom * 100).toFixed(0)} %`,
                t: headroom > 0.2 ? COLORS.emerald : COLORS.rose,
              },
              { l: 'Voltage sag', v: `${sag.toFixed(2)} V`, t: sag > vOpen * 0.15 ? COLORS.rose : COLORS.amber },
              {
                l: 'Per-cell under load',
                v: `${perCell.toFixed(2)} V`,
                t: perCell >= cutoff ? COLORS.emerald : COLORS.rose,
              },
              { l: 'Pack resistance', v: `${(rPack * 1000).toFixed(1)} mΩ`, t: COLORS.ink },
              { l: 'Energy', v: `${wh.toFixed(1)} Wh`, t: COLORS.ink },
              { l: 'Est. mass', v: `${massG.toFixed(0)} g`, t: COLORS.ink },
              { l: 'Hover-ish time', v: `${hoverMin.toFixed(1)} min`, t: COLORS.ink },
            ].map((m) => (
              <div
                key={m.l}
                className="rounded-lg border px-2.5 py-1.5"
                style={{ borderColor: COLORS.line, background: 'rgba(148,163,184,0.05)' }}
              >
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">{m.l}</div>
                <div className="num mono text-[16px] font-semibold" style={{ color: m.t }}>
                  {m.v}
                </div>
              </div>
            ))}
          </div>
          <div
            className="flex items-start gap-2 rounded-lg border p-3 text-[12.5px]"
            style={
              ok
                ? { borderColor: 'rgba(16,185,129,0.4)', background: 'rgba(16,185,129,0.07)', color: '#d1fae5' }
                : { borderColor: 'rgba(244,63,94,0.45)', background: 'rgba(244,63,94,0.08)', color: '#fecdd3' }
            }
          >
            {ok ? (
              <Check size={15} className="mt-0.5 shrink-0" />
            ) : (
              <ShieldAlert size={15} className="mt-0.5 shrink-0" />
            )}
            <span>
              {ok
                ? `This pack should deliver ${amps} A comfortably (≤ 80 % of its rating) and stay above ${cutoff.toFixed(1)} V/cell.`
                : `Not a good match: ${amps > maxA * 0.8 ? `${amps} A is more than 80 % of the ${maxA.toFixed(0)} A rating` : ''}${amps > maxA * 0.8 && perCell < cutoff ? ' and ' : ''}${perCell < cutoff ? `cells sag to ${perCell.toFixed(2)} V — below the ${cutoff.toFixed(1)} V safe floor` : ''}. Pick a higher C-rating, more capacity or lower current.`}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-lg border p-3" style={{ borderColor: COLORS.line }}>
              <div className="panel-title mb-1">{chem === 'lipo' ? 'LiPo' : 'Li-Ion'} in one breath</div>
              <p className="text-[12.5px] text-[#cbd5e1]">
                {chem === 'lipo'
                  ? 'High current, low internal resistance, punchy — but fragile, swells when abused, and can ignite if punctured or over-discharged.'
                  : 'About 40 % more energy per gram, well suited to long-range cruising at low current — but high resistance, so it sags hard if you punch.'}
              </p>
              <div className="mt-2 text-[11.5px] text-[#94a3b8]">
                Used by: {using.map((d) => d.name).join(' · ') || '—'}
              </div>
            </div>
            <div
              className="rounded-lg border p-3"
              style={{ borderColor: 'rgba(245,158,11,0.35)', background: 'rgba(245,158,11,0.04)' }}
            >
              <div className="panel-title mb-1" style={{ color: '#fbbf24' }}>
                Safety checklist
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-[#fde68a] marker:text-[#b45309]">
                <li>Charge on a fire-safe surface / LiPo bag, never unattended.</li>
                <li>
                  Land at ≈ {cutoff + 0.3} V/cell under load; never below {cutoff.toFixed(1)}.
                </li>
                <li>Store LiPo at 3.8 V/cell; Li-Ion at ≈ 3.6 V/cell.</li>
                <li>Retire any puffed, dented or hot-after-flight cell.</li>
                <li>Charge at ≤ 1C (Li-Ion ≤ 0.5C for longevity).</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
}
