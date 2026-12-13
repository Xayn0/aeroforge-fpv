import { memo } from 'react';
import type {
  CameraMode,
  ControlInput,
  GateSpec,
  InputDeviceKind,
  OsdStyle,
  SimState,
  StickMode,
  ThrottleMode,
} from '../types/drone';
import { ACADEMY_MISSIONS } from '../sim/gameManager';
import type { GameHUDState } from '../sim/gameManager';
import type { SolverKind } from '../state/AppContext';
import { Horizon } from './hud/Horizon';
import { legendFor, sticksFor } from './hud/inputHints';
import { StickBox } from './hud/Sticks';

export interface HudData {
  state: SimState;
  game: GameHUDState;
  control: ControlInput;
  stickMode: StickMode;
  throttleMode: ThrottleMode;
  hoverThrottle: number;
  deviceKind: InputDeviceKind;
  deviceConnected: boolean;
  rttMs: number | null;
  solver: SolverKind;
  recording: { active: boolean; samples: number };
  nextGate: GateSpec | null;
  medals: Record<string, number> | null;
  cells: number;
  chemistry: 'lipo' | 'liion';
  capacityMah: number;
  cameraMode: CameraMode;
  fps: number;
}

const MEDAL_COLORS: Record<string, string> = {
  bronze: '#cd7f32',
  silver: '#cbd5e1',
  gold: '#fbbf24',
  ace: '#22d3ee',
  none: '#64748b',
};

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec.toFixed(2).padStart(5, '0')}`;
}

function wrap180(a: number): number {
  let x = a % 360;
  if (x > 180) x -= 360;
  if (x < -180) x += 360;
  return x;
}

/* ───────────── Main ───────────── */

function FpvHudInner({ data, style, missionId }: { data: HudData | null; style: OsdStyle; missionId: string | null }) {
  if (!data) return null;
  const { state: s, game, control } = data;
  const analog = style === 'analog';
  const minimal = style === 'minimal';
  const cls = analog ? 'osd-analog' : 'osd-digital';
  const accent = analog ? '#d9ffe0' : '#22d3ee';

  const roll = s.euler_deg[0];
  const pitch = s.euler_deg[1];
  const yaw = s.euler_deg[2];
  const heading = ((yaw % 360) + 360) % 360;

  const cellWarn = data.chemistry === 'lipo' ? 3.45 : 3.2;
  const cellCrit = data.chemistry === 'lipo' ? 3.3 : 3.0;
  const cellColor =
    s.battery_cell_voltage < cellCrit
      ? '#f43f5e'
      : s.battery_cell_voltage < cellWarn
        ? '#f59e0b'
        : analog
          ? '#d9ffe0'
          : '#f1f5f9';
  const sagging = s.battery_cell_voltage < cellWarn && s.current_a > 3;
  const mahFrac = Math.min(1, s.mah_used / Math.max(1, data.capacityMah));

  const kmh = s.speed_ms * 3.6;

  // Directional pointer to next gate (relative to current heading)
  let gateRel: number | null = null;
  let gateDist = 0;
  let gateDy = 0;
  if (data.nextGate) {
    const dx = data.nextGate.position[0] - s.position[0];
    const dz = data.nextGate.position[2] - s.position[2];
    gateDy = data.nextGate.position[1] - s.position[1];
    gateDist = Math.hypot(dx, dz, gateDy);
    const bearing = (Math.atan2(dx, -dz) * 180) / Math.PI;
    gateRel = wrap180(bearing - yaw);
  }

  const mission = missionId ? (ACADEMY_MISSIONS.find((m) => m.id === missionId) ?? null) : null;
  const showRace = game.mode === 'time_trial' && data.nextGate != null;
  const sticks = sticksFor(data.stickMode, control, s.armed ? control.throttle : 0);
  const legend = legendFor(data.deviceKind);

  const motorLayout: [number, string][] = [
    [3, 'FL'],
    [1, 'FR'],
    [2, 'RL'],
    [0, 'RR'],
  ];

  return (
    <div className={`pointer-events-none absolute inset-0 select-none ${cls} num`} aria-hidden>
      {s.crashed && <div className="crash-flash absolute inset-0" />}

      <Horizon roll={roll} pitch={pitch} style={style} />

      {/* Top-center: heading + race HUD */}
      <div className="absolute left-1/2 top-3 flex -translate-x-1/2 flex-col items-center gap-1.5">
        <div
          className="mono rounded px-2 py-0.5 text-[12px] font-semibold"
          style={{ background: analog ? 'transparent' : 'rgba(8,11,18,0.55)', color: accent }}
        >
          HDG {heading.toFixed(0).padStart(3, '0')}°
        </div>
        {showRace && (
          <div className="flex flex-col items-center gap-1">
            <div
              className="flex items-center gap-4 rounded-lg px-4 py-1.5"
              style={{
                background: analog ? 'transparent' : 'rgba(8,11,18,0.62)',
                border: analog ? 'none' : '1px solid rgba(148,163,184,0.25)',
              }}
            >
              <div className="text-center">
                <div className="text-[9.5px] uppercase tracking-widest text-[#94a3b8]">Gate</div>
                <div className="mono text-[17px] font-semibold">
                  {game.lapActive ? game.activeGateIndex : 0}
                  <span className="text-[#64748b]">
                    {' '}
                    / {game.totalGates - 1 > 0 ? game.totalGates - 1 : game.totalGates}
                  </span>
                </div>
              </div>
              <div className="text-center">
                <div className="text-[9.5px] uppercase tracking-widest text-[#94a3b8]">Lap</div>
                <div
                  className="mono text-[26px] font-semibold leading-none"
                  style={{ color: game.lapActive ? '#f59e0b' : '#f1f5f9' }}
                >
                  {fmtTime(game.lapElapsedS)}
                </div>
              </div>
              <div className="text-center">
                <div className="text-[9.5px] uppercase tracking-widest text-[#94a3b8]">Best</div>
                <div className="mono text-[15px] font-semibold text-[#10b981]">
                  {game.bestLapS != null ? fmtTime(game.bestLapS) : '—'}
                </div>
              </div>
              {game.lastLapS != null && (
                <div className="text-center">
                  <div className="text-[9.5px] uppercase tracking-widest text-[#94a3b8]">Last</div>
                  <div className="mono text-[15px] font-semibold" style={{ color: MEDAL_COLORS[game.lastMedal] }}>
                    {fmtTime(game.lastLapS)}
                  </div>
                </div>
              )}
            </div>
            {data.medals && (
              <div className="flex gap-1.5">
                {(['bronze', 'silver', 'gold', 'ace'] as const).map((m) => {
                  const t = data.medals?.[m];
                  if (t == null) return null;
                  const hit = game.bestLapS != null && game.bestLapS <= t;
                  return (
                    <span
                      key={m}
                      className="mono rounded px-1.5 py-0.5 text-[10.5px] font-semibold"
                      style={{
                        background: 'rgba(8,11,18,0.6)',
                        color: MEDAL_COLORS[m],
                        border: `1px solid ${hit ? MEDAL_COLORS[m] : 'rgba(148,163,184,0.2)'}`,
                        opacity: hit ? 1 : 0.8,
                      }}
                    >
                      {m === 'ace' ? 'ACE' : m.slice(0, 1).toUpperCase() + m.slice(1)} {t.toFixed(1)}s{hit ? ' ✓' : ''}
                    </span>
                  );
                })}
              </div>
            )}
            {gateRel != null && (
              <div
                className="flex items-center gap-2 rounded-full px-3 py-1"
                style={{ background: analog ? 'transparent' : 'rgba(8,11,18,0.55)' }}
              >
                <svg viewBox="-20 -20 40 40" className="h-9 w-9">
                  <circle r="17" fill="none" stroke="rgba(148,163,184,0.35)" />
                  <g transform={`rotate(${gateRel})`}>
                    <path d="M0 -15 L8 8 L0 3 L-8 8 Z" fill={Math.abs(gateRel) < 12 ? '#10b981' : '#f59e0b'} />
                  </g>
                </svg>
                <div className="mono text-[12px] leading-tight">
                  <div>{gateDist.toFixed(0)} m</div>
                  <div className="text-[#94a3b8]">
                    {gateDy >= 0 ? '▲' : '▼'} {Math.abs(gateDy).toFixed(1)} m
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Left column: battery + motors */}
      {!minimal && (
        <div className="absolute left-3 top-3 flex flex-col gap-2">
          <div
            className="rounded-lg px-3 py-2"
            style={{
              background: analog ? 'transparent' : 'rgba(8,11,18,0.55)',
              border: analog ? 'none' : '1px solid rgba(148,163,184,0.2)',
            }}
          >
            <div className="flex items-baseline gap-2">
              <span className="mono text-[22px] font-semibold" style={{ color: cellColor }}>
                {s.battery_cell_voltage.toFixed(2)}
              </span>
              <span className="text-[11px] text-[#94a3b8]">V / cell</span>
              {sagging && <span className="badge badge-amber pulse">SAG</span>}
            </div>
            <div className="mono text-[11.5px] text-[#cbd5e1]">
              {s.battery_voltage.toFixed(1)} V · {data.cells}S · {s.current_a.toFixed(1)} A · {s.power_w.toFixed(0)} W
            </div>
            <div
              className="mt-1.5 h-1.5 w-40 overflow-hidden rounded-full"
              style={{ background: 'rgba(148,163,184,0.25)' }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${(1 - mahFrac) * 100}%`,
                  background: mahFrac > 0.8 ? '#f43f5e' : mahFrac > 0.6 ? '#f59e0b' : '#10b981',
                }}
              />
            </div>
            <div className="mono mt-0.5 text-[10.5px] text-[#94a3b8]">
              {s.mah_used.toFixed(0)} / {data.capacityMah.toFixed(0)} mAh
            </div>
          </div>
          <div
            className="hidden w-[118px] rounded-lg p-2 sm:block"
            style={{
              background: analog ? 'transparent' : 'rgba(8,11,18,0.55)',
              border: analog ? 'none' : '1px solid rgba(148,163,184,0.2)',
            }}
          >
            <div className="mb-1 text-[9.5px] uppercase tracking-widest text-[#94a3b8]">Motors</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              {motorLayout.map(([i, name]) => {
                const v = Math.max(0, Math.min(1, s.motor_norm[i]));
                return (
                  <div key={name} className="flex items-center gap-1.5">
                    <div
                      className="relative h-[34px] w-2.5 overflow-hidden rounded-sm"
                      style={{ background: 'rgba(148,163,184,0.22)' }}
                    >
                      <div
                        className="absolute bottom-0 w-full"
                        style={{ height: `${v * 100}%`, background: v > 0.9 ? '#f43f5e' : accent }}
                      />
                    </div>
                    <div className="mono text-[10.5px] leading-tight">
                      <div className="text-[#94a3b8]">{name}</div>
                      <div>{(v * 100).toFixed(0)}%</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Right column: arming & telemetry */}
      <div className="absolute right-3 top-3 flex flex-col items-end gap-1.5">
        <div className="flex items-center gap-1.5">
          <span className={`badge ${s.armed ? 'badge-emerald' : 'badge-rose'}`}>{s.armed ? 'ARMED' : 'DISARMED'}</span>
          <span className="badge badge-cyan">{s.flight_mode.toUpperCase()}</span>
          {data.recording.active && <span className="badge badge-rose pulse">● REC {data.recording.samples}</span>}
        </div>
        {!minimal && (
          <div
            className="mono rounded-lg px-3 py-1.5 text-right text-[11.5px] leading-relaxed"
            style={{
              background: analog ? 'transparent' : 'rgba(8,11,18,0.55)',
              border: analog ? 'none' : '1px solid rgba(148,163,184,0.2)',
            }}
          >
            <div>G {s.g_force.toFixed(1)}</div>
            <div>THR {(control.throttle * 100).toFixed(0)}%</div>
            <div className="text-[#94a3b8]">
              {data.fps.toFixed(0)} fps ·{' '}
              {data.solver === 'python' ? `PY ${data.rttMs != null ? data.rttMs.toFixed(0) : '–'}ms` : 'LOCAL'}
            </div>
          </div>
        )}
      </div>

      {/* Speed (left of centre) & altitude (right of centre) */}
      <div className="absolute left-[calc(50%-300px)] top-1/2 hidden -translate-y-1/2 text-right lg:block">
        <div className="mono text-[34px] font-semibold leading-none">{s.speed_ms.toFixed(1)}</div>
        <div className="text-[11px] text-[#94a3b8]">m/s</div>
        <div className="mono mt-1 text-[15px] text-[#cbd5e1]">{kmh.toFixed(0)}</div>
        <div className="text-[11px] text-[#94a3b8]">km/h</div>
      </div>
      <div className="absolute left-[calc(50%+250px)] top-1/2 hidden -translate-y-1/2 lg:block">
        <div className="mono text-[34px] font-semibold leading-none">{s.altitude_agl.toFixed(1)}</div>
        <div className="text-[11px] text-[#94a3b8]">m AGL</div>
        <div
          className="mono mt-1 text-[15px]"
          style={{ color: s.velocity[1] > 0.3 ? '#10b981' : s.velocity[1] < -0.3 ? '#f59e0b' : '#cbd5e1' }}
        >
          {s.velocity[1] >= 0 ? '▲' : '▼'} {Math.abs(s.velocity[1]).toFixed(1)}
        </div>
        <div className="text-[11px] text-[#94a3b8]">m/s climb</div>
      </div>
      <div className="absolute left-3 top-1/2 -translate-y-1/2 lg:hidden">
        <div className="mono text-[22px] font-semibold">
          {s.speed_ms.toFixed(1)}
          <span className="ml-1 text-[11px] text-[#94a3b8]">m/s</span>
        </div>
        <div className="mono text-[22px] font-semibold">
          {s.altitude_agl.toFixed(1)}
          <span className="ml-1 text-[11px] text-[#94a3b8]">m</span>
        </div>
      </div>

      {/* Academy mission card */}
      {mission && game.mode === 'academy' && (
        <div className="card-glass absolute bottom-24 left-3 w-[300px] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-[#22d3ee]">
              Mission {mission.index}/6
            </span>
            <span className="num text-[11px] text-[#94a3b8]">{Math.round(game.missionProgress * 100)}%</span>
          </div>
          <div className="text-[14px] font-semibold text-[#f1f5f9]">{mission.title}</div>
          <div className="mt-0.5 text-[11.5px] leading-snug text-[#94a3b8]">{mission.objective}</div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: 'rgba(148,163,184,0.2)' }}>
            <div
              className="h-full rounded-full"
              style={{
                width: `${game.missionProgress * 100}%`,
                background: game.missionProgress >= 1 ? '#10b981' : '#22d3ee',
              }}
            />
          </div>
          <div className="mono mt-1 text-[11px] text-[#f59e0b]">{game.missionStatusText}</div>
          <ul className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10.5px]">
            {ACADEMY_MISSIONS.map((m) => {
              const done = game.completedMissionIds.includes(m.id);
              return (
                <li
                  key={m.id}
                  className="flex items-center gap-1"
                  style={{ color: m.id === mission.id ? '#f1f5f9' : done ? '#10b981' : '#64748b' }}
                >
                  <span>{done ? '☑' : '☐'}</span>
                  <span className="truncate">{m.title}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Bottom-center: sticks */}
      {!minimal && (
        <div className="absolute bottom-[34px] left-1/2 hidden -translate-x-1/2 items-end gap-5 sm:flex">
          <StickBox
            x={sticks.l[0]}
            y={sticks.l[1]}
            label={
              data.stickMode === 2 || data.stickMode === 1 ? 'Yaw / ' + (data.stickMode === 2 ? 'Thr' : 'Pit') : 'Left'
            }
          />
          <StickBox x={sticks.r[0]} y={sticks.r[1]} label={data.stickMode === 2 ? 'Roll / Pit' : 'Right'} />
        </div>
      )}

      {/* Status banners */}
      {s.crashed && (
        <div className="absolute left-1/2 top-[34%] -translate-x-1/2 text-center">
          <div
            className="text-[34px] font-bold tracking-wide text-[#f43f5e]"
            style={{ textShadow: '0 2px 18px rgba(244,63,94,0.7)' }}
          >
            CRASHED
          </div>
          <div
            className="mt-1 rounded-md px-3 py-1 text-[13px] text-[#f1f5f9]"
            style={{ background: 'rgba(8,11,18,0.7)' }}
          >
            Press <b>R</b> / <b>{data.deviceKind === 'dualsense' ? '○' : data.deviceKind === 'keyboard' ? 'R' : 'B'}</b>{' '}
            to reset
          </div>
        </div>
      )}
      {!s.armed && !s.crashed && (
        <div
          className="absolute left-1/2 top-[62%] -translate-x-1/2 rounded-md px-3 py-1.5 text-[13px]"
          style={{ background: 'rgba(8,11,18,0.7)', border: '1px solid rgba(34,211,238,0.35)' }}
        >
          Press{' '}
          <b className="text-[#22d3ee]">
            {data.deviceKind === 'dualsense' ? '✕' : data.deviceKind === 'keyboard' ? 'F' : 'A'}
          </b>{' '}
          to arm
          {data.throttleMode === 'smart_hover' && data.deviceKind !== 'keyboard' && (
            <span className="text-[#94a3b8]"> · centered stick = hover</span>
          )}
        </div>
      )}

      {/* Bottom legend */}
      <div
        className="absolute bottom-2 left-1/2 hidden max-w-[96%] -translate-x-1/2 flex-wrap items-center justify-center gap-x-3 gap-y-0.5 rounded-full px-4 py-1 sm:flex"
        style={{ background: 'rgba(8,11,18,0.6)', border: '1px solid rgba(148,163,184,0.18)' }}
      >
        {legend.map((l) => (
          <span key={l} className="text-[10.5px] text-[#94a3b8]">
            {l}
          </span>
        ))}
      </div>
    </div>
  );
}

export default memo(FpvHudInner);
