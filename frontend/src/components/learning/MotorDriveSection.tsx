import { useState } from 'react';
import { COLORS, Panel, SliderRow } from '../../lib/ui';

/* ─────────────── 2. Brushed MOSFET vs Brushless DShot ─────────────── */

function dshotFrame(throttle: number): { bits: number[]; value: number; crc: number } {
  const value = 48 + Math.round(throttle * (2047 - 48));
  const packet = (value << 1) | 0;
  const crc = (packet ^ (packet >> 4) ^ (packet >> 8)) & 0xf;
  const frame = (packet << 4) | crc;
  const bits = Array.from({ length: 16 }, (_, i) => (frame >> (15 - i)) & 1);
  return { bits, value, crc };
}

function BrushedDiagram({ duty }: { duty: number }) {
  const W = 360;
  const pts: string[] = [];
  const periods = 4;
  const pw = 220 / periods;
  for (let p = 0; p < periods; p++) {
    const x0 = 70 + p * pw;
    const hi = Math.max(0.5, pw * duty);
    pts.push(`${x0},120 ${x0},60 ${x0 + hi},60 ${x0 + hi},120`);
  }
  return (
    <svg viewBox={`0 0 ${W} 250`} className="block w-full" role="img" aria-label="Brushed motor driven by a MOSFET">
      <text x="10" y="18" fontSize="11" fontWeight="700" fill="#f59e0b">
        ARDUINO PWM → MOSFET → BRUSHED MOTOR
      </text>
      <rect x="10" y="30" width="62" height="40" rx="6" fill="#161e2e" stroke="#475569" />
      <text x="41" y="48" textAnchor="middle" fontSize="10" fill="#f1f5f9">
        Arduino
      </text>
      <text x="41" y="60" textAnchor="middle" fontSize="9" fill="#94a3b8">
        D3 (PWM)
      </text>
      <path d="M72 50 H120" stroke="#38bdf8" strokeWidth="2" />
      <rect x="120" y="30" width="60" height="50" rx="6" fill="#161e2e" stroke="#f59e0b" />
      <text x="150" y="52" textAnchor="middle" fontSize="10" fill="#f1f5f9">
        MOSFET
      </text>
      <text x="150" y="65" textAnchor="middle" fontSize="9" fill="#94a3b8">
        logic-level N
      </text>
      <path d="M180 55 H240" stroke="#f59e0b" strokeWidth="2.4" />
      <circle cx="275" cy="55" r="26" fill="#161e2e" stroke="#10b981" strokeWidth="2" />
      <text x="275" y="52" textAnchor="middle" fontSize="10" fill="#f1f5f9">
        8520
      </text>
      <text x="275" y="64" textAnchor="middle" fontSize="9" fill="#94a3b8">
        brushed
      </text>
      <path d="M150 80 V92 H275 V81" stroke="#f43f5e" strokeWidth="2" fill="none" strokeDasharray="4 3" />
      <text x="212" y="88" textAnchor="middle" fontSize="9" fill="#f43f5e">
        flyback diode
      </text>
      <text x="70" y="142" fontSize="10" fill="#94a3b8">
        Gate signal · duty {(duty * 100).toFixed(0)} %
      </text>
      <polyline points={pts.join(' ')} fill="none" stroke="#38bdf8" strokeWidth="2" />
      <rect x="70" y="120" width="220" height="1" fill="rgba(148,163,184,0.3)" />
      <text x="10" y="190" fontSize="11" fill="#cbd5e1">
        Motor sees average voltage ≈ duty × V_bat
      </text>
      <rect x="10" y="200" width="340" height="14" rx="7" fill="rgba(148,163,184,0.15)" />
      <rect x="10" y="200" width={340 * duty} height="14" rx="7" fill="#f59e0b" />
      <text x="10" y="236" fontSize="10" fill="#94a3b8">
        1 MOSFET per motor · 2 wires · ~$0.30 each
      </text>
    </svg>
  );
}

function BrushlessDiagram({ throttle }: { throttle: number }) {
  const { bits, value, crc } = dshotFrame(throttle);
  const phase = Math.floor(throttle * 100) % 6;
  const phaseNames = ['A→B', 'A→C', 'B→C', 'B→A', 'C→A', 'C→B'];
  return (
    <svg viewBox="0 0 360 250" className="block w-full" role="img" aria-label="Brushless motor driven by a DShot ESC">
      <text x="10" y="18" fontSize="11" fontWeight="700" fill="#22d3ee">
        FC → DSHOT → ESC → 3-PHASE BRUSHLESS
      </text>
      <rect x="10" y="30" width="56" height="40" rx="6" fill="#161e2e" stroke="#475569" />
      <text x="38" y="53" textAnchor="middle" fontSize="10" fill="#f1f5f9">
        Flight Ctrl
      </text>
      <path d="M66 50 H100" stroke="#22d3ee" strokeWidth="2" />
      <rect x="100" y="26" width="86" height="48" rx="6" fill="#161e2e" stroke="#22d3ee" />
      <text x="143" y="46" textAnchor="middle" fontSize="10" fill="#f1f5f9">
        ESC MCU
      </text>
      <text x="143" y="60" textAnchor="middle" fontSize="9" fill="#94a3b8">
        6 FETs · 3 half-bridges
      </text>
      {[0, 1, 2].map((i) => (
        <path key={i} d={`M186 ${38 + i * 12} H240`} stroke={['#f43f5e', '#10b981', '#a78bfa'][i]} strokeWidth="2.2" />
      ))}
      <circle cx="285" cy="50" r="28" fill="#161e2e" stroke="#10b981" strokeWidth="2" />
      <text x="285" y="47" textAnchor="middle" fontSize="10" fill="#f1f5f9">
        BLDC
      </text>
      <text x="285" y="60" textAnchor="middle" fontSize="9" fill="#94a3b8">
        3 wires
      </text>
      <text x="10" y="102" fontSize="10" fill="#94a3b8">
        DShot frame · throttle value {value} · CRC {crc.toString(2).padStart(4, '0')}
      </text>
      {bits.map((b, i) => (
        <g key={i}>
          <rect
            x={10 + i * 21}
            y="110"
            width="19"
            height="30"
            rx="3"
            fill={b ? 'rgba(34,211,238,0.22)' : 'rgba(148,163,184,0.06)'}
            stroke={i < 11 ? '#22d3ee' : i === 11 ? '#f59e0b' : '#a78bfa'}
            strokeOpacity="0.7"
          />
          <text
            x={19.5 + i * 21}
            y="130"
            textAnchor="middle"
            fontSize="11"
            className="mono"
            fill={b ? '#22d3ee' : '#475569'}
          >
            {b}
          </text>
        </g>
      ))}
      <text x="10" y="156" fontSize="9" fill="#22d3ee">
        11 bits throttle
      </text>
      <text x="243" y="156" fontSize="9" fill="#f59e0b">
        telem
      </text>
      <text x="290" y="156" fontSize="9" fill="#a78bfa">
        4-bit CRC
      </text>
      <text x="10" y="186" fontSize="11" fill="#cbd5e1">
        ESC commutates in sequence · now: phase {phaseNames[phase]}
      </text>
      {phaseNames.map((p, i) => (
        <rect
          key={p}
          x={10 + i * 56}
          y="196"
          width="52"
          height="14"
          rx="4"
          fill={i === phase ? '#10b981' : 'rgba(148,163,184,0.12)'}
        />
      ))}
      <text x="10" y="236" fontSize="10" fill="#94a3b8">
        1 ESC per motor (or 4-in-1) · 3 wires · digital, no PWM jitter
      </text>
    </svg>
  );
}

export function MotorDriveSection() {
  const [throttle, setThrottle] = useState(0.45);
  const rows: [string, string, string][] = [
    ['Motor type', 'Brushed (8520 coreless)', 'Brushless (3-phase)'],
    ['Driver', 'One logic-level MOSFET', 'ESC with 6 FETs + MCU'],
    ['Control signal', 'Analog PWM duty (490–32 kHz)', 'Digital DShot150–1200 packet'],
    ['Efficiency', '≈ 55–65 %', '≈ 80–90 %'],
    ['Wear', 'Brushes wear in ~ 10–20 h', 'Only bearings wear'],
    ['Cost per motor', '≈ $1 + $0.30', '≈ $8–$25 + ESC'],
    ['Our drones', 'NanoBuzz DIY', 'Whoop → 7″'],
  ];
  return (
    <Panel title="2 · Brushed Arduino MOSFET vs Brushless 3-phase DShot" bodyClassName="p-4">
      <div className="mb-3 flex items-center gap-4">
        <div className="w-72">
          <SliderRow
            label="Throttle"
            value={throttle * 100}
            min={0}
            max={100}
            step={1}
            unit=" %"
            onChange={(v) => setThrottle(v / 100)}
          />
        </div>
        <p className="hidden max-w-xl text-[12.5px] text-[#94a3b8] md:block">
          Drag throttle and watch both control schemes react: the brushed side changes its PWM duty cycle; the brushless
          side changes the 11-bit number inside a digital DShot packet.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div
          className="rounded-lg border p-3"
          style={{ borderColor: 'rgba(245,158,11,0.3)', background: 'rgba(245,158,11,0.03)' }}
        >
          <BrushedDiagram duty={throttle} />
        </div>
        <div
          className="rounded-lg border p-3"
          style={{ borderColor: 'rgba(34,211,238,0.3)', background: 'rgba(34,211,238,0.03)' }}
        >
          <BrushlessDiagram throttle={throttle} />
        </div>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th />
              <th style={{ color: COLORS.amber }}>Brushed + MOSFET</th>
              <th style={{ color: COLORS.cyan }}>Brushless + DShot ESC</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([a, b, c]) => (
              <tr key={a}>
                <td className="text-[#94a3b8]">{a}</td>
                <td>{b}</td>
                <td>{c}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
