import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gamepad2, Save, Trash2, Vibrate } from 'lucide-react';
import type { ControllerProfile, InputDeviceKind, RatesConfig, StickMode, ThrottleMode } from '../types/drone';
import { ControllerEngine } from '../input/controllerEngine';
import type { ControllerSnapshot } from '../input/controllerEngine';
import { deleteControllerProfile, fetchControllerProfiles, saveControllerProfile } from '../api/client';
import { useApp } from '../state/AppContext';
import { COLORS, Panel, Segmented, SliderRow } from '../lib/ui';

/* ───────────────────────── Gamepad SVG ───────────────────────── */

type PadStyle = 'dualsense' | 'xbox';

interface Layout {
  ls: [number, number];
  rs: [number, number];
  dpad: [number, number];
  face: [number, number];
  menuL: [number, number];
  menuR: [number, number];
  home: [number, number];
}

const LAYOUTS: Record<PadStyle, Layout> = {
  dualsense: {
    ls: [168, 208],
    rs: [312, 208],
    dpad: [108, 128],
    face: [372, 128],
    menuL: [150, 92],
    menuR: [330, 92],
    home: [240, 214],
  },
  xbox: {
    ls: [112, 118],
    rs: [296, 204],
    dpad: [184, 204],
    face: [368, 118],
    menuL: [214, 122],
    menuR: [266, 122],
    home: [240, 88],
  },
};

const FACE_LABEL: Record<PadStyle, { glyph: string; color: string }[]> = {
  // index order matches Gamepad API: 0 bottom, 1 right, 2 left, 3 top
  dualsense: [
    { glyph: '✕', color: '#60a5fa' },
    { glyph: '○', color: '#f87171' },
    { glyph: '□', color: '#f472b6' },
    { glyph: '△', color: '#34d399' },
  ],
  xbox: [
    { glyph: 'A', color: '#34d399' },
    { glyph: 'B', color: '#f87171' },
    { glyph: 'X', color: '#60a5fa' },
    { glyph: 'Y', color: '#fbbf24' },
  ],
};

const STICK_R = 30;
const KNOB_TRAVEL = 15;

function GamepadSvg({ style, deadzone }: { style: PadStyle; deadzone: number }) {
  const L = LAYOUTS[style];
  const body =
    style === 'dualsense'
      ? 'M88 70 C60 72 40 130 36 205 C34 252 58 276 86 262 C112 248 124 232 152 232 L328 232 C356 232 368 248 394 262 C422 276 446 252 444 205 C440 130 420 72 392 70 C364 66 346 76 330 76 L150 76 C134 76 116 66 88 70 Z'
      : 'M96 80 C60 82 36 146 30 216 C27 252 50 274 78 258 C104 242 120 232 150 232 L330 232 C360 232 376 242 402 258 C430 274 453 252 450 216 C444 146 420 82 384 80 C360 78 346 90 320 90 L160 90 C134 90 120 78 96 80 Z';
  const face = FACE_LABEL[style];
  const f = L.face;
  const faceXY: [number, number][] = [
    [f[0], f[1] + 27],
    [f[0] + 27, f[1]],
    [f[0] - 27, f[1]],
    [f[0], f[1] - 27],
  ];
  const dp = L.dpad;
  const dpadXY: [number, number][] = [
    [dp[0], dp[1] - 20], // up 12
    [dp[0], dp[1] + 20], // down 13
    [dp[0] - 20, dp[1]], // left 14
    [dp[0] + 20, dp[1]], // right 15
  ];

  return (
    <svg
      viewBox="0 0 480 300"
      className="mx-auto block w-full max-w-[560px]"
      role="img"
      aria-label={`${style === 'dualsense' ? 'DualSense' : 'Xbox'} controller visualiser`}
    >
      {/* triggers (fill height = analog value) */}
      {(['L', 'R'] as const).map((side) => {
        const x = side === 'L' ? 90 : 350;
        return (
          <g key={side}>
            <rect x={x} y={14} width={40} height={42} rx={8} fill="#161e2e" stroke="#475569" />
            <rect data-trig={side} x={x + 2} y={54} width={36} height={0} rx={5} fill="#22d3ee" fillOpacity="0.85" />
            <text x={x + 20} y={10} textAnchor="middle" fontSize="10" fill="#94a3b8">
              {style === 'dualsense' ? (side === 'L' ? 'L2' : 'R2') : side === 'L' ? 'LT' : 'RT'}
            </text>
          </g>
        );
      })}
      {/* bumpers */}
      {(['L', 'R'] as const).map((side) => {
        const x = side === 'L' ? 82 : 342;
        const idx = side === 'L' ? 4 : 5;
        return (
          <g key={side} data-btn={idx} style={{ opacity: 0.55 }}>
            <rect x={x} y={62} width={56} height={14} rx={7} fill="#1f2a3d" stroke="#64748b" />
            <text x={x + 28} y={73} textAnchor="middle" fontSize="9" fill="#cbd5e1">
              {style === 'dualsense' ? (side === 'L' ? 'L1' : 'R1') : side === 'L' ? 'LB' : 'RB'}
            </text>
          </g>
        );
      })}

      <path d={body} fill="#0f1522" stroke="#475569" strokeWidth="2" />
      <path d={body} fill="none" stroke="rgba(34,211,238,0.12)" strokeWidth="6" />

      {style === 'dualsense' && (
        <g data-btn={17} style={{ opacity: 0.55 }}>
          <rect x={196} y={96} width={88} height={46} rx={10} fill="#161e2e" stroke="#64748b" />
          <text x={240} y={123} textAnchor="middle" fontSize="9" fill="#94a3b8">
            TOUCHPAD
          </text>
        </g>
      )}

      {/* D-pad */}
      <g>
        <rect x={dp[0] - 9} y={dp[1] - 28} width={18} height={56} rx={4} fill="#1a2234" stroke="#475569" />
        <rect x={dp[0] - 28} y={dp[1] - 9} width={56} height={18} rx={4} fill="#1a2234" stroke="#475569" />
        {dpadXY.map(([x, y], i) => (
          <circle key={i} data-btn={12 + i} cx={x} cy={y} r={7} fill="#94a3b8" style={{ opacity: 0.55 }} />
        ))}
      </g>

      {/* Face buttons */}
      {faceXY.map(([x, y], i) => (
        <g key={i} data-btn={i} style={{ opacity: 0.6 }}>
          <circle cx={x} cy={y} r={14} fill="#161e2e" stroke={face[i].color} strokeWidth="2" />
          <text x={x} y={y + 5} textAnchor="middle" fontSize="14" fontWeight="700" fill={face[i].color}>
            {face[i].glyph}
          </text>
        </g>
      ))}

      {/* Menu buttons */}
      <g data-btn={8} style={{ opacity: 0.55 }}>
        <rect x={L.menuL[0] - 12} y={L.menuL[1] - 6} width={24} height={12} rx={6} fill="#1f2a3d" stroke="#64748b" />
      </g>
      <g data-btn={9} style={{ opacity: 0.55 }}>
        <rect x={L.menuR[0] - 12} y={L.menuR[1] - 6} width={24} height={12} rx={6} fill="#1f2a3d" stroke="#64748b" />
      </g>
      <g data-btn={16} style={{ opacity: 0.55 }}>
        <circle
          cx={L.home[0]}
          cy={L.home[1]}
          r={style === 'dualsense' ? 8 : 11}
          fill="#1f2a3d"
          stroke={style === 'xbox' ? '#34d399' : '#60a5fa'}
        />
      </g>

      {/* Sticks: ring, deadzone ring, knob */}
      {(['L', 'R'] as const).map((side) => {
        const [cx, cy] = side === 'L' ? L.ls : L.rs;
        return (
          <g key={side}>
            <circle cx={cx} cy={cy} r={STICK_R} fill="#0b111c" stroke="#475569" strokeWidth="2" />
            <circle
              cx={cx}
              cy={cy}
              r={Math.max(2, deadzone * KNOB_TRAVEL * 2.2)}
              fill="rgba(245,158,11,0.14)"
              stroke="rgba(245,158,11,0.55)"
              strokeDasharray="2 2"
            />
            <g data-stick={side} data-cx={cx} data-cy={cy}>
              <circle cx={cx} cy={cy} r={17} fill="#1f2a3d" stroke="#94a3b8" strokeWidth="2" />
              <circle cx={cx} cy={cy} r={8} fill="#0b111c" stroke="#475569" />
            </g>
            <g data-btn={side === 'L' ? 10 : 11} style={{ opacity: 0 }}>
              <circle cx={cx} cy={cy} r={STICK_R + 4} fill="none" stroke="#22d3ee" strokeWidth="3" />
            </g>
          </g>
        );
      })}
    </svg>
  );
}

/* ───────────────────────── Mapping curves ───────────────────────── */

function ThrottleCurve({ mode, hover, live }: { mode: ThrottleMode; hover: number; live: number | null }) {
  const W = 260;
  const H = 150;
  const pad = 22;
  const iw = W - pad * 2;
  const ih = H - pad * 1.6;
  const pts: [number, number][] = [];
  for (let i = 0; i <= 80; i++) {
    const x = mode === 'trigger_assist' ? i / 80 : -1 + (2 * i) / 80;
    let y: number;
    if (mode === 'smart_hover') y = ControllerEngine.mapSmartHoverThrottle(x, hover);
    else if (mode === 'raw_mode2') y = (x + 1) / 2;
    else y = x;
    pts.push([x, y]);
  }
  const sx = (x: number) => pad + (mode === 'trigger_assist' ? x : (x + 1) / 2) * iw;
  const sy = (y: number) => 8 + (1 - y) * ih;
  const path = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join('');
  const liveY =
    live == null
      ? null
      : mode === 'smart_hover'
        ? ControllerEngine.mapSmartHoverThrottle(live, hover)
        : mode === 'raw_mode2'
          ? (live + 1) / 2
          : live;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Throttle mapping curve">
      <rect x={pad} y={8} width={iw} height={ih} fill="rgba(8,11,18,0.5)" stroke="rgba(148,163,184,0.25)" />
      <line
        x1={pad}
        x2={pad + iw}
        y1={sy(hover)}
        y2={sy(hover)}
        stroke="#f59e0b"
        strokeDasharray="4 3"
        strokeOpacity="0.8"
      />
      <text x={pad + iw - 3} y={sy(hover) - 3} textAnchor="end" fontSize="9" fill="#f59e0b">
        hover {(hover * 100).toFixed(0)}%
      </text>
      {mode !== 'trigger_assist' && (
        <line x1={sx(0)} x2={sx(0)} y1={8} y2={8 + ih} stroke="rgba(34,211,238,0.35)" strokeDasharray="3 3" />
      )}
      <path d={path} fill="none" stroke="#22d3ee" strokeWidth="2.4" />
      {live != null && liveY != null && (
        <circle cx={sx(live)} cy={sy(liveY)} r="5" fill="#f1f5f9" stroke="#22d3ee" strokeWidth="2" />
      )}
      <text x={pad} y={H - 4} fontSize="9" fill="#94a3b8">
        {mode === 'trigger_assist' ? 'R2 released' : 'stick down'}
      </text>
      <text x={pad + iw / 2} y={H - 4} textAnchor="middle" fontSize="9" fill="#94a3b8">
        {mode === 'trigger_assist' ? '' : 'centre'}
      </text>
      <text x={pad + iw} y={H - 4} textAnchor="end" fontSize="9" fill="#94a3b8">
        {mode === 'trigger_assist' ? 'R2 full' : 'stick up'}
      </text>
      <text x={4} y={14} fontSize="9" fill="#94a3b8">
        100%
      </text>
      <text x={4} y={8 + ih} fontSize="9" fill="#94a3b8">
        0%
      </text>
    </svg>
  );
}

const THROTTLE_INFO: Record<ThrottleMode, { title: string; blurb: string; best: string }> = {
  smart_hover: {
    title: 'Smart Hover-Center',
    blurb:
      'A spring-centred thumbstick rests at 0, so we map the centre to exactly hover throttle. Push up to climb, pull down to descend — fine control near centre.',
    best: 'PS5 / Xbox thumbsticks — recommended for beginners',
  },
  trigger_assist: {
    title: 'Trigger-Assisted',
    blurb:
      'R2/RT is your throttle (like a car pedal). Hold L2/LT to blend smoothly to hover so you can relax your finger, with a little stick trim.',
    best: 'Smooth, hands-off altitude holds',
  },
  raw_mode2: {
    title: 'Raw Mode 2',
    blurb:
      'Full stick sweep = 0–100% throttle, exactly like a real radio. Centre is 50% which will NOT hover — release the stick and you will drop/climb.',
    best: 'Experts moving to a real transmitter',
  },
};

const STICK_MODES: Record<StickMode, { left: string; right: string }> = {
  1: { left: 'Pitch ↕ · Yaw ↔', right: 'Throttle ↕ · Roll ↔' },
  2: { left: 'Throttle ↕ · Yaw ↔', right: 'Pitch ↕ · Roll ↔' },
  3: { left: 'Pitch ↕ · Roll ↔', right: 'Throttle ↕ · Yaw ↔' },
  4: { left: 'Throttle ↕ · Roll ↔', right: 'Pitch ↕ · Yaw ↔' },
};

function RateCurve({ rates, live }: { rates: RatesConfig; live: [number, number, number] }) {
  const W = 360;
  const H = 220;
  const P = { l: 40, r: 10, t: 10, b: 24 };
  const iw = W - P.l - P.r;
  const ih = H - P.t - P.b;
  const maxRate = Math.max(...rates.max_dps, 100) * 1.05;
  const sx = (s: number) => P.l + ((s + 1) / 2) * iw;
  const sy = (v: number) => P.t + ih / 2 - (v / maxRate) * (ih / 2);
  const colors = ['#22d3ee', '#a78bfa', '#10b981'];
  const names = ['Roll', 'Pitch', 'Yaw'];
  const ticks = [-1, -0.5, 0, 0.5, 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label="Rate curves">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={sx(t)} x2={sx(t)} y1={P.t} y2={P.t + ih} stroke="rgba(148,163,184,0.1)" />
          <text x={sx(t)} y={H - 8} textAnchor="middle" fontSize="9" fill="#94a3b8">
            {t}
          </text>
        </g>
      ))}
      {[-1, -0.5, 0, 0.5, 1].map((t) => (
        <g key={`y${t}`}>
          <line x1={P.l} x2={P.l + iw} y1={sy(t * maxRate)} y2={sy(t * maxRate)} stroke="rgba(148,163,184,0.1)" />
          <text x={P.l - 4} y={sy(t * maxRate) + 3} textAnchor="end" fontSize="9" fill="#94a3b8" className="num">
            {(t * maxRate).toFixed(0)}
          </text>
        </g>
      ))}
      <rect x={P.l} y={P.t} width={iw} height={ih} fill="none" stroke="rgba(148,163,184,0.25)" />
      {[0, 1, 2].map((k) => {
        let d = '';
        for (let i = 0; i <= 60; i++) {
          const s = -1 + (2 * i) / 60;
          const v = ControllerEngine.applyActualRates(s, rates.center_dps[k], rates.max_dps[k], rates.expo[k]);
          d += `${i ? 'L' : 'M'}${sx(s).toFixed(1)},${sy(v).toFixed(1)}`;
        }
        const ls = live[k];
        const lv = ControllerEngine.applyActualRates(ls, rates.center_dps[k], rates.max_dps[k], rates.expo[k]);
        return (
          <g key={k}>
            <path d={d} fill="none" stroke={colors[k]} strokeWidth="2" />
            <circle cx={sx(ls)} cy={sy(lv)} r="4.5" fill={colors[k]} stroke="#080b12" strokeWidth="1.5" />
          </g>
        );
      })}
      {names.map((n, i) => (
        <g key={n} transform={`translate(${P.l + 8 + i * 58} ${P.t + 12})`}>
          <rect width="10" height="3" y="-3" fill={colors[i]} />
          <text x="14" fontSize="10" fill="#cbd5e1">
            {n}
          </text>
        </g>
      ))}
    </svg>
  );
}

/* ───────────────────────── View ───────────────────────── */

interface LiveReadout {
  connected: boolean;
  id: string;
  deviceType: InputDeviceKind;
  nonStandardMapping: boolean;
  axes: number[];
  triggers: [number, number];
  roll: number;
  pitch: number;
  yaw: number;
  throttle: number;
  rawThrottleStick: number;
}

const EMPTY_LIVE: LiveReadout = {
  connected: false,
  id: '',
  deviceType: 'keyboard',
  nonStandardMapping: false,
  axes: [0, 0, 0, 0],
  triggers: [0, 0],
  roll: 0,
  pitch: 0,
  yaw: 0,
  throttle: 0,
  rawThrottleStick: 0,
};

function throttleStickFor(mode: StickMode, snap: ControllerSnapshot): number {
  // +1 = stick pushed up. Axis 1 is left-Y, axis 3 right-Y in the Gamepad API (down = +1).
  const leftY = -(snap.axes[1] ?? 0);
  const rightY = -(snap.axes[3] ?? 0);
  return mode === 1 || mode === 3 ? rightY : leftY;
}

export default function ControllerStudioView() {
  const { drone, ctrlSettings, setCtrlSettings, ratesOverride, setRatesOverride, notify, backend } = useApp();
  const [pad] = useState(() => new ControllerEngine());
  const svgWrap = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<LiveReadout>(EMPTY_LIVE);
  const [previewStyle, setPreviewStyle] = useState<PadStyle>('dualsense');
  const [axisSel, setAxisSel] = useState<0 | 1 | 2>(0);
  const [profiles, setProfiles] = useState<ControllerProfile[]>([]);
  const [profilesOk, setProfilesOk] = useState(true);
  const [profileName, setProfileName] = useState('');
  const hoverTest = ctrlSettings.hoverThrottle;
  const settingsRef = useRef(ctrlSettings);
  settingsRef.current = ctrlSettings;

  const rates: RatesConfig | null = ratesOverride ?? drone?.default_rates ?? null;

  const padStyle: PadStyle = live.connected
    ? live.deviceType === 'xbox'
      ? 'xbox'
      : live.deviceType === 'dualsense'
        ? 'dualsense'
        : previewStyle
    : previewStyle;

  // 60 Hz DOM animation straight from ControllerEngine; React state only at ~15 Hz for numbers.
  useEffect(() => {
    let raf = 0;
    let lastReact = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const snap = pad.poll({ ...settingsRef.current, flightMode: 'angle' }, true);
      const root = svgWrap.current;
      if (root) {
        root.querySelectorAll<SVGGElement>('[data-stick]').forEach((el) => {
          const side = el.dataset.stick;
          const raw = side === 'L' ? [snap.axes[0] ?? 0, snap.axes[1] ?? 0] : [snap.axes[2] ?? 0, snap.axes[3] ?? 0];
          el.setAttribute(
            'transform',
            `translate(${(raw[0] * KNOB_TRAVEL).toFixed(2)} ${(raw[1] * KNOB_TRAVEL).toFixed(2)})`,
          );
        });
        root.querySelectorAll<SVGRectElement>('[data-trig]').forEach((el) => {
          const v = el.dataset.trig === 'L' ? snap.triggers[0] : snap.triggers[1];
          const full = 38;
          el.setAttribute('height', (v * full).toFixed(1));
          el.setAttribute('y', (54 - v * full).toFixed(1));
        });
        root.querySelectorAll<SVGGElement | SVGCircleElement>('[data-btn]').forEach((el) => {
          const idx = Number(el.dataset.btn);
          const on = Boolean(snap.buttons[idx]);
          const stickClick = idx === 10 || idx === 11;
          const s = el as unknown as HTMLElement | SVGElement;
          s.style.opacity = on ? '1' : stickClick ? '0' : '0.55';
          s.style.filter = on ? 'drop-shadow(0 0 6px #22d3ee)' : 'none';
        });
      }
      if (now - lastReact > 66) {
        lastReact = now;
        setLive({
          connected: snap.connected,
          id: snap.id,
          deviceType: snap.deviceType,
          nonStandardMapping: snap.nonStandardMapping,
          axes: snap.axes,
          triggers: snap.triggers,
          roll: snap.control.roll,
          pitch: snap.control.pitch,
          yaw: snap.control.yaw,
          throttle: snap.control.throttle,
          rawThrottleStick: throttleStickFor(settingsRef.current.stickMode, snap),
        });
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [pad]);

  const loadProfiles = useCallback(() => {
    fetchControllerProfiles()
      .then((p) => {
        setProfiles(p);
        setProfilesOk(true);
      })
      .catch(() => setProfilesOk(false));
  }, []);
  useEffect(() => loadProfiles(), [loadProfiles, backend.online]);

  const setRate = (key: 'center_dps' | 'max_dps' | 'expo', v: number) => {
    if (!rates) return;
    const next: [number, number, number] = [...rates[key]];
    next[axisSel] = v;
    setRatesOverride({ ...rates, [key]: next });
  };

  const testRumble = () => {
    const gp = pad.getActiveGamepad() as (Gamepad & { vibrationActuator?: unknown }) | null;
    if (!gp) {
      notify('Connect a controller and press any button first', 'warn');
      return;
    }
    if (!gp.vibrationActuator) {
      notify('This browser/controller combination does not expose haptics', 'warn');
      return;
    }
    pad.triggerRumble(1, 0.7, 450, { rumbleEnabled: true, rumbleStrength: Math.max(0.3, ctrlSettings.rumbleStrength) });
  };

  const saveProfile = async () => {
    if (!rates) return;
    const name = profileName.trim() || `Profile ${profiles.length + 1}`;
    try {
      await saveControllerProfile({
        name,
        device_type: live.connected ? live.deviceType : previewStyle,
        throttle_mode: ctrlSettings.throttleMode,
        stick_mode: ctrlSettings.stickMode,
        deadzone: Math.min(0.25, ctrlSettings.deadzone),
        rumble_enabled: ctrlSettings.rumbleEnabled,
        rumble_strength: ctrlSettings.rumbleStrength,
        invert_pitch: ctrlSettings.invertPitch,
        invert_roll: ctrlSettings.invertRoll,
        invert_yaw: ctrlSettings.invertYaw,
        rates,
      });
      setProfileName('');
      loadProfiles();
      notify(`Profile “${name}” saved`, 'ok');
    } catch {
      notify('Could not save profile — is the backend running?', 'error');
    }
  };

  const applyProfile = (p: ControllerProfile) => {
    setCtrlSettings({
      throttleMode: p.throttle_mode,
      stickMode: p.stick_mode,
      deadzone: p.deadzone,
      rumbleEnabled: p.rumble_enabled,
      rumbleStrength: p.rumble_strength,
      invertPitch: p.invert_pitch,
      invertRoll: p.invert_roll,
      invertYaw: p.invert_yaw,
    });
    setRatesOverride(p.rates);
    notify(`Loaded “${p.name}”`, 'ok');
  };

  const removeProfile = async (id: string) => {
    try {
      await deleteControllerProfile(id);
      loadProfiles();
    } catch {
      notify('Delete failed', 'error');
    }
  };

  const mode = ctrlSettings.throttleMode;
  const liveCurveX = useMemo(() => {
    if (!live.connected) return null;
    return mode === 'trigger_assist' ? live.triggers[1] : live.rawThrottleStick;
  }, [live, mode]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid max-w-[1500px] gap-5 p-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        {/* ── Left column ── */}
        <div className="space-y-5">
          <Panel
            title="Live controller"
            right={
              live.connected ? (
                <span className="badge badge-emerald">
                  <Gamepad2 size={11} />
                  {live.deviceType === 'dualsense' ? 'DualSense' : live.deviceType === 'xbox' ? 'Xbox' : 'Gamepad'}{' '}
                  connected
                </span>
              ) : (
                <Segmented
                  size="sm"
                  value={previewStyle}
                  onChange={setPreviewStyle}
                  options={[
                    { value: 'dualsense' as PadStyle, label: 'PS5 DualSense' },
                    { value: 'xbox' as PadStyle, label: 'Xbox One' },
                  ]}
                />
              )
            }
          >
            <div ref={svgWrap}>
              <GamepadSvg style={padStyle} deadzone={ctrlSettings.deadzone} />
            </div>
            {!live.connected && (
              <div
                className="mt-2 rounded-lg border px-3 py-2 text-center text-[12.5px]"
                style={{ borderColor: 'rgba(245,158,11,0.35)', background: 'rgba(245,158,11,0.06)', color: '#fde68a' }}
              >
                No gamepad detected — connect a PS5/Xbox controller (USB or Bluetooth) and press any button. The
                keyboard works in the meantime.
              </div>
            )}
            {live.connected && live.nonStandardMapping && (
              <div
                className="mt-2 rounded-lg border px-3 py-1.5 text-center text-[12px]"
                style={{ borderColor: 'rgba(245,158,11,0.35)', background: 'rgba(245,158,11,0.06)', color: '#fde68a' }}
              >
                Non-standard gamepad mapping — buttons and axes may not match the diagram. Try a wired connection or
                Chrome/Edge for the standard layout.
              </div>
            )}
            {live.connected && <div className="mt-2 truncate text-center text-[11px] text-[#64748b]">{live.id}</div>}
            <div className="mt-3 grid grid-cols-4 gap-2 text-center">
              {[
                { l: 'Throttle', v: live.throttle * 100, u: '%', c: COLORS.amber },
                { l: 'Roll', v: live.roll * 100, u: '%', c: COLORS.cyan },
                { l: 'Pitch', v: live.pitch * 100, u: '%', c: COLORS.violet },
                { l: 'Yaw', v: live.yaw * 100, u: '%', c: COLORS.emerald },
              ].map((m) => (
                <div
                  key={m.l}
                  className="rounded-lg border px-2 py-1.5"
                  style={{ borderColor: COLORS.line, background: 'rgba(148,163,184,0.05)' }}
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">{m.l}</div>
                  <div className="num mono text-[16px] font-semibold" style={{ color: m.c }}>
                    {m.v.toFixed(0)}
                    {m.u}
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="Throttle mapping">
            <div className="mb-3">
              <Segmented
                value={mode}
                onChange={(m) => setCtrlSettings({ throttleMode: m })}
                options={[
                  { value: 'smart_hover' as ThrottleMode, label: 'Smart Hover' },
                  { value: 'trigger_assist' as ThrottleMode, label: 'Trigger Assist' },
                  { value: 'raw_mode2' as ThrottleMode, label: 'Raw Mode 2' },
                ]}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-[1fr_270px]">
              <div>
                <div className="text-[14px] font-semibold text-[#f1f5f9]">{THROTTLE_INFO[mode].title}</div>
                <p className="mt-1 text-[12.5px] leading-relaxed text-[#cbd5e1]">{THROTTLE_INFO[mode].blurb}</p>
                <div className="mt-2 text-[11.5px] text-[#94a3b8]">Best for: {THROTTLE_INFO[mode].best}</div>
                <div className="mt-3 max-w-xs">
                  <SliderRow
                    label="Hover throttle (preview)"
                    unit=" %"
                    value={hoverTest * 100}
                    min={15}
                    max={80}
                    step={1}
                    onChange={(v) => setCtrlSettings({ hoverThrottle: v / 100 })}
                  />
                </div>
              </div>
              <div>
                <ThrottleCurve mode={mode} hover={hoverTest} live={liveCurveX} />
                <div className="mt-1 text-center text-[10.5px] text-[#64748b]">
                  {live.connected ? 'White dot = your stick, live' : 'Connect a gamepad to see the live dot'}
                </div>
              </div>
            </div>
          </Panel>
        </div>

        {/* ── Right column ── */}
        <div className="space-y-5">
          <Panel title="Stick mode">
            <Segmented
              value={ctrlSettings.stickMode}
              onChange={(m) => setCtrlSettings({ stickMode: m })}
              options={([1, 2, 3, 4] as StickMode[]).map((m) => ({ value: m, label: `Mode ${m}` }))}
            />
            <div className="mt-3 grid grid-cols-2 gap-2">
              {(['left', 'right'] as const).map((side) => (
                <div key={side} className="rounded-lg border p-2.5" style={{ borderColor: COLORS.line }}>
                  <div className="panel-title">{side} stick</div>
                  <div className="mt-0.5 text-[13px] text-[#f1f5f9]">{STICK_MODES[ctrlSettings.stickMode][side]}</div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[12px] text-[#94a3b8]">
              {ctrlSettings.stickMode === 2
                ? 'Mode 2 is the global standard: left = throttle & yaw, right = pitch & roll.'
                : ctrlSettings.stickMode === 1
                  ? 'Mode 1 is common in Japan/parts of Asia: throttle moves to the right stick.'
                  : ctrlSettings.stickMode === 3
                    ? 'Mode 3 mirrors Mode 1 — pitch & roll on the left stick.'
                    : 'Mode 4 mirrors Mode 2 — throttle & roll on the left stick.'}
            </p>
          </Panel>

          <Panel
            title="Betaflight Actual Rates"
            right={
              <Segmented
                size="sm"
                value={axisSel}
                onChange={setAxisSel}
                options={[
                  { value: 0 as const, label: 'Roll' },
                  { value: 1 as const, label: 'Pitch' },
                  { value: 2 as const, label: 'Yaw' },
                ]}
              />
            }
          >
            {rates ? (
              <div className="grid gap-4 md:grid-cols-[1fr_1.2fr]">
                <div className="space-y-3">
                  <SliderRow
                    label="Center rate"
                    unit="°/s"
                    value={rates.center_dps[axisSel]}
                    min={20}
                    max={400}
                    step={5}
                    onChange={(v) => setRate('center_dps', v)}
                  />
                  <SliderRow
                    label="Max rate"
                    unit="°/s"
                    value={rates.max_dps[axisSel]}
                    min={100}
                    max={1000}
                    step={10}
                    onChange={(v) => setRate('max_dps', v)}
                  />
                  <SliderRow
                    label="Expo"
                    digits={2}
                    value={rates.expo[axisSel]}
                    min={0}
                    max={0.9}
                    step={0.01}
                    onChange={(v) => setRate('expo', v)}
                  />
                  {ratesOverride && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRatesOverride(null)}>
                      Reset to {drone?.name.split(' ')[0]} stock rates
                    </button>
                  )}
                </div>
                <RateCurve rates={rates} live={[live.roll, live.pitch, live.yaw]} />
              </div>
            ) : (
              <div className="text-[12.5px] text-[#94a3b8]">Select a drone to edit its rates.</div>
            )}
          </Panel>

          <Panel title="Sticks, deadzone & haptics">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-3">
                <SliderRow
                  label="Stick deadzone"
                  digits={2}
                  value={ctrlSettings.deadzone}
                  min={0}
                  max={0.25}
                  step={0.01}
                  onChange={(v) => setCtrlSettings({ deadzone: v })}
                />
                <div className="space-y-1.5">
                  {(
                    [
                      ['invertRoll', 'Invert roll'],
                      ['invertPitch', 'Invert pitch'],
                      ['invertYaw', 'Invert yaw'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex cursor-pointer items-center gap-2 text-[13px] text-[#e2e8f0]">
                      <input
                        type="checkbox"
                        checked={ctrlSettings[key]}
                        onChange={(e) => setCtrlSettings({ [key]: e.target.checked })}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[#e2e8f0]">
                  <input
                    type="checkbox"
                    checked={ctrlSettings.rumbleEnabled}
                    onChange={(e) => setCtrlSettings({ rumbleEnabled: e.target.checked })}
                  />
                  Haptic rumble on crashes & gates
                </label>
                <SliderRow
                  label="Rumble strength"
                  unit=" %"
                  value={ctrlSettings.rumbleStrength * 100}
                  min={0}
                  max={100}
                  step={5}
                  onChange={(v) => setCtrlSettings({ rumbleStrength: v / 100 })}
                />
                <button type="button" className="btn" onClick={testRumble}>
                  <Vibrate size={14} />
                  Test Haptic Rumble
                </button>
              </div>
            </div>
          </Panel>

          <Panel title="Saved profiles (SQLite)">
            <div className="flex gap-2">
              <input
                type="text"
                className="min-w-0 flex-1"
                placeholder="Profile name (e.g. “DualSense – Smart Hover”)"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
              />
              <button type="button" className="btn btn-primary" onClick={saveProfile}>
                <Save size={13} />
                Save
              </button>
            </div>
            {!profilesOk && (
              <p className="mt-2 text-[12px] text-[#fbbf24]">
                Profiles are stored by the backend — it isn’t reachable right now.
              </p>
            )}
            <ul className="mt-3 space-y-1.5">
              {profiles.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center gap-2 rounded-lg border px-3 py-2"
                  style={{ borderColor: COLORS.line }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[#f1f5f9]">{p.name}</div>
                    <div className="text-[11px] text-[#64748b]">
                      {p.device_type} · mode {p.stick_mode} · {p.throttle_mode.replace('_', ' ')} · dz{' '}
                      {p.deadzone.toFixed(2)}
                    </div>
                  </div>
                  <button type="button" className="btn btn-sm" onClick={() => applyProfile(p)}>
                    Load
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label="Delete profile"
                    onClick={() => void removeProfile(p.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </li>
              ))}
              {profilesOk && profiles.length === 0 && (
                <li className="text-[12px] text-[#64748b]">No profiles yet — tune your sticks, then save them here.</li>
              )}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
