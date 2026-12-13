import { useMemo, useState } from 'react';
import { Plane, Zap } from 'lucide-react';
import type { AxisPID, PIDConfig } from '../../types/drone';
import { useApp } from '../../state/AppContext';
import { LineChart } from '../../lib/charts';
import { COLORS, Panel } from '../../lib/ui';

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

export function PidSection() {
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
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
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
