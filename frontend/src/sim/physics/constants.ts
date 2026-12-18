/** Shared physical and controller constants (same values as the Python backend). */

export const GRAVITY = 9.80665;

/** The solver sub-steps every frame at this rate or faster. */
export const PHYSICS_SUBSTEP_HZ = 480;

// Betaflight 4.x P/I/D/FF term scales (pid.h) divided by the mixer scaling of 1000.
export const PTERM_SCALE = 3.2029e-5; // mixer_norm / (deg/s)
export const ITERM_SCALE = 2.44381e-4; // mixer_norm / deg
export const DTERM_SCALE = 5.29e-7; // mixer_norm / (deg/s^2)
export const FFTERM_SCALE = 1.3754e-7; // mixer_norm / (deg/s^2)
/** Not a Betaflight constant: boosts yaw gains because prop-drag yaw torque is weak. */
export const YAW_SCALE_MULT = 2.2;
