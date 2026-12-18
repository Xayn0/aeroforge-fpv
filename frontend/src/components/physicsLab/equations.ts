import katex from 'katex';
import type { DroneSpec } from '../../types/drone';

/* ───────────────────────── Equations ───────────────────────── */

export interface VarDef {
  tex: string;
  name: string;
  meaning: string;
  value: (d: DroneSpec) => string;
}

const G0 = 9.80665;
const maxThrustPerMotor = (d: DroneSpec) => d.physics.motor_kt_thrust * d.physics.motor_omega_max ** 2;
const rpm = (w: number) => (w * 60) / (2 * Math.PI);

export const VARS: Record<string, VarDef> = {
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

export interface EqDef {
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
      `\\tau_x = ${V('Lz')}\\,(T_1 + T_3 - T_0 - T_2), \\qquad \\tau_z = ${V('Lx')}\\,(T_0 + T_1 - T_2 - T_3)`,
      `\\tau_y = Q_0 + Q_3 - Q_1 - Q_2`,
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

export function renderInline(tex: string): string {
  return katex.renderToString(tex, { displayMode: false, throwOnError: false, strict: 'ignore' });
}
