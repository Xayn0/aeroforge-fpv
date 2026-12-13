import type { ControlInput, FlightMode } from '../types/drone';
import type { ControllerActionEvent } from './controllerEngine';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function approach(current: number, target: number, ratePerSec: number, dt: number): number {
  const maxStep = ratePerSec * dt;
  const diff = target - current;
  if (Math.abs(diff) <= maxStep) return target;
  return current + Math.sign(diff) * maxStep;
}

function applySoftExpo(v: number): number {
  const s = clamp(v, -1, 1);
  return 0.55 * s + 0.45 * s * s * s;
}

export interface KeyboardSnapshot {
  control: ControlInput;
  events: ControllerActionEvent[];
  active: boolean;
  throttleRaw: number;
}

export class KeyboardEngine {
  private keysDown = new Set<string>();
  private queuedEvents: ControllerActionEvent[] = [];
  private attached = false;

  private throttleValue = 0;
  private rollSmooth = 0;
  private pitchSmooth = 0;
  private yawSmooth = 0;
  private wasArmed = false;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    // Browser / OS shortcuts (Ctrl+R reload, Ctrl+C copy, Alt+1 workspace…) must not fly the drone.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (!e.repeat && !this.keysDown.has(code)) {
      switch (code) {
        case 'KeyF':
          this.queuedEvents.push('toggle_arm');
          break;
        case 'KeyM':
          this.queuedEvents.push('cycle_mode');
          break;
        case 'KeyC':
          this.queuedEvents.push('cycle_camera');
          break;
        case 'KeyR':
          this.queuedEvents.push('reset_drone');
          break;
        case 'KeyB':
          this.queuedEvents.push('toggle_record');
          break;
        case 'BracketRight':
          this.queuedEvents.push('tilt_up');
          break;
        case 'BracketLeft':
          this.queuedEvents.push('tilt_down');
          break;
        case 'KeyN':
          this.queuedEvents.push('next_drone');
          break;
      }
    }

    this.keysDown.add(code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    // Always release, even with a modifier held, so a key can never get stuck down.
    this.keysDown.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keysDown.clear();
  };

  public attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.attached = true;
  }

  public detach(): void {
    if (!this.attached || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.keysDown.clear();
    this.queuedEvents = [];
    this.attached = false;
  }

  public dispose(): void {
    this.detach();
  }

  public resetThrottle(hoverThrottle: number): void {
    this.throttleValue = clamp(hoverThrottle, 0, 1);
    this.rollSmooth = 0;
    this.pitchSmooth = 0;
    this.yawSmooth = 0;
  }

  public isAnyFlightKeyPressed(): boolean {
    return (
      this.keysDown.has('KeyW') ||
      this.keysDown.has('KeyS') ||
      this.keysDown.has('KeyA') ||
      this.keysDown.has('KeyD') ||
      this.keysDown.has('ArrowUp') ||
      this.keysDown.has('ArrowDown') ||
      this.keysDown.has('ArrowLeft') ||
      this.keysDown.has('ArrowRight') ||
      this.keysDown.has('KeyI') ||
      this.keysDown.has('KeyK') ||
      this.keysDown.has('KeyJ') ||
      this.keysDown.has('KeyL') ||
      this.keysDown.has('Space')
    );
  }

  public update(
    dt: number,
    hoverThrottle: number,
    armed: boolean,
    flightMode: FlightMode,
  ): KeyboardSnapshot {
    const safeDt = clamp(dt, 0, 0.1);
    const hover = clamp(hoverThrottle, 0.08, 0.92);

    if (armed && !this.wasArmed) {
      // Smoothly start at hover-ready idle slightly below hover so user doesn't shoot off instantly,
      // or right at hover * 0.85 so tapping W lifts cleanly
      this.throttleValue = Math.max(0.12, hover * 0.88);
    } else if (!armed) {
      this.throttleValue = 0;
    }
    this.wasArmed = armed;

    const upThr = this.keysDown.has('KeyW');
    const downThr = this.keysDown.has('KeyS');
    const snapHover = this.keysDown.has('Space');

    if (armed) {
      if (snapHover) {
        this.throttleValue = hover;
      } else if (upThr && !downThr) {
        this.throttleValue = clamp(this.throttleValue + 0.58 * safeDt, 0, 1);
      } else if (downThr && !upThr) {
        this.throttleValue = clamp(this.throttleValue - 0.58 * safeDt, 0, 1);
      }
    }

    const yawTarget =
      (this.keysDown.has('KeyD') ? 1 : 0) - (this.keysDown.has('KeyA') ? 1 : 0);
    const pitchTarget =
      (this.keysDown.has('ArrowUp') || this.keysDown.has('KeyI') ? 1 : 0) -
      (this.keysDown.has('ArrowDown') || this.keysDown.has('KeyK') ? 1 : 0);
    const rollTarget =
      (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyL') ? 1 : 0) -
      (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyJ') ? 1 : 0);

    // Smooth keyboard ramp-in & snappy recentering for controllable FPV flying
    const rampInRate = 4.5;
    const recenterRate = 8.5;
    this.rollSmooth = approach(
      this.rollSmooth,
      rollTarget,
      rollTarget === 0 ? recenterRate : rampInRate,
      safeDt,
    );
    this.pitchSmooth = approach(
      this.pitchSmooth,
      pitchTarget,
      pitchTarget === 0 ? recenterRate : rampInRate,
      safeDt,
    );
    this.yawSmooth = approach(
      this.yawSmooth,
      yawTarget,
      yawTarget === 0 ? recenterRate : rampInRate,
      safeDt,
    );

    const events = this.queuedEvents;
    this.queuedEvents = [];

    return {
      control: {
        throttle: armed ? this.throttleValue : 0,
        roll: applySoftExpo(this.rollSmooth),
        pitch: applySoftExpo(this.pitchSmooth),
        yaw: applySoftExpo(this.yawSmooth),
        arm: armed,
        flight_mode: flightMode,
      },
      events,
      active: this.isAnyFlightKeyPressed() || events.length > 0,
      throttleRaw: this.throttleValue,
    };
  }
}
