import { KNOB_TRAVEL } from './constants';

/* ───────────────────────── Gamepad SVG ───────────────────────── */

export type PadStyle = 'dualsense' | 'xbox';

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

export function GamepadSvg({ style, deadzone }: { style: PadStyle; deadzone: number }) {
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
