import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import katex from 'katex';
import { Activity, FlaskConical, Plane, RotateCcw, Sigma, Waves } from 'lucide-react';
import type {
  BatteryChemistry,
  BodePlotResult,
  DroneSpec,
  EnvelopeResult,
  PIDConfig,
  StepResponseResult,
  WhatIfResult,
} from '../types/drone';
import { postBode, postEnvelope, postStepResponse, postWhatIf } from '../api/client';
import { useApp } from '../state/AppContext';
import type { PhysicsTab } from '../state/AppContext';
import { LineChart } from '../lib/charts';
import { COLORS, Panel, Segmented, SliderRow, Spinner, fmt } from '../lib/ui';
import BlackboxAnalyzer from './BlackboxAnalyzer';

/* ───────────────────────── Equations ───────────────────────── */

interface VarDef {
  tex: string;
  name: string;
  meaning: string;
  value: (d: DroneSpec) => string;
}

const G0 = 9.80665;
const maxThrustPerMotor = (d: DroneSpec) => d.physics.motor_kt_thrust * d.physics.motor_omega_max ** 2;
const rpm = (w: number) => (w * 60) / (2 * Math.PI);

const VARS: Record<string, VarDef> = {
  m: {
    tex: 'm',
    name: 'Mass',
    meaning: 'All-up weight of the drone (frame + battery + payload).',
    value: (d) => `${(d.physics.mass_kg * 1000).toFixed(0)} g`,
  },
  I: {
    tex: '\\mathbf{I}',
    name: 'Inertia tensor',
    meaning: 'How hard it is to start or stop rotation about each axis (diagonal approximation).',
    value: (d) => `diag(${d.physics.inertia_diag.map((v) => (v * 1e6).toFixed(0)).join(', ')}) ×10⁻⁶ kg·m²`,
  },
  g: {
    tex: '\\mathbf{g}',
    name: 'Gravity',
    meaning: 'World-frame gravity vector, pointing along −Y.',
    value: () => `[0, −${G0}, 0] m/s²`,
  },
  q: {
    tex: '\\mathbf{q}',
    name: 'Attitude quaternion',
    meaning: 'Unit quaternion encoding the drone’s 3D orientation — no gimbal lock.',
    value: () => '‖q‖ = 1 (live in Flight Deck)',
  },
  w: {
    tex: '\\boldsymbol{\\omega}',
    name: 'Body angular velocity',
    meaning: 'Rotation rates about the body X/Y/Z axes — exactly what the gyro measures.',
    value: (d) => `≤ ${Math.max(...d.default_rates.max_dps).toFixed(0)} °/s commanded`,
  },
  Fb: {
    tex: '\\mathbf{F}_b',
    name: 'Body thrust force',
    meaning: 'Sum of all rotor thrusts, acting along the body +Y (up) axis.',
    value: (d) => `up to ${(4 * maxThrustPerMotor(d)).toFixed(1)} N`,
  },
  Fd: {
    tex: '\\mathbf{F}_{drag}',
    name: 'Aerodynamic drag',
    meaning: 'Quadratic air drag opposing velocity relative to the air mass (wind included).',
    value: (d) => `C_D = [${d.physics.drag_coeffs.map((c) => c.toFixed(3)).join(', ')}]`,
  },
  tau: {
    tex: '\\boldsymbol{\\tau}',
    name: 'Net torque',
    meaning: 'Torque from thrust differences (roll/pitch) and motor reaction (yaw).',
    value: (d) => `up to ${(2 * d.physics.arm_lx_m * maxThrustPerMotor(d)).toFixed(3)} N·m (roll)`,
  },
  kT: {
    tex: 'k_T',
    name: 'Thrust coefficient',
    meaning: 'Converts motor angular speed squared into thrust: T = k_T·ω².',
    value: (d) => `${d.physics.motor_kt_thrust.toExponential(2)} N/(rad/s)²`,
  },
  kQ: {
    tex: 'k_Q',
    name: 'Torque coefficient',
    meaning: 'Converts ω² into the reaction torque that spins the airframe in yaw.',
    value: (d) => `${d.physics.motor_kq_torque.toExponential(2)} N·m/(rad/s)²`,
  },
  wi: {
    tex: '\\omega_i',
    name: 'Motor speed',
    meaning: 'Angular speed of rotor i, limited between idle and max.',
    value: (d) => `${rpm(d.physics.motor_omega_idle).toFixed(0)}–${rpm(d.physics.motor_omega_max).toFixed(0)} RPM`,
  },
  T: {
    tex: 'T_i',
    name: 'Rotor thrust',
    meaning: 'Upward force produced by one motor/prop pair.',
    value: (d) => `max ${maxThrustPerMotor(d).toFixed(2)} N each`,
  },
  Q: {
    tex: 'Q_i',
    name: 'Rotor reaction torque',
    meaning: 'Prop drag torque. CW and CCW props cancel it; imbalances yaw the drone.',
    value: (d) => `max ${(d.physics.motor_kq_torque * d.physics.motor_omega_max ** 2 * 1000).toFixed(2)} mN·m`,
  },
  Lx: {
    tex: 'L_x',
    name: 'Half arm (left-right)',
    meaning: 'Lateral distance from the centre to each motor — the roll lever arm.',
    value: (d) => `${(d.physics.arm_lx_m * 1000).toFixed(1)} mm`,
  },
  Lz: {
    tex: 'L_z',
    name: 'Half arm (fore-aft)',
    meaning: 'Longitudinal distance from the centre to each motor — the pitch lever arm.',
    value: (d) => `${(d.physics.arm_lz_m * 1000).toFixed(1)} mm`,
  },
  taum: {
    tex: '\\tau_m',
    name: 'Motor time constant',
    meaning: 'How quickly a motor responds — lag between command and real RPM.',
    value: (d) => `${(d.physics.motor_tau_s * 1000).toFixed(1)} ms`,
  },
  wcmd: {
    tex: '\\omega_{cmd,i}',
    name: 'Commanded speed',
    meaning: 'Target rotor speed produced by the mixer from throttle + PID output.',
    value: () => 'from mixer (live)',
  },
  Kp: {
    tex: 'K_p',
    name: 'Proportional gain',
    meaning: 'Pushes proportionally to the error. Too low = mushy, too high = oscillation.',
    value: (d) => `${d.default_pid.roll.p} (roll)`,
  },
  Ki: {
    tex: 'K_i',
    name: 'Integral gain',
    meaning: 'Removes steady offsets (wind, imbalance) by accumulating error.',
    value: (d) => `${d.default_pid.roll.i} (roll)`,
  },
  Kd: {
    tex: 'K_d',
    name: 'Derivative gain',
    meaning: 'Damps fast changes — the brake that stops overshoot (and amplifies noise).',
    value: (d) => `${d.default_pid.roll.d} (roll)`,
  },
  Kff: {
    tex: 'K_{ff}',
    name: 'Feed-forward gain',
    meaning: 'Reacts to stick movement itself, making the drone feel instant.',
    value: (d) => `${d.default_pid.roll.ff} (roll)`,
  },
  e: {
    tex: 'e',
    name: 'Rate error',
    meaning: 'Setpoint rate minus measured gyro rate.',
    value: () => 'r − gyro (live)',
  },
  r: {
    tex: 'r',
    name: 'Rate setpoint',
    meaning: 'Desired rotation rate from your stick through the rates curve.',
    value: (d) => `±${Math.max(...d.default_rates.max_dps).toFixed(0)} °/s`,
  },
  Ka: {
    tex: 'K_a',
    name: 'Angle-mode gain',
    meaning: 'Outer-loop gain turning attitude error into a rate setpoint (Angle/Horizon).',
    value: (d) => `${d.default_pid.angle_gain} (limit ${d.default_pid.angle_limit_deg}°)`,
  },
  R: {
    tex: 'R',
    name: 'Prop radius',
    meaning: 'Rotor disc radius — sets disc loading and the ground-effect range.',
    value: (d) => `${(d.physics.prop_radius_m * 1000).toFixed(1)} mm`,
  },
  z: {
    tex: 'z',
    name: 'Height above ground',
    meaning: 'Rotor height over the surface. Ground effect fades beyond ≈ 1 rotor diameter.',
    value: () => 'altitude AGL (live)',
  },
  GE: {
    tex: '\\frac{T}{T_\\infty}',
    name: 'Ground-effect ratio',
    meaning: 'Thrust boost near the ground at constant power (scaled by the drone’s ground-effect strength).',
    value: (d) => `strength ×${d.physics.ground_effect_strength.toFixed(2)}`,
  },
  Vt: {
    tex: 'V_{term}',
    name: 'Terminal voltage',
    meaning: 'Pack voltage under load — what the ESCs actually see.',
    value: (d) => `${(d.physics.battery_cells * 4.2).toFixed(1)} V full`,
  },
  N: {
    tex: 'N',
    name: 'Cell count',
    meaning: 'Series cells in the pack (the “S” in 4S/6S).',
    value: (d) => `${d.physics.battery_cells}S ${d.physics.battery_chemistry === 'liion' ? 'Li-Ion' : 'LiPo'}`,
  },
  Vc: {
    tex: 'V_{cell}',
    name: 'Open-circuit cell voltage',
    meaning: 'Per-cell voltage with no load; falls as state-of-charge drops.',
    value: (d) => (d.physics.battery_chemistry === 'liion' ? '4.2 → 3.0 V' : '4.2 → 3.3 V'),
  },
  Rint: {
    tex: 'R_{int}',
    name: 'Internal resistance',
    meaning: 'Pack resistance. Current × resistance = voltage sag when you punch the throttle.',
    value: (d) => `${(d.physics.battery_internal_r_ohm * 1000).toFixed(1)} mΩ`,
  },
  I_a: {
    tex: 'I',
    name: 'Battery current',
    meaning: 'Total current drawn by all four ESCs.',
    value: (d) => `hover ≈ ${hoverCurrentGuess(d)} A`,
  },
  SOC: {
    tex: '\\mathrm{SOC}',
    name: 'State of charge',
    meaning: 'Fraction of the pack’s capacity remaining (1 = full).',
    value: () => '1 → 0 over the flight',
  },
  C: {
    tex: 'C',
    name: 'Pack capacity',
    meaning: 'Charge the battery can deliver.',
    value: (d) => `${d.physics.battery_capacity_mah} mAh`,
  },
};

/** Hover current from the hover thrust: shaft power → electrical power → current through the pack's internal resistance. */
function hoverCurrentGuess(d: DroneSpec): string {
  const p = d.physics;
  if (p.motor_kt_thrust <= 0 || p.motor_efficiency <= 0) return '—';
  const omegaHover = Math.sqrt((p.mass_kg * 9.80665) / (4 * p.motor_kt_thrust));
  const pShaft = 4 * p.motor_kq_torque * omegaHover ** 3;
  const pElec = pShaft / Math.max(0.1, p.motor_efficiency) + 1.0 + 0.55 * p.battery_cells;
  const vOpen = p.battery_cells * 3.85; // mid-pack open-circuit voltage
  const r = Math.max(1e-4, p.battery_internal_r_ohm);
  const disc = vOpen * vOpen - 4 * r * pElec;
  const amps = disc >= 0 ? (vOpen - Math.sqrt(disc)) / (2 * r) : pElec / vOpen;
  return amps.toFixed(1);
}

const V = (k: string) => `\\htmlClass{v-${k}}{${VARS[k].tex}}`;

interface EqDef {
  id: string;
  title: string;
  blurb: string;
  lines: string[];
  vars: string[];
}

export const EQUATIONS: EqDef[] = [
  {
    id: 'newton',
    title: '6-DOF Newton–Euler rigid body',
    blurb: 'Translation follows force; rotation follows torque. These two lines are the whole airframe.',
    lines: [
      `${V('m')}\\,\\dot{\\mathbf{v}} = \\mathbf{R}(${V('q')})\\,${V('Fb')} + ${V('m')}\\,${V('g')} + ${V('Fd')}`,
      `${V('I')}\\,\\dot{${V('w')}} = ${V('tau')} - ${V('w')} \\times \\left(${V('I')}\\,${V('w')}\\right)`,
    ],
    vars: ['m', 'g', 'Fb', 'Fd', 'I', 'w', 'tau', 'q'],
  },
  {
    id: 'quat',
    title: 'Quaternion kinematics',
    blurb: 'Integrates gyro rates into orientation without gimbal lock; renormalised every step.',
    lines: [`\\dot{${V('q')}} = \\tfrac{1}{2}\\,${V('q')} \\otimes \\begin{bmatrix} 0 \\\\ ${V('w')} \\end{bmatrix}`],
    vars: ['q', 'w'],
  },
  {
    id: 'thrust',
    title: 'Thrust, torque & motor lag',
    blurb: 'Thrust scales with RPM². Differential thrust rolls and pitches; differential prop torque yaws.',
    lines: [
      `${V('T')} = ${V('kT')}\\,${V('wi')}^2, \\qquad ${V('Q')} = ${V('kQ')}\\,${V('wi')}^2`,
      `\\tau_x = ${V('Lz')}\\,(T_1 + T_3 - T_0 - T_2), \\quad \\tau_z = ${V('Lx')}\\,(T_0 + T_1 - T_2 - T_3), \\quad \\tau_y = Q_0 + Q_3 - Q_1 - Q_2`,
      `\\dot{${V('wi')}} = \\dfrac{${V('wcmd')} - ${V('wi')}}{${V('taum')}}`,
    ],
    vars: ['kT', 'kQ', 'wi', 'T', 'Q', 'Lx', 'Lz', 'taum', 'wcmd'],
  },
  {
    id: 'pid',
    title: 'Cascaded PID (Betaflight-style)',
    blurb: 'The rate loop is the “feel”. In Angle mode an outer loop converts attitude error to a rate setpoint.',
    lines: [
      `u = ${V('Kp')}\\,${V('e')} + ${V('Ki')}\\!\\int ${V('e')}\\,dt + ${V('Kd')}\\,\\dfrac{d(-\\omega_{gyro})}{dt} + ${V('Kff')}\\,\\dot{${V('r')}}, \\qquad ${V('e')} = ${V('r')} - \\omega_{gyro}`,
      `${V('r')} = \\mathrm{clip}\\!\\left(${V('Ka')}\\,(\\theta_{sp} - \\theta),\\; \\pm r_{max}\\right)`,
    ],
    vars: ['Kp', 'Ki', 'Kd', 'Kff', 'e', 'r', 'Ka'],
  },
  {
    id: 'ge',
    title: 'Ground effect',
    blurb: 'Close to the floor the rotor wash is blocked, so you get free lift — and a floaty feel on take-off.',
    lines: [`${V('GE')} = \\dfrac{1}{1 - \\left(\\dfrac{${V('R')}}{4\\,${V('z')}}\\right)^{2}}`],
    vars: ['GE', 'R', 'z'],
  },
  {
    id: 'battery',
    title: 'Battery voltage sag',
    blurb: 'More current means more drop across the pack’s internal resistance — why punch-outs dim the OSD voltage.',
    lines: [
      `${V('Vt')} = ${V('N')}\\,${V('Vc')}(${V('SOC')}) - ${V('I_a')}\\,${V('Rint')}`,
      `${V('SOC')} = 1 - \\dfrac{\\int ${V('I_a')}\\,dt}{${V('C')}}`,
    ],
    vars: ['Vt', 'N', 'Vc', 'I_a', 'Rint', 'SOC', 'C'],
  },
];

export function renderTex(tex: string): string {
  return katex.renderToString(tex, {
    displayMode: true,
    throwOnError: false,
    strict: 'ignore',
    trust: (ctx) => ctx.command === '\\htmlClass',
  });
}

function renderInline(tex: string): string {
  return katex.renderToString(tex, { displayMode: false, throwOnError: false, strict: 'ignore' });
}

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

function EquationsTab({ drone }: { drone: DroneSpec }) {
  const [active, setActive] = useState<string | null>(null);
  return (
    <div className="grid gap-4 p-5 lg:grid-cols-2">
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

/* ───────────────────────── Tuning & What-If ───────────────────────── */

type Axis = 'roll' | 'pitch' | 'yaw';

interface Mods {
  cells: number;
  capacity: number;
  chem: BatteryChemistry;
  propIn: number;
  payload: number;
  pid: PIDConfig;
}

function baselineMods(d: DroneSpec): Mods {
  return {
    cells: d.physics.battery_cells,
    capacity: d.physics.battery_capacity_mah,
    chem: d.physics.battery_chemistry,
    propIn: Number(((d.physics.prop_radius_m * 2) / 0.0254).toFixed(2)),
    payload: 0,
    pid: structuredClone(d.default_pid),
  };
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'cyan' | 'amber' | 'emerald' | 'rose';
}) {
  const color = tone ? COLORS[tone] : COLORS.ink;
  return (
    <div
      className="rounded-lg border px-2.5 py-1.5"
      style={{ borderColor: COLORS.line, background: 'rgba(148,163,184,0.05)' }}
    >
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">{label}</div>
      <div className="num mono text-[15px] font-semibold" style={{ color }}>
        {value}
      </div>
    </div>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

function TuningTab({ drone }: { drone: DroneSpec }) {
  const { requestFlight, notify } = useApp();
  const [axis, setAxis] = useState<Axis>('roll');
  const [mods, setMods] = useState<Mods>(() => baselineMods(drone));
  const base = useMemo(() => baselineMods(drone), [drone]);

  useEffect(() => setMods(baselineMods(drone)), [drone]);

  const dMods = useDebounced(mods, 320);
  const [step, setStep] = useState<StepResponseResult | null>(null);
  const [bode, setBode] = useState<BodePlotResult | null>(null);
  const [whatIf, setWhatIf] = useState<WhatIfResult | null>(null);
  const [payloadEnv, setPayloadEnv] = useState<EnvelopeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);
  const [showTerms, setShowTerms] = useState(false);

  useEffect(() => {
    const id = ++reqRef.current;
    setBusy(true);
    const pid = dMods.pid;
    const diff = <T,>(a: T, b: T): T | null => (a === b ? null : a);
    Promise.all([
      postStepResponse({ drone_id: drone.id, axis, pid }),
      postBode({ drone_id: drone.id, axis, pid }),
      postWhatIf({
        drone_id: drone.id,
        battery_cells: diff(dMods.cells, base.cells),
        battery_capacity_mah: diff(dMods.capacity, base.capacity),
        battery_chemistry: diff(dMods.chem, base.chem),
        prop_diameter_in: diff(dMods.propIn, base.propIn),
        payload_g: dMods.payload,
        pid,
      }),
      postEnvelope({ drone_id: drone.id, payload_g: dMods.payload }),
    ])
      .then(([s, b, w, e]) => {
        if (id !== reqRef.current) return;
        setStep(s);
        setBode(b);
        setWhatIf(w);
        setPayloadEnv(e);
        setError(null);
      })
      .catch((err: unknown) => {
        if (id !== reqRef.current) return;
        setError(err instanceof Error ? err.message : 'Analysis request failed');
      })
      .finally(() => {
        if (id === reqRef.current) setBusy(false);
      });
  }, [drone.id, axis, dMods, base]);

  const setPid = useCallback(
    (k: 'p' | 'i' | 'd' | 'ff', v: number) =>
      setMods((m) => ({ ...m, pid: { ...m.pid, [axis]: { ...m.pid[axis], [k]: v } } })),
    [axis],
  );
  const g = mods.pid[axis];
  const gBase = base.pid[axis];
  const dirty = JSON.stringify(mods) !== JSON.stringify(base);

  const apply = () => {
    // Only hardware what-ifs need the local solver's physics override; PID / payload-only edits
    // leave `physics` undefined so the user's chosen solver (Python or local) stays in charge.
    const hardwareChanged =
      mods.cells !== base.cells ||
      mods.capacity !== base.capacity ||
      mods.chem !== base.chem ||
      mods.propIn !== base.propIn;
    requestFlight({
      label: 'What-If config',
      pid: mods.pid,
      payload_g: mods.payload,
      physics: hardwareChanged ? whatIf?.modified_physics : undefined,
    });
    notify('Loaded your what-if build into the Flight Deck', 'ok');
  };

  const sagMax = (r: EnvelopeResult | undefined) => (r ? Math.min(...r.voltage_sag_sweep) : null);

  return (
    <div className="grid gap-4 p-5 xl:grid-cols-[340px_1fr]">
      <div className="space-y-4">
        <Panel
          title="Airframe & power what-if"
          right={
            dirty && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMods(base)}>
                <RotateCcw size={12} />
                Reset
              </button>
            )
          }
        >
          <div className="space-y-4">
            <div>
              <div className="mb-1 text-[12px] text-[#94a3b8]">Battery cells</div>
              <Segmented
                size="sm"
                value={mods.cells}
                onChange={(v) => setMods((m) => ({ ...m, cells: v }))}
                options={[1, 2, 3, 4, 5, 6].map((c) => ({ value: c, label: `${c}S` }))}
              />
            </div>
            <div>
              <div className="mb-1 text-[12px] text-[#94a3b8]">Chemistry</div>
              <Segmented
                size="sm"
                value={mods.chem}
                onChange={(v) => setMods((m) => ({ ...m, chem: v }))}
                options={[
                  { value: 'lipo' as BatteryChemistry, label: 'LiPo' },
                  { value: 'liion' as BatteryChemistry, label: 'Li-Ion' },
                ]}
              />
            </div>
            <SliderRow
              label="Capacity"
              unit=" mAh"
              value={mods.capacity}
              min={150}
              max={6000}
              step={50}
              onChange={(v) => setMods((m) => ({ ...m, capacity: v }))}
            />
            <SliderRow
              label="Prop diameter"
              unit="″"
              digits={2}
              value={mods.propIn}
              min={Math.max(1, Number((base.propIn * 0.6).toFixed(1)))}
              max={Number((base.propIn * 1.5).toFixed(1))}
              step={0.05}
              onChange={(v) => setMods((m) => ({ ...m, propIn: v }))}
            />
            <SliderRow
              label="Payload"
              unit=" g"
              value={mods.payload}
              min={0}
              max={500}
              step={5}
              onChange={(v) => setMods((m) => ({ ...m, payload: v }))}
            />
          </div>
        </Panel>

        <Panel
          title="PID gains"
          right={
            <Segmented
              size="sm"
              value={axis}
              onChange={setAxis}
              options={[
                { value: 'roll' as Axis, label: 'Roll' },
                { value: 'pitch' as Axis, label: 'Pitch' },
                { value: 'yaw' as Axis, label: 'Yaw' },
              ]}
            />
          }
        >
          <div className="space-y-3">
            <SliderRow
              label={`P  (stock ${gBase.p})`}
              value={g.p}
              min={0}
              max={Math.max(150, gBase.p * 2.5)}
              step={1}
              onChange={(v) => setPid('p', v)}
            />
            <SliderRow
              label={`I  (stock ${gBase.i})`}
              value={g.i}
              min={0}
              max={Math.max(150, gBase.i * 2.5)}
              step={1}
              onChange={(v) => setPid('i', v)}
            />
            <SliderRow
              label={`D  (stock ${gBase.d})`}
              value={g.d}
              min={0}
              max={Math.max(100, gBase.d * 2.5)}
              step={1}
              onChange={(v) => setPid('d', v)}
            />
            <SliderRow
              label={`FF (stock ${gBase.ff})`}
              value={g.ff}
              min={0}
              max={Math.max(250, gBase.ff * 2.5)}
              step={1}
              onChange={(v) => setPid('ff', v)}
            />
          </div>
        </Panel>

        <button type="button" className="btn btn-primary w-full" style={{ height: 38 }} onClick={apply}>
          <Plane size={15} />
          Apply & Test in 3D Flight Deck
        </button>
        {whatIf && whatIf.warnings.length > 0 && (
          <div className="space-y-1.5">
            {whatIf.warnings.map((w, i) => (
              <div
                key={i}
                className="rounded-lg border px-3 py-2 text-[12px]"
                style={{ borderColor: 'rgba(245,158,11,0.4)', background: 'rgba(245,158,11,0.07)', color: '#fde68a' }}
              >
                {w}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="min-w-0 space-y-4">
        <div className="flex items-center gap-3 text-[12px] text-[#94a3b8]">
          {busy && <Spinner label="Solving…" />}
          {error && (
            <span className="text-[#fda4af]">
              Analysis unavailable: {error}. Start the backend to run the NumPy solvers.
            </span>
          )}
        </div>

        {whatIf && (
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Metric
              label="Thrust : weight"
              value={`${whatIf.modified.twr.toFixed(2)} : 1`}
              tone={whatIf.delta_twr >= 0 ? 'emerald' : 'rose'}
            />
            <Metric
              label="Δ TWR"
              value={`${whatIf.delta_twr >= 0 ? '+' : ''}${whatIf.delta_twr.toFixed(2)}`}
              tone={whatIf.delta_twr >= 0 ? 'emerald' : 'rose'}
            />
            <Metric
              label="Ideal hover endurance"
              value={`${whatIf.modified.est_flight_time_min.toFixed(1)} min`}
              tone="cyan"
            />
            <Metric
              label="Δ Hover endurance"
              value={`${whatIf.delta_flight_time_min >= 0 ? '+' : ''}${whatIf.delta_flight_time_min.toFixed(1)} min`}
              tone={whatIf.delta_flight_time_min >= 0 ? 'emerald' : 'rose'}
            />
            <Metric label="Hover throttle" value={`${(whatIf.modified.hover_throttle * 100).toFixed(0)} %`} />
            <Metric label="Hover current" value={`${whatIf.modified.hover_current_a.toFixed(1)} A`} />
            <Metric label="Hover power" value={`${whatIf.modified.hover_power_w.toFixed(0)} W`} />
            <Metric label="Total mass" value={`${(whatIf.modified.total_mass_kg * 1000).toFixed(0)} g`} />
          </div>
        )}

        <Panel
          title={`Closed-loop step response · ${axis}`}
          right={
            <label className="inline-flex items-center gap-1.5 text-[12px] text-[#94a3b8]">
              <input type="checkbox" checked={showTerms} onChange={(e) => setShowTerms(e.target.checked)} />P / I / D
              terms
            </label>
          }
        >
          {step ? (
            <>
              <div className="mb-3 flex flex-wrap gap-2">
                <Metric label="Rise time" value={`${step.rise_time_ms.toFixed(0)} ms`} tone="cyan" />
                <Metric
                  label="Overshoot"
                  value={`${step.overshoot_pct.toFixed(1)} %`}
                  tone={step.overshoot_pct > 15 ? 'rose' : step.overshoot_pct > 8 ? 'amber' : 'emerald'}
                />
                <Metric label="Settling time" value={`${step.settling_time_ms.toFixed(0)} ms`} tone="amber" />
                <Metric label="Steady-state err" value={`${step.steady_state_error_pct.toFixed(1)} %`} />
              </div>
              <LineChart
                height={240}
                xLabel="time (s)"
                yLabel="rate (°/s)"
                series={[
                  {
                    id: 'sp',
                    label: 'Setpoint',
                    color: COLORS.amber,
                    x: step.time_s,
                    y: step.setpoint_dps,
                    dashed: true,
                  },
                  {
                    id: 'resp',
                    label: 'Gyro response',
                    color: COLORS.cyan,
                    x: step.time_s,
                    y: step.response_dps,
                    width: 2.2,
                  },
                  ...(showTerms
                    ? [
                        { id: 'p', label: 'P term', color: '#f43f5e', x: step.time_s, y: step.p_term, width: 1.2 },
                        { id: 'i', label: 'I term', color: '#10b981', x: step.time_s, y: step.i_term, width: 1.2 },
                        { id: 'd', label: 'D term', color: '#a78bfa', x: step.time_s, y: step.d_term, width: 1.2 },
                      ]
                    : []),
                ]}
              />
            </>
          ) : (
            <div className="py-10 text-center text-[12.5px] text-[#64748b]">
              {busy ? 'Solving…' : 'Waiting for analysis'}
            </div>
          )}
        </Panel>

        <Panel title={`Bode plot · ${axis} rate loop`}>
          {bode ? (
            <>
              <div className="mb-3 flex flex-wrap gap-2">
                <Metric
                  label="Gain margin"
                  value={fmt(bode.gain_margin_db, 1, ' dB')}
                  tone={bode.gain_margin_db != null && bode.gain_margin_db < 6 ? 'rose' : 'emerald'}
                />
                <Metric
                  label="Phase margin"
                  value={fmt(bode.phase_margin_deg, 1, '°')}
                  tone={bode.phase_margin_deg != null && bode.phase_margin_deg < 40 ? 'rose' : 'emerald'}
                />
                <Metric label="Crossover" value={fmt(bode.crossover_hz, 1, ' Hz')} tone="cyan" />
                <Metric label="Bandwidth" value={fmt(bode.bandwidth_hz, 1, ' Hz')} />
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                <LineChart
                  height={210}
                  xLog
                  xLabel="frequency (Hz)"
                  yLabel="magnitude (dB)"
                  hMarkers={[{ value: 0, label: '0 dB', color: '#f59e0b' }]}
                  vMarkers={
                    bode.crossover_hz ? [{ value: bode.crossover_hz, label: `${bode.crossover_hz.toFixed(1)} Hz` }] : []
                  }
                  series={[
                    { id: 'mag', label: 'Magnitude', color: COLORS.cyan, x: bode.freq_hz, y: bode.mag_db, width: 2 },
                  ]}
                />
                <LineChart
                  height={210}
                  xLog
                  xLabel="frequency (Hz)"
                  yLabel="phase (°)"
                  hMarkers={[{ value: -180, label: '−180°', color: '#f43f5e' }]}
                  vMarkers={bode.crossover_hz ? [{ value: bode.crossover_hz, label: '' }] : []}
                  series={[
                    { id: 'ph', label: 'Phase', color: COLORS.violet, x: bode.freq_hz, y: bode.phase_deg, width: 2 },
                  ]}
                />
              </div>
            </>
          ) : (
            <div className="py-10 text-center text-[12.5px] text-[#64748b]">
              {busy ? 'Solving…' : 'Waiting for analysis'}
            </div>
          )}
        </Panel>

        <Panel title="Hover endurance & voltage sag">
          {whatIf ? (
            <>
              <div className="mb-3 flex flex-wrap gap-2">
                <Metric label="Typical mixed flight" value={`${drone.physics.est_flight_time_min.toFixed(1)} min`} />
                <Metric
                  label="Ideal hover endurance · baseline"
                  value={`${whatIf.baseline.est_flight_time_min.toFixed(1)} min`}
                />
                <Metric
                  label="Ideal hover endurance · modified"
                  value={`${whatIf.modified.est_flight_time_min.toFixed(1)} min`}
                  tone="cyan"
                />
                <Metric label="Min pack V (hover)" value={fmt(sagMax(whatIf.modified), 2, ' V')} tone="amber" />
                <Metric label="Disc loading" value={`${whatIf.modified.disc_loading_g_cm2.toFixed(2)} g/cm²`} />
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                <LineChart
                  height={210}
                  xLabel="discharged (%)"
                  yLabel="pack voltage (V)"
                  series={[
                    {
                      id: 'b',
                      label: 'Baseline',
                      color: '#64748b',
                      x: whatIf.baseline.soc_pct_sweep.map((s) => 100 - s),
                      y: whatIf.baseline.voltage_sag_sweep,
                      dashed: true,
                    },
                    {
                      id: 'm',
                      label: 'Your build',
                      color: COLORS.amber,
                      x: whatIf.modified.soc_pct_sweep.map((s) => 100 - s),
                      y: whatIf.modified.voltage_sag_sweep,
                      width: 2.2,
                    },
                  ]}
                />
                <LineChart
                  height={210}
                  xLabel="throttle"
                  yLabel="thrust (N) / current (A)"
                  series={[
                    {
                      id: 'tb',
                      label: 'Thrust · baseline',
                      color: '#64748b',
                      x: whatIf.baseline.throttle_sweep,
                      y: whatIf.baseline.thrust_n_sweep,
                      dashed: true,
                    },
                    {
                      id: 'tm',
                      label: 'Thrust · yours',
                      color: COLORS.cyan,
                      x: whatIf.modified.throttle_sweep,
                      y: whatIf.modified.thrust_n_sweep,
                      width: 2.2,
                    },
                    {
                      id: 'cm',
                      label: 'Current · yours',
                      color: COLORS.rose,
                      x: whatIf.modified.throttle_sweep,
                      y: whatIf.modified.current_a_sweep,
                      width: 1.6,
                    },
                  ]}
                />
              </div>
              {payloadEnv && (
                <div className="mt-3">
                  <LineChart
                    height={190}
                    xLabel="payload (g)"
                    yLabel="hover time (min)"
                    series={[
                      {
                        id: 'pl',
                        label: 'Hover time vs payload',
                        color: COLORS.emerald,
                        x: payloadEnv.payload_g_sweep,
                        y: payloadEnv.flight_time_min_sweep,
                        width: 2.2,
                        fill: true,
                      },
                    ]}
                  />
                </div>
              )}
            </>
          ) : (
            <div className="py-10 text-center text-[12.5px] text-[#64748b]">
              {busy ? 'Solving…' : 'Waiting for analysis'}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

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
            <div className="text-[12px] text-[#94a3b8]">Real equations, real solvers, your drone.</div>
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
