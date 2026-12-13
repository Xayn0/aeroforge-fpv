import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { BookOpen, Check, ExternalLink, Plane, Radio, ShieldAlert, Wrench, Zap } from 'lucide-react';
import type { AxisPID, BatteryChemistry, DroneSpec, PIDConfig } from '../types/drone';
import { useApp } from '../state/AppContext';
import type { ViewId } from '../state/AppContext';
import { LineChart } from '../lib/charts';
import { COLORS, Panel, Segmented, SliderRow, useLocalStorage } from '../lib/ui';

/* ─────────────── 1. Frame × KV × Cells ─────────────── */

interface FrameRow {
  id: string;
  label: string;
  propIn: number;
  vtip: number;
  recommended: number[];
  droneIds: string[];
}

const FRAMES: FrameRow[] = [
  {
    id: 'micro',
    label: '65 mm whoop · 31 mm props',
    propIn: 1.2,
    vtip: 90,
    recommended: [1, 2],
    droneIds: ['nanobuzz_arduino', 'tinywhoop_65'],
  },
  { id: 'cine3', label: '3″ cinewhoop', propIn: 3.0, vtip: 165, recommended: [3, 4], droneIds: ['cinewhoop_3'] },
  { id: 'tooth35', label: '3.5″ toothpick', propIn: 3.5, vtip: 180, recommended: [3, 4], droneIds: ['toothpick_35'] },
  { id: 'five', label: '5″ freestyle', propIn: 5.0, vtip: 190, recommended: [4, 6], droneIds: ['freestyle_5'] },
  { id: 'seven', label: '7″ long range', propIn: 7.0, vtip: 160, recommended: [4, 6], droneIds: ['longrange_7'] },
];
const CELLS = [1, 2, 3, 4, 5, 6];

function optimalKv(f: FrameRow, cells: number): { kv: number; rpm: number } {
  const dM = f.propIn * 0.0254;
  const rpm = (f.vtip / (Math.PI * dM)) * 60;
  const kv = rpm / (cells * 3.7 * 0.8);
  return { kv, rpm };
}

function kvFmt(kv: number): string {
  return kv >= 10000 ? `${(kv / 1000).toFixed(1)}k` : kv.toFixed(0);
}

function MatrixSection() {
  const { drones, setDroneId, setView, requestFlight } = useApp();
  const [sel, setSel] = useState<{ f: string; c: number }>({ f: 'five', c: 6 });
  const frame = FRAMES.find((f) => f.id === sel.f) ?? FRAMES[0];
  const { kv, rpm } = optimalKv(frame, sel.c);
  const linked = frame.droneIds.map((id) => drones.find((d) => d.id === id)).filter((d): d is DroneSpec => !!d);
  const ampsFor1kW = 1000 / (sel.c * 3.7);

  return (
    <Panel title="1 · Frame size × Motor KV × Cell count" bodyClassName="p-4">
      <p className="mb-3 max-w-3xl text-[13px] text-[#cbd5e1]">
        Props must spin near a safe <b>tip speed</b>. Bigger props need fewer RPM, so lower KV. More cells raise
        voltage, so you need <i>lower</i> KV to keep the same RPM — and the same power flows at fewer amps (cooler
        wires, less sag). Click a cell to see the sweet-spot KV.
      </p>
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-1 text-center text-[12.5px]">
            <thead>
              <tr>
                <th className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                  Frame ↓ / Cells →
                </th>
                {CELLS.map((c) => (
                  <th key={c} className="num mono text-[12px] text-[#94a3b8]">
                    {c}S
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {FRAMES.map((f) => (
                <tr key={f.id}>
                  <td className="pr-2 text-left text-[12.5px] text-[#e2e8f0]">{f.label}</td>
                  {CELLS.map((c) => {
                    const o = optimalKv(f, c);
                    const rec = f.recommended.includes(c);
                    const on = sel.f === f.id && sel.c === c;
                    const ours = drones.filter((d) => f.droneIds.includes(d.id) && d.physics.battery_cells === c);
                    return (
                      <td key={c}>
                        <button
                          type="button"
                          onClick={() => setSel({ f: f.id, c })}
                          className="num mono relative h-10 w-full rounded-md border text-[12px] font-semibold transition-colors"
                          style={{
                            borderColor: on ? COLORS.cyan : rec ? 'rgba(16,185,129,0.4)' : COLORS.line,
                            background: on
                              ? 'rgba(34,211,238,0.16)'
                              : rec
                                ? 'rgba(16,185,129,0.09)'
                                : 'rgba(148,163,184,0.03)',
                            color: rec || on ? '#f1f5f9' : '#64748b',
                          }}
                          title={`${f.label} on ${c}S → ≈${o.kv.toFixed(0)} KV`}
                        >
                          {kvFmt(o.kv)}
                          {ours.length > 0 && (
                            <span
                              className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px]"
                              style={{ background: COLORS.amber, color: '#1a1100' }}
                            >
                              ✈
                            </span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex flex-wrap gap-4 text-[11.5px] text-[#94a3b8]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-3 w-3 rounded-sm border"
                style={{ background: 'rgba(16,185,129,0.15)', borderColor: 'rgba(16,185,129,0.5)' }}
              />
              Typical build
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-full" style={{ background: COLORS.amber }} />
              One of our six drones
            </span>
            <span>Values = ideal motor KV (RPM per volt, unloaded)</span>
          </div>
        </div>

        <div
          className="rounded-lg border p-3"
          style={{ borderColor: COLORS.line, background: 'rgba(148,163,184,0.04)' }}
        >
          <div className="text-[13px] font-semibold text-[#f1f5f9]">
            {frame.label} · {sel.c}S
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
            <div>
              <dt className="panel-title">Sweet-spot KV</dt>
              <dd className="num mono text-[18px] font-semibold text-[#22d3ee]">{kv.toFixed(0)}</dd>
            </div>
            <div>
              <dt className="panel-title">Loaded RPM</dt>
              <dd className="num mono text-[18px] font-semibold text-[#f1f5f9]">{(rpm / 1000).toFixed(1)}k</dd>
            </div>
            <div>
              <dt className="panel-title">Tip speed</dt>
              <dd className="num mono text-[14px] text-[#cbd5e1]">{frame.vtip} m/s</dd>
            </div>
            <div>
              <dt className="panel-title">Amps @ 1 kW</dt>
              <dd className="num mono text-[14px] text-[#cbd5e1]">{ampsFor1kW.toFixed(0)} A</dd>
            </div>
          </dl>
          <p className="mt-2 text-[12px] leading-relaxed text-[#94a3b8]">
            {sel.c === 1 && 'Single cell = simplest and safest; limited power, so tiny props at very high KV.'}
            {sel.c >= 2 && sel.c <= 4 && 'Mid-voltage sweet spot: good punch without exotic motors or huge currents.'}
            {sel.c >= 5 &&
              'High voltage: big thrust at modest current — great for heavy 5–7″ builds, but needs capable ESCs and capacitors.'}
          </p>
          <div className="mt-3 space-y-2">
            {linked.map((d) => (
              <div key={d.id} className="rounded-md border p-2" style={{ borderColor: COLORS.line }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[12.5px] font-medium text-[#f1f5f9]">{d.name}</span>
                  <span className="num mono text-[11px] text-[#94a3b8]">
                    {d.physics.battery_cells}S · {d.physics.motor_kv} KV
                  </span>
                </div>
                <div className="mt-1.5 flex gap-1.5">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => requestFlight({ droneId: d.id, label: d.name })}
                  >
                    <Plane size={12} />
                    Fly
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setDroneId(d.id);
                      setView('blueprint');
                    }}
                  >
                    <Wrench size={12} />
                    Blueprint
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  );
}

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

function MotorDriveSection() {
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
      <div className="grid gap-4 lg:grid-cols-2">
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

/* ─────────────── 3. PID tuning visual guide ─────────────── */

interface PidScenario {
  id: string;
  label: string;
  sim: [number, number, number];
  noise: number;
  flight: { p: number; i: number; d: number };
  feel: string;
  fix: string;
  tone: string;
}

const PID_BASE: [number, number, number] = [60, 40, 20];

const PID_SCENARIOS: PidScenario[] = [
  {
    id: 'lowp',
    label: 'Too low P',
    sim: [15, 8, 6],
    noise: 0,
    flight: { p: 0.35, i: 0.5, d: 0.5 },
    tone: COLORS.amber,
    feel: 'Mushy and slow — the quad drifts after you let go of the sticks and wobbles loosely in wind.',
    fix: 'Raise P until it feels locked-in, stop just before it starts to vibrate.',
  },
  {
    id: 'tuned',
    label: 'Tuned',
    sim: PID_BASE,
    noise: 0,
    flight: { p: 1, i: 1, d: 1 },
    tone: COLORS.emerald,
    feel: 'Crisp: snaps to the stick, stops cleanly, holds lines.',
    fix: 'This is the target — fast rise, a few % overshoot, no ringing.',
  },
  {
    id: 'osc',
    label: 'Oscillation (low D)',
    sim: [200, 40, 0],
    noise: 0,
    flight: { p: 2.2, i: 1, d: 0.15 },
    tone: COLORS.rose,
    feel: 'High-frequency shake after flips and punch-outs; you may hear a buzz.',
    fix: 'Add D to damp it, or pull P back. If motors get hot, you went too far.',
  },
  {
    id: 'highd',
    label: 'Too much D',
    sim: [45, 40, 160],
    noise: 0.03,
    flight: { p: 0.9, i: 1, d: 2.6 },
    tone: COLORS.violet,
    feel: 'Sluggish response, hot motors, motor output twitches from amplified gyro noise.',
    fix: 'Lower D and lean on filtering; D amplifies noise.',
  },
  {
    id: 'ibounce',
    label: 'I-term bounce-back',
    sim: [22, 300, 6],
    noise: 0,
    flight: { p: 0.6, i: 3.5, d: 0.5 },
    tone: COLORS.cyan,
    feel: 'After a flip the nose bounces back past level — the I-term wound up while you were rotating.',
    fix: 'Lower I (and relax-mode), or raise P/D so the error never builds up.',
  },
];

function simulatePid(kp: number, ki: number, kd: number, noise: number) {
  const dt = 0.002;
  const tau = 0.025;
  let w = 0;
  let um = 0;
  let integ = 0;
  let prev = 0;
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const t: number[] = [];
  const rate: number[] = [];
  const sp: number[] = [];
  const motor: number[] = [];
  for (let k = 0; k * dt <= 0.6; k++) {
    const time = k * dt;
    const r = time >= 0.05 ? 1 : 0;
    const meas = w + noise * rnd();
    const e = r - meas;
    integ = Math.max(-3, Math.min(3, integ + e * dt));
    const d = -(meas - prev) / dt;
    prev = meas;
    const u = Math.max(-500, Math.min(500, kp * e + ki * integ + kd * d * 0.04));
    um += ((u - um) / tau) * dt;
    w += um * dt;
    t.push(time);
    rate.push(w);
    sp.push(r);
    motor.push(Math.max(-1.5, Math.min(1.5, um / 60)));
  }
  return { t, rate, sp, motor };
}

function scaled(axis: AxisPID, s: { p: number; i: number; d: number }): AxisPID {
  return { p: Math.round(axis.p * s.p), i: Math.round(axis.i * s.i), d: Math.round(axis.d * s.d), ff: axis.ff };
}
function scalePid(base: PIDConfig, s: { p: number; i: number; d: number }): PIDConfig {
  return {
    ...base,
    roll: scaled(base.roll, s),
    pitch: scaled(base.pitch, s),
    yaw: scaled(base.yaw, { p: s.p, i: s.i, d: 1 }),
  };
}

function PidSection() {
  const { drone, requestFlight } = useApp();
  const [id, setId] = useState('tuned');
  const sc = PID_SCENARIOS.find((s) => s.id === id) ?? PID_SCENARIOS[1];
  const data = useMemo(() => simulatePid(sc.sim[0], sc.sim[1], sc.sim[2], sc.noise), [sc]);
  const tuned = useMemo(() => simulatePid(PID_BASE[0], PID_BASE[1], PID_BASE[2], 0), []);
  const fly = (s: { p: number; i: number; d: number }, label: string) => {
    if (!drone) return;
    requestFlight({ label, pid: scalePid(drone.default_pid, s) });
  };
  return (
    <Panel title="3 · PID tuning, felt not formulas" bodyClassName="p-4">
      <p className="mb-3 max-w-3xl text-[13px] text-[#cbd5e1]">
        <b>P</b> pushes toward the target, <b>D</b> brakes so you don’t overshoot, <b>I</b> cleans up slow drift. Pick a
        symptom to see the step response of a roll-rate command (stick snapped at 50 ms) and how it would feel in your
        hands.
      </p>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {PID_SCENARIOS.map((s) => (
          <button
            key={s.id}
            type="button"
            className="chip"
            data-active={id === s.id}
            onClick={() => setId(s.id)}
            style={id === s.id ? { color: s.tone, borderColor: s.tone } : undefined}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <div>
          <LineChart
            height={230}
            xLabel="time (s)"
            yLabel="rate (normalised)"
            yDomain={[-0.1, 1.6]}
            series={[
              { id: 'sp', label: 'Stick command', color: '#64748b', x: data.t, y: data.sp, dashed: true },
              {
                id: 'ref',
                label: 'Tuned reference',
                color: 'rgba(16,185,129,0.55)',
                x: tuned.t,
                y: tuned.rate,
                width: 1.3,
              },
              { id: 'cur', label: sc.label, color: sc.tone, x: data.t, y: data.rate, width: 2.4 },
            ]}
          />
          <LineChart
            height={120}
            xLabel="time (s)"
            yLabel="motor cmd"
            series={[{ id: 'mo', label: 'Motor output', color: sc.tone, x: data.t, y: data.motor, width: 1.2 }]}
          />
        </div>
        <div className="space-y-3">
          <div className="rounded-lg border p-3" style={{ borderColor: COLORS.line }}>
            <div className="panel-title mb-1">What it feels like</div>
            <p className="text-[13px] text-[#e2e8f0]">{sc.feel}</p>
          </div>
          <div className="rounded-lg border p-3" style={{ borderColor: COLORS.line }}>
            <div className="panel-title mb-1">The fix</div>
            <p className="text-[13px] text-[#e2e8f0]">{sc.fix}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-danger"
              disabled={!drone}
              onClick={() => fly(PID_SCENARIOS[2].flight, 'Try Bad PID')}
            >
              <Zap size={13} />
              Try Bad PID
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!drone}
              onClick={() => fly(PID_SCENARIOS[1].flight, 'Try Tuned PID')}
            >
              <Plane size={13} />
              Try Tuned PID
            </button>
            <button type="button" className="btn" disabled={!drone} onClick={() => fly(sc.flight, `Try: ${sc.label}`)}>
              Fly “{sc.label}”
            </button>
          </div>
          <p className="text-[11.5px] text-[#64748b]">
            Launches the Flight Deck with {drone?.name ?? 'your drone'}’s stock gains scaled to match this symptom.
          </p>
        </div>
      </div>
    </Panel>
  );
}

/* ─────────────── 4. Battery calculator ─────────────── */

function BatterySection() {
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
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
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
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border p-3" style={{ borderColor: COLORS.line }}>
              <div className="panel-title mb-1">{chem === 'lipo' ? 'LiPo' : 'Li-Ion'} in one breath</div>
              <p className="text-[12.5px] text-[#cbd5e1]">
                {chem === 'lipo'
                  ? 'High current, low internal resistance, punchy — but fragile, swells when abused, and can ignite if punctured or over-discharged.'
                  : 'About 40 % more energy per gram, perfect for long-range cruising at low current — but high resistance, so it sags hard if you punch.'}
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

/* ─────────────── 5. ELRS + video stack ─────────────── */

function videoKind(d: DroneSpec): 'digital' | 'analog' | 'none' {
  if (d.wiring_edges.some((e) => e.bus_type === 'video_digital')) return 'digital';
  if (d.wiring_edges.some((e) => e.bus_type === 'video_analog')) return 'analog';
  return 'none';
}

function StackSection() {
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
      <div className="grid gap-4 lg:grid-cols-2">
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

/* ─────────────── 6. Resources ─────────────── */

const RESOURCES: { title: string; url: string; blurb: string }[] = [
  {
    title: 'Betaflight Wiki',
    url: 'https://betaflight.com/docs/wiki',
    blurb: 'Official docs: setup, PID tuning, filters, OSD.',
  },
  {
    title: 'Oscar Liang',
    url: 'https://oscarliang.com',
    blurb: 'The most thorough build, tuning and gear guides on the web.',
  },
  {
    title: 'ExpressLRS',
    url: 'https://www.expresslrs.org',
    blurb: 'Official ELRS docs: flashing, binding, packet-rate tables.',
  },
  {
    title: 'Arduino Docs',
    url: 'https://docs.arduino.cc',
    blurb: 'Language reference and board guides for the NanoBuzz DIY.',
  },
  {
    title: 'Joshua Bardwell',
    url: 'https://www.youtube.com/@JoshuaBardwell',
    blurb: 'Deep, honest FPV tutorials — tuning and troubleshooting.',
  },
  {
    title: 'Chris Rosser',
    url: 'https://www.youtube.com/@ChrisRosser',
    blurb: 'Beginner-friendly builds and flight tips.',
  },
];

function ResourcesSection() {
  const { drone } = useApp();
  return (
    <Panel title="6 · Keep learning" bodyClassName="p-4">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {RESOURCES.map((r) => (
          <a
            key={r.url}
            href={r.url}
            target="_blank"
            rel="noopener noreferrer"
            className="card block p-3 transition-colors hover:border-[rgba(34,211,238,0.5)]"
          >
            <div className="flex items-center justify-between text-[13.5px] font-semibold text-[#f1f5f9]">
              {r.title}
              <ExternalLink size={12} className="text-[#64748b]" />
            </div>
            <div className="mt-0.5 text-[12px] text-[#94a3b8]">{r.blurb}</div>
          </a>
        ))}
      </div>
      {drone && drone.resources.length > 0 && (
        <>
          <div className="panel-title mb-2 mt-5">Specific to {drone.name}</div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {drone.resources.map((r) => (
              <a
                key={r.url}
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
                className="card block p-3 hover:border-[rgba(34,211,238,0.5)]"
              >
                <div className="flex items-center justify-between text-[13px] font-semibold text-[#f1f5f9]">
                  {r.title}
                  <span className="badge">{r.kind}</span>
                </div>
                <div className="mt-0.5 text-[12px] text-[#94a3b8]">{r.description}</div>
              </a>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}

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
