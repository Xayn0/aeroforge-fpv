import type {
  ControlInput,
  FlightMode,
  InputDeviceKind,
  StickMode,
  ThrottleMode,
} from '../types/drone';

export type ControllerActionEvent =
  | 'toggle_arm'
  | 'cycle_mode'
  | 'cycle_camera'
  | 'reset_drone'
  | 'tilt_up'
  | 'tilt_down'
  | 'toggle_record'
  | 'next_drone';

export interface ControllerSettings {
  throttleMode: ThrottleMode;
  stickMode: StickMode;
  deadzone: number;
  rumbleEnabled: boolean;
  rumbleStrength: number;
  invertPitch: boolean;
  invertRoll: boolean;
  invertYaw: boolean;
  hoverThrottle: number;
  flightMode: FlightMode;
}

export interface ControllerSnapshot {
  connected: boolean;
  id: string;
  deviceType: InputDeviceKind;
  /** True when the browser could not map this pad to the W3C 'standard' layout (buttons/axes may be off). */
  nonStandardMapping: boolean;
  axes: number[];
  buttons: boolean[];
  stickLeft: [number, number];
  stickRight: [number, number];
  triggers: [number, number];
  control: ControlInput;
  events: ControllerActionEvent[];
}

export const DEFAULT_CONTROLLER_SETTINGS: ControllerSettings = {
  throttleMode: 'smart_hover',
  stickMode: 2,
  deadzone: 0.05,
  rumbleEnabled: true,
  rumbleStrength: 0.7,
  invertPitch: false,
  invertRoll: false,
  invertYaw: false,
  hoverThrottle: 0.35,
  flightMode: 'angle',
};

interface DualRumbleActuator {
  playEffect?: (
    type: 'dual-rumble',
    params: {
      startDelay: number;
      duration: number;
      weakMagnitude: number;
      strongMagnitude: number;
    },
  ) => Promise<string>;
}

type GamepadWithHaptics = Gamepad & {
  vibrationActuator?: DualRumbleActuator;
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function applyAxisDeadzone(value: number, deadzone: number): number {
  const dz = clamp(deadzone, 0, 0.45);
  const abs = Math.abs(value);
  if (abs <= dz) return 0;
  const scaled = (abs - dz) / (1 - dz);
  return Math.sign(value) * clamp(scaled, 0, 1);
}

export function detectGamepadType(id: string): InputDeviceKind {
  const lower = id.toLowerCase();
  if (
    lower.includes('054c') ||
    lower.includes('dualsense') ||
    lower.includes('dualshock') ||
    lower.includes('ps5') ||
    lower.includes('ps4') ||
    lower.includes('sony')
  ) {
    return 'dualsense';
  }
  if (
    lower.includes('045e') ||
    lower.includes('xbox') ||
    lower.includes('xinput') ||
    lower.includes('microsoft')
  ) {
    return 'xbox';
  }
  return 'gamepad';
}

export class ControllerEngine {
  private prevButtons: boolean[] = [];
  private activeGamepadIndex: number | null = null;
  private lastRumbleMs = 0;

  /**
   * Betaflight Actual Rates transfer curve:
   * - Center slope equals `centerDps` deg/s per stick unit
   * - Full deflection (|stick| = 1) equals `maxDps` deg/s
   * - Odd-symmetric and strictly monotonic for maxDps >= centerDps >= 0
   */
  public static applyActualRates(
    stick: number,
    centerDps: number,
    maxDps: number,
    expo: number,
  ): number {
    const s = clamp(stick, -1, 1);
    const absS = Math.abs(s);
    const e = clamp(expo, 0, 1);
    const center = Math.max(0, centerDps);
    const maxRate = Math.max(center, maxDps);
    const stickMovement = maxRate - center;
    const expof = absS * (Math.pow(absS, 5) * e + absS * (1 - e));
    return s * center + Math.sign(s) * stickMovement * expof;
  }

  /**
   * Smart-Hover Throttle Mapper for spring-centered PS5/Xbox thumbsticks:
   * - rawStickY = +1 (pushed up), 0 (spring center), -1 (pulled down)
   * - Center (0) maps cleanly to `hoverThrottle`
   * - Below center [-1..0] smoothly maps [0..hoverThrottle] with fine precision near hover
   * - Above center [0..+1] smoothly maps [hoverThrottle..1] with fine precision near hover
   */
  public static mapSmartHoverThrottle(rawStickY: number, hoverThrottle: number): number {
    const y = clamp(rawStickY, -1, 1);
    const hover = clamp(hoverThrottle, 0.08, 0.92);
    if (y >= 0) {
      // Precision curve near hover: derivative 0.72 at center, reaches exact 1.0 at y = +1
      const shaped = 0.72 * y + 0.28 * y * y;
      return clamp(hover + (1 - hover) * shaped, 0, 1);
    }
    const down = -y;
    const shaped = 0.75 * down + 0.25 * down * down;
    return clamp(hover * (1 - shaped), 0, 1);
  }

  public getActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    const pads = navigator.getGamepads();
    if (!pads) return null;

    if (this.activeGamepadIndex !== null) {
      const current = pads[this.activeGamepadIndex];
      if (current && current.connected) {
        return current;
      }
      this.activeGamepadIndex = null;
    }

    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (gp && gp.connected) {
        this.activeGamepadIndex = gp.index;
        return gp;
      }
    }
    return null;
  }

  public poll(settings: ControllerSettings = DEFAULT_CONTROLLER_SETTINGS, armed = false): ControllerSnapshot {
    const gp = this.getActiveGamepad();
    if (!gp) {
      this.prevButtons = [];
      return {
        connected: false,
        id: '',
        deviceType: 'keyboard',
        nonStandardMapping: false,
        axes: [0, 0, 0, 0],
        buttons: [],
        stickLeft: [0, 0],
        stickRight: [0, 0],
        triggers: [0, 0],
        control: {
          throttle: 0,
          roll: 0,
          pitch: 0,
          yaw: 0,
          arm: armed,
          flight_mode: settings.flightMode,
        },
        events: [],
      };
    }

    const axes = Array.from(gp.axes, (a) => (Number.isFinite(a) ? clamp(a, -1, 1) : 0));
    while (axes.length < 4) axes.push(0);

    const buttons = Array.from(gp.buttons, (b) => Boolean(b?.pressed));
    const l2Val = clamp(gp.buttons[6]?.value ?? 0, 0, 1);
    const r2Val = clamp(gp.buttons[7]?.value ?? 0, 0, 1);

    // Standard Gamepad API: axis 0 = LX (+right), axis 1 = LY (-up/+down), axis 2 = RX (+right), axis 3 = RY (-up/+down)
    // Flip Y axes so +1 is UP (stick pushed forward/up)
    const rawLX = axes[0];
    const rawLY = -axes[1];
    const rawRX = axes[2];
    const rawRY = -axes[3];

    const lx = applyAxisDeadzone(rawLX, settings.deadzone);
    const ly = applyAxisDeadzone(rawLY, settings.deadzone);
    const rx = applyAxisDeadzone(rawRX, settings.deadzone);
    const ry = applyAxisDeadzone(rawRY, settings.deadzone);

    // Stick modes 1..4 mapping:
    // Mode 2 (standard): Throttle=LY, Yaw=LX, Pitch=RY, Roll=RX
    // Mode 1:            Throttle=RY, Yaw=LX, Pitch=LY, Roll=RX
    // Mode 3:            Throttle=RY, Yaw=RX, Pitch=LY, Roll=LX
    // Mode 4:            Throttle=LY, Yaw=RX, Pitch=RY, Roll=LX
    let throttleAxisRaw = rawLY;
    let throttleAxisDZ = ly;
    let yawVal = lx;
    let pitchVal = ry;
    let rollVal = rx;

    switch (settings.stickMode) {
      case 1:
        throttleAxisRaw = rawRY;
        throttleAxisDZ = ry;
        yawVal = lx;
        pitchVal = ly;
        rollVal = rx;
        break;
      case 2:
        throttleAxisRaw = rawLY;
        throttleAxisDZ = ly;
        yawVal = lx;
        pitchVal = ry;
        rollVal = rx;
        break;
      case 3:
        throttleAxisRaw = rawRY;
        throttleAxisDZ = ry;
        yawVal = rx;
        pitchVal = ly;
        rollVal = lx;
        break;
      case 4:
        throttleAxisRaw = rawLY;
        throttleAxisDZ = ly;
        yawVal = rx;
        pitchVal = ry;
        rollVal = lx;
        break;
    }

    if (settings.invertRoll) rollVal = -rollVal;
    if (settings.invertPitch) pitchVal = -pitchVal;
    if (settings.invertYaw) yawVal = -yawVal;

    let throttle = 0;
    if (settings.throttleMode === 'smart_hover') {
      // Apply a tighter center deadzone on throttle so resting spring holds exact hoverThrottle
      const thrDz = applyAxisDeadzone(throttleAxisRaw, Math.min(0.08, settings.deadzone));
      throttle = ControllerEngine.mapSmartHoverThrottle(thrDz, settings.hoverThrottle);
    } else if (settings.throttleMode === 'trigger_assist') {
      // R2 drives base throttle [0..1]; L2 smoothly blends to hoverThrottle (AirMode/Hover assist)
      // with subtle stick trim while L2 is held
      const hoverAssist = settings.hoverThrottle + throttleAxisDZ * 0.15;
      throttle = clamp(r2Val * (1 - l2Val) + hoverAssist * l2Val, 0, 1);
    } else {
      // raw_mode2: full stick sweep [-1..+1] -> [0..1]
      throttle = clamp((throttleAxisRaw + 1) * 0.5, 0, 1);
    }

    // Edge-triggered button events (no repeat spam)
    const events: ControllerActionEvent[] = [];
    const rising = (idx: number): boolean => Boolean(buttons[idx]) && !Boolean(this.prevButtons[idx]);

    if (rising(0)) events.push('toggle_arm'); // Cross / A
    if (rising(1)) events.push('reset_drone'); // Circle / B
    if (rising(2)) events.push('cycle_camera'); // Square / X
    if (rising(3)) events.push('cycle_mode'); // Triangle / Y
    if (rising(5) || rising(8)) events.push('toggle_record'); // R1/RB or Share/Back
    if (rising(9)) events.push('next_drone'); // Options / Start
    if (rising(12)) events.push('tilt_up'); // D-pad Up
    if (rising(13)) events.push('tilt_down'); // D-pad Down

    this.prevButtons = buttons;

    return {
      connected: true,
      id: gp.id,
      deviceType: detectGamepadType(gp.id),
      nonStandardMapping: gp.mapping !== 'standard',
      axes,
      buttons,
      stickLeft: [lx, ly],
      stickRight: [rx, ry],
      triggers: [l2Val, r2Val],
      control: {
        throttle: armed ? throttle : 0,
        roll: rollVal,
        pitch: pitchVal,
        yaw: yawVal,
        arm: armed,
        flight_mode: settings.flightMode,
      },
      events,
    };
  }

  public triggerRumble(
    strongMagnitude: number,
    weakMagnitude: number,
    durationMs: number,
    settings: Pick<ControllerSettings, 'rumbleEnabled' | 'rumbleStrength'>,
  ): void {
    if (!settings.rumbleEnabled || settings.rumbleStrength <= 0.01) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const isHardImpact = strongMagnitude >= 0.45;
    if (!isHardImpact && now - this.lastRumbleMs < 55) return;

    const gp = this.getActiveGamepad() as GamepadWithHaptics | null;
    const actuator = gp?.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== 'function') return;

    const scale = clamp(settings.rumbleStrength, 0, 1);
    const strong = clamp(strongMagnitude * scale, 0, 1);
    const weak = clamp(weakMagnitude * scale, 0, 1);
    if (strong < 0.01 && weak < 0.01) return;

    this.lastRumbleMs = now;
    try {
      const res = actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: clamp(durationMs, 20, 600),
        strongMagnitude: strong,
        weakMagnitude: weak,
      });
      if (res && typeof res.catch === 'function') {
        res.catch(() => {
          // Ignore unsupported browser rumble errors
        });
      }
    } catch {
      // Ignore haptics errors on unsupported gamepads
    }
  }
}
