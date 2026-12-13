import { useState } from 'react';
import { Radio, Zap } from 'lucide-react';
import type { DroneSpec } from '../../types/drone';
import { useApp } from '../../state/AppContext';
import { Panel, Segmented } from '../../lib/ui';

/* ─────────────── 5. ELRS + video stack ─────────────── */

function videoKind(d: DroneSpec): 'digital' | 'analog' | 'none' {
  if (d.wiring_edges.some((e) => e.bus_type === 'video_digital')) return 'digital';
  if (d.wiring_edges.some((e) => e.bus_type === 'video_analog')) return 'analog';
  return 'none';
}

export function StackSection() {
  const { drones } = useApp();
  const [video, setVideo] = useState<'analog' | 'digital'>('analog');
  const info = {
    analog: {
      rows: [
        ['Latency', '≈ 5–20 ms'],
        ['Picture', 'SD, noisy — degrades gracefully'],
        ['Goggle cost', '$60–$450'],
        ['Power', '25–800 mW VTX'],
        ['Best for', 'Racing, whoops, budget builds'],
      ],
      body: 'Analog 5.8 GHz sends a live video waveform. Cheap, light and instant; when signal fades it turns snowy rather than freezing.',
    },
    digital: {
      rows: [
        ['Latency', '≈ 20–40 ms (HD) · HDZero ≈ 4–15 ms'],
        ['Picture', 'HD, clean, DVR built in'],
        ['Goggle cost', '$400–$650+'],
        ['Power', '25–1000 mW VTX'],
        ['Best for', 'Freestyle, cinematic, long range'],
      ],
      body: 'DJI O3/O4, Walksnail and HDZero encode video digitally. Gorgeous clarity, but heavier and it can freeze/pixelate near the range limit.',
    },
  }[video];
  return (
    <Panel title="5 · ELRS radio & digital / analog FPV stack" bodyClassName="p-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#f1f5f9]">
            <Radio size={15} className="text-[#22d3ee]" />
            ExpressLRS cheat sheet
          </div>
          <table className="tbl">
            <tbody>
              {[
                ['Band', '2.4 GHz (freestyle/race) · 868/915 MHz (long range)'],
                ['Packet rate', '50 Hz → 1000 Hz (F1000); 250 Hz is the sweet spot'],
                ['Latency', '≈ 2–4 ms at 500 Hz'],
                ['Telemetry', 'Link stats + battery/GPS, 1:2 – 1:128 ratio'],
                ['Binding', 'Same binding phrase in TX & RX firmware — no button needed'],
                ['Connect to FC', 'RX TX→FC RX, RX RX→FC TX (UART, CRSF protocol), 5 V + GND'],
                ['Power', '10–1000 mW; 100 mW is plenty at the field'],
              ].map(([a, b]) => (
                <tr key={a}>
                  <td className="w-28 text-[#94a3b8]">{a}</td>
                  <td className="text-[#e2e8f0]">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#f1f5f9]">
              <Zap size={15} className="text-[#f59e0b]" />
              FPV video link
            </div>
            <Segmented
              size="sm"
              value={video}
              onChange={setVideo}
              options={[
                { value: 'analog' as const, label: 'Analog' },
                { value: 'digital' as const, label: 'Digital' },
              ]}
            />
          </div>
          <p className="text-[12.5px] text-[#cbd5e1]">{info.body}</p>
          <table className="tbl">
            <tbody>
              {info.rows.map(([a, b]) => (
                <tr key={a}>
                  <td className="w-28 text-[#94a3b8]">{a}</td>
                  <td className="text-[#e2e8f0]">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-wrap gap-1.5">
            {drones.map((d) => {
              const k = videoKind(d);
              return (
                <span
                  key={d.id}
                  className={`badge ${k === video ? 'badge-cyan' : ''}`}
                  style={k === video ? undefined : { opacity: 0.6 }}
                >
                  {d.name.split(' ')[0]} · {k === 'none' ? 'line-of-sight' : k}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </Panel>
  );
}
