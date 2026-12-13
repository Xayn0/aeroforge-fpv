import { useEffect, useMemo, useRef, useState } from 'react';
import { Gamepad2, Vibrate } from 'lucide-react';
import type { InputDeviceKind, RatesConfig, StickMode, ThrottleMode } from '../types/drone';
import { ControllerEngine } from '../input/controllerEngine';
import type { ControllerSnapshot } from '../input/controllerEngine';
import { useApp } from '../state/AppContext';
import { COLORS, Panel, Segmented, SliderRow } from '../lib/ui';
import { GamepadSvg, type PadStyle } from './controllerStudio/GamepadSvg';
import { KNOB_TRAVEL, STICK_MODES, THROTTLE_INFO } from './controllerStudio/constants';
import { RateCurve, ThrottleCurve } from './controllerStudio/MappingCurves';
import { ProfilesPanel } from './controllerStudio/ProfilesPanel';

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
  const { drone, ctrlSettings, setCtrlSettings, ratesOverride, setRatesOverride, notify } = useApp();
  const [pad] = useState(() => new ControllerEngine());
  const svgWrap = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<LiveReadout>(EMPTY_LIVE);
  const [previewStyle, setPreviewStyle] = useState<PadStyle>('dualsense');
  const [axisSel, setAxisSel] = useState<0 | 1 | 2>(0);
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

  const mode = ctrlSettings.throttleMode;
  const liveCurveX = useMemo(() => {
    if (!live.connected) return null;
    return mode === 'trigger_assist' ? live.triggers[1] : live.rawThrottleStick;
  }, [live, mode]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto grid max-w-[1500px] grid-cols-1 gap-5 p-3 sm:p-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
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
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_270px]">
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
              <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_1.2fr]">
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
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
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

          <ProfilesPanel rates={rates} deviceType={live.connected ? live.deviceType : previewStyle} />
        </div>
      </div>
    </div>
  );
}
