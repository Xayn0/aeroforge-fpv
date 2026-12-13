import type { ControlInput, InputDeviceKind, StickMode } from '../../types/drone';

/** Stick positions for the HUD stick boxes in the chosen transmitter mode. */
export function sticksFor(mode: StickMode, c: ControlInput, thr: number) {
  const t = thr * 2 - 1;
  const roll = c.roll;
  const pitch = c.pitch;
  const yaw = c.yaw;
  switch (mode) {
    case 1:
      return { l: [yaw, pitch] as const, r: [roll, t] as const };
    case 3:
      return { l: [roll, pitch] as const, r: [yaw, t] as const };
    case 4:
      return { l: [roll, t] as const, r: [yaw, pitch] as const };
    default:
      return { l: [yaw, t] as const, r: [roll, pitch] as const };
  }
}

/** Button/key hints shown at the bottom of the HUD. */

export function legendFor(kind: InputDeviceKind): string[] {
  switch (kind) {
    case 'dualsense':
      return ['✕ Arm', '○ Reset', '□ Camera', '△ Mode', 'R1 Record', 'Options Next drone', 'D-pad ↑↓ Tilt'];
    case 'xbox':
    case 'gamepad':
      return ['A Arm', 'B Reset', 'X Camera', 'Y Mode', 'RB Record', 'Menu Next drone', 'D-pad ↑↓ Tilt'];
    default:
      return [
        'W/S Throttle',
        'A/D Yaw',
        '↑↓ Pitch',
        '←→ Roll',
        'Space Hover',
        'F Arm',
        'R Reset',
        'C Camera',
        'M Mode',
        'B Record',
        '[ ] Tilt',
      ];
  }
}
