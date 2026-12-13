import type { StickMode, ThrottleMode } from '../../types/drone';

/** Maximum on-screen travel of a thumbstick knob in the gamepad diagram (SVG units). */
export const KNOB_TRAVEL = 15;

export const THROTTLE_INFO: Record<ThrottleMode, { title: string; blurb: string; best: string }> = {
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

export const STICK_MODES: Record<StickMode, { left: string; right: string }> = {
  1: { left: 'Pitch ↕ · Yaw ↔', right: 'Throttle ↕ · Roll ↔' },
  2: { left: 'Throttle ↕ · Yaw ↔', right: 'Pitch ↕ · Roll ↔' },
  3: { left: 'Pitch ↕ · Roll ↔', right: 'Throttle ↕ · Yaw ↔' },
  4: { left: 'Throttle ↕ · Roll ↔', right: 'Pitch ↕ · Yaw ↔' },
};
