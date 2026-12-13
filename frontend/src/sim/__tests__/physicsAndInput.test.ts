import { describe, expect, it, vi, afterEach } from 'vitest';
import { ControllerEngine, DEFAULT_CONTROLLER_SETTINGS, detectGamepadType } from '../../input/controllerEngine';
import { LocalDroneSimulator } from '../localPhysics';

function makeMockGamepad(opts: { id: string; axes?: number[]; pressed?: number[]; l2?: number; r2?: number }): Gamepad {
  const buttons: GamepadButton[] = Array.from({ length: 16 }, (_, idx) => ({
    pressed: opts.pressed?.includes(idx) ?? false,
    touched: opts.pressed?.includes(idx) ?? false,
    value:
      idx === 6
        ? (opts.l2 ?? (opts.pressed?.includes(6) ? 1 : 0))
        : idx === 7
          ? (opts.r2 ?? (opts.pressed?.includes(7) ? 1 : 0))
          : opts.pressed?.includes(idx)
            ? 1
            : 0,
  }));

  return {
    id: opts.id,
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: opts.axes ?? [0, 0, 0, 0],
    buttons,
    timestamp: 1000,
    hapticActuators: [],
  } as unknown as Gamepad;
}

describe('ControllerEngine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('recognizes PS5 DualSense, Xbox One, and generic gamepads', () => {
    expect(detectGamepadType('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe(
      'dualsense',
    );
    expect(detectGamepadType('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe('xbox');
    expect(detectGamepadType('Generic USB Joystick')).toBe('gamepad');
  });

  it('maps smart_hover stick Y cleanly to hoverThrottle at center and monotonically to [0, 1]', () => {
    const hover = 0.34;
    expect(ControllerEngine.mapSmartHoverThrottle(0, hover)).toBeCloseTo(hover, 6);
    expect(ControllerEngine.mapSmartHoverThrottle(-1, hover)).toBeCloseTo(0, 6);
    expect(ControllerEngine.mapSmartHoverThrottle(1, hover)).toBeCloseTo(1, 6);

    let prev = -1;
    for (let s = -1.0; s <= 1.001; s += 0.1) {
      const val = ControllerEngine.mapSmartHoverThrottle(s, hover);
      expect(val).toBeGreaterThanOrEqual(prev);
      prev = val;
    }
  });

  it('computes Betaflight Actual Rates with symmetry and exact bounds', () => {
    const center = 180;
    const max = 670;
    const expo = 0.52;

    expect(ControllerEngine.applyActualRates(0, center, max, expo)).toBe(0);
    expect(ControllerEngine.applyActualRates(1, center, max, expo)).toBeCloseTo(max, 6);
    expect(ControllerEngine.applyActualRates(-1, center, max, expo)).toBeCloseTo(-max, 6);

    const posHalf = ControllerEngine.applyActualRates(0.45, center, max, expo);
    const negHalf = ControllerEngine.applyActualRates(-0.45, center, max, expo);
    expect(posHalf).toBeCloseTo(-negHalf, 6);
    expect(posHalf).toBeGreaterThan(center * 0.45);
  });

  it('polls DualSense in smart_hover, trigger_assist, raw_mode2 and debounces button edges', () => {
    let activePad: Gamepad | null = makeMockGamepad({
      id: 'DualSense Wireless Controller (Vendor: 054c Product: 0ce6)',
      axes: [0, 0, 0.25, -0.5],
      pressed: [0], // Cross pressed
    });

    vi.stubGlobal('navigator', {
      getGamepads: () => [activePad],
    });

    const engine = new ControllerEngine();
    const settings = {
      ...DEFAULT_CONTROLLER_SETTINGS,
      throttleMode: 'smart_hover' as const,
      hoverThrottle: 0.42,
      deadzone: 0.05,
    };

    const snap1 = engine.poll(settings, true);
    expect(snap1.connected).toBe(true);
    expect(snap1.deviceType).toBe('dualsense');
    expect(snap1.control.throttle).toBeCloseTo(0.42, 4);
    expect(snap1.control.roll).toBeGreaterThan(0);
    expect(snap1.control.pitch).toBeGreaterThan(0);
    expect(snap1.events).toContain('toggle_arm');

    // Holding Cross on frame 2 should not re-fire toggle_arm
    const snap2 = engine.poll(settings, true);
    expect(snap2.events).not.toContain('toggle_arm');

    // Switch to trigger_assist (R2=0.8, L2=0) -> throttle ~ 0.8
    activePad = makeMockGamepad({
      id: 'Xbox One Controller (Vendor: 045e)',
      axes: [0, 0, 0, 0],
      r2: 0.8,
      l2: 0.0,
    });
    const snap3 = engine.poll({ ...settings, throttleMode: 'trigger_assist' }, true);
    expect(snap3.deviceType).toBe('xbox');
    expect(snap3.control.throttle).toBeCloseTo(0.8, 4);

    // Raw Mode 2: stick down (axes[1]=1 -> rawLY=-1) => 0; stick up (axes[1]=-1 -> rawLY=+1) => 1
    activePad = makeMockGamepad({ id: 'Xbox Controller (045e)', axes: [0, -1, 0, 0] });
    const snap4 = engine.poll({ ...settings, throttleMode: 'raw_mode2' }, true);
    expect(snap4.control.throttle).toBeCloseTo(1.0, 5);
  });
});

describe('LocalDroneSimulator', () => {
  it('maintains stable hover equilibrium and quaternion norm for both 5" FPV and Arduino NanoBuzz', () => {
    for (const droneId of ['freestyle_5', 'nanobuzz_arduino']) {
      const sim = new LocalDroneSimulator(droneId, 'bando_park');
      const hoverU = sim.getHoverThrottle();
      sim.reset({ position: [0, 4.0, 0] });

      let st = sim.getState();
      for (let i = 0; i < 180; i++) {
        st = sim.step(1 / 60, {
          throttle: hoverU,
          roll: 0,
          pitch: 0,
          yaw: 0,
          arm: true,
          flight_mode: 'angle',
        });
      }

      const qNorm = Math.hypot(...st.quaternion);
      expect(qNorm).toBeCloseTo(1.0, 5);
      expect(st.crashed).toBe(false);
      expect(st.position[1]).toBeGreaterThan(2.0);
      expect(Math.abs(st.velocity[1])).toBeLessThan(1.5);
    }
  });

  it('follows exact Right-Handed Y-Up pilot roll/pitch/yaw sign conventions', () => {
    const sim = new LocalDroneSimulator('freestyle_5', 'bando_park');
    const hover = sim.getHoverThrottle();

    // Roll right (+0.5) -> pilot roll_dps > 0, body wz < 0
    sim.reset({ position: [0, 8, 0] });
    let st = sim.getState();
    for (let i = 0; i < 20; i++) {
      st = sim.step(1 / 60, { throttle: hover, roll: 0.5, pitch: 0, yaw: 0, arm: true, flight_mode: 'acro' });
    }
    expect(st.gyro_dps[0]).toBeGreaterThan(60);
    expect(st.angular_velocity[2]).toBeLessThan(-0.8);

    // Pitch forward (+0.5) -> nose down -> pilot pitch_dps < 0, body wx < 0
    sim.reset({ position: [0, 8, 0] });
    for (let i = 0; i < 20; i++) {
      st = sim.step(1 / 60, { throttle: hover, roll: 0, pitch: 0.5, yaw: 0, arm: true, flight_mode: 'acro' });
    }
    expect(st.gyro_dps[1]).toBeLessThan(-60);
    expect(st.angular_velocity[0]).toBeLessThan(-0.8);

    // Yaw right (+0.5) -> pilot yaw_dps > 0, body wy < 0
    sim.reset({ position: [0, 8, 0] });
    for (let i = 0; i < 25; i++) {
      st = sim.step(1 / 60, { throttle: hover, roll: 0, pitch: 0, yaw: 0.5, arm: true, flight_mode: 'acro' });
    }
    expect(st.gyro_dps[2]).toBeGreaterThan(40);
    expect(st.angular_velocity[1]).toBeLessThan(-0.5);
  });

  it('differentiates Arduino NanoBuzz brushed dynamics from 5" 6S Betaflight FPV', () => {
    const nano = new LocalDroneSimulator('nanobuzz_arduino', 'maker_loft');
    const fpv = new LocalDroneSimulator('freestyle_5', 'bando_park');

    nano.reset({ position: [0, 3, 0] });
    fpv.reset({ position: [0, 3, 0] });

    // Full throttle punch for 0.3s
    let stNano = nano.getState();
    let stFpv = fpv.getState();
    for (let i = 0; i < 18; i++) {
      stNano = nano.step(1 / 60, { throttle: 1, roll: 0, pitch: 0, yaw: 0, arm: true, flight_mode: 'acro' });
      stFpv = fpv.step(1 / 60, { throttle: 1, roll: 0, pitch: 0, yaw: 0, arm: true, flight_mode: 'acro' });
    }

    // 5" 6S FPV accelerates dramatically faster upward than 1S brushed NanoBuzz
    expect(stFpv.velocity[1]).toBeGreaterThan(stNano.velocity[1] * 3.0);
  });

  it('setState restores full rigid-body and electrical state across a mid-flight solver handoff', () => {
    const src = new LocalDroneSimulator('freestyle_5', 'bando_park');
    const hover = src.getHoverThrottle();
    src.reset({ position: [0, 12, 0] });

    // Fly an aggressive-ish manoeuvre so every state component is non-trivial.
    let st = src.getState();
    for (let i = 0; i < 90; i++) {
      st = src.step(1 / 60, {
        throttle: hover + 0.12,
        roll: 0.45,
        pitch: 0.3,
        yaw: 0.2,
        arm: true,
        flight_mode: 'acro',
      });
    }
    expect(Math.hypot(...st.velocity)).toBeGreaterThan(1);
    expect(Math.hypot(...st.angular_velocity)).toBeGreaterThan(0.1);
    expect(st.mah_used).toBeGreaterThan(0);

    const dst = new LocalDroneSimulator('freestyle_5', 'bando_park');
    dst.setState(st);
    const r = dst.getState();

    for (let k = 0; k < 3; k++) {
      expect(r.position[k]).toBeCloseTo(st.position[k], 9);
      expect(r.velocity[k]).toBeCloseTo(st.velocity[k], 9);
      expect(r.angular_velocity[k]).toBeCloseTo(st.angular_velocity[k], 9);
    }
    for (let k = 0; k < 4; k++) {
      expect(r.quaternion[k]).toBeCloseTo(st.quaternion[k], 9);
      expect(r.motor_rpm[k]).toBeCloseTo(st.motor_rpm[k], 6);
    }
    expect(r.battery_soc).toBeCloseTo(st.battery_soc, 9);
    expect(r.mah_used).toBeCloseTo(st.mah_used, 9);
    expect(r.battery_voltage).toBeCloseTo(st.battery_voltage, 9);
    expect(r.battery_cell_voltage).toBeCloseTo(st.battery_cell_voltage, 9);
    expect(r.armed).toBe(true);
    expect(r.crashed).toBe(false);
    expect(r.flight_mode).toBe('acro');
    expect(r.sim_time).toBeCloseTo(st.sim_time, 9);

    // The flight continues seamlessly: one more frame must not freeze or teleport the drone.
    const ctl = { throttle: hover + 0.12, roll: 0.45, pitch: 0.3, yaw: 0.2, arm: true, flight_mode: 'acro' as const };
    const next = dst.step(1 / 60, ctl);
    const ref = src.step(1 / 60, ctl);
    expect(Math.hypot(...next.position.map((v, i) => v - st.position[i]))).toBeLessThan(0.6);
    expect(Math.hypot(...next.position.map((v, i) => v - ref.position[i]))).toBeLessThan(0.15);
    expect(Math.hypot(...next.velocity.map((v, i) => v - st.velocity[i]))).toBeLessThan(2.5);
    expect(next.motor_rpm[0]).toBeGreaterThan(st.motor_rpm[0] * 0.5);
    expect(next.battery_soc).toBeLessThanOrEqual(st.battery_soc);
  });
});
