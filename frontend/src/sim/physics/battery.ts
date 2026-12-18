/** Battery model: open-circuit voltage curve plus internal resistance. Mirrors backend/app/physics/propulsion.py. */
import type { BatteryChemistry } from '../../types/drone';
import { clamp } from './math';

// Per-cell open-circuit voltage vs state of charge. Typical shapes, not measured on a specific pack.
const SOC = [0.0, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 0.9, 1.0];
const LIPO_OCV = [3.3, 3.48, 3.6, 3.7, 3.78, 3.85, 3.98, 4.08, 4.2];
const LIION_OCV = [2.75, 2.9, 3.05, 3.25, 3.48, 3.68, 3.9, 4.04, 4.2];

function interp(x: number, xs: readonly number[], ys: readonly number[]): number {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) {
      const f = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
      return ys[i - 1] + f * (ys[i] - ys[i - 1]);
    }
  }
  return ys[ys.length - 1];
}

export function ocvPerCell(soc: number, chemistry: BatteryChemistry): number {
  return interp(clamp(soc, 0, 1), SOC, chemistry === 'liion' ? LIION_OCV : LIPO_OCV);
}

/** Quiescent draw of flight controller, receiver and video transmitter (W). */
export function avionicsPowerW(cells: number): number {
  return 1.0 + 0.55 * cells;
}

export interface BatteryLoad {
  vTerm: number;
  currentA: number;
  powerW: number;
}

/**
 * Solve V = V_oc - I R together with P = V I for the requested electrical power,
 * with the terminal voltage floored at 2.6 V per cell.
 */
export function solveBatteryLoad(vOc: number, rInt: number, pElec: number, cells: number): BatteryLoad {
  const vMin = cells * 2.6;
  const vOcC = Math.max(vOc, vMin);
  const r = Math.max(rInt, 1e-4);
  const pReq = Math.max(0, pElec);

  let current: number;
  let vTerm: number;
  const disc = vOcC * vOcC - 4 * r * pReq;
  if (disc >= 0) {
    current = (vOcC - Math.sqrt(disc)) / (2 * r);
    vTerm = vOcC - current * r;
  } else {
    // Beyond the maximum-power-transfer point: clamp at the cell floor.
    vTerm = vMin;
    current = Math.max((vOcC - vMin) / r, pReq / Math.max(vMin, 1));
  }
  if (vTerm < vMin) {
    vTerm = vMin;
    const iAtVmin = pReq / Math.max(vMin, 1);
    const iShort = Math.max((vOcC - vMin) / r, iAtVmin);
    current = Math.min(iAtVmin, iShort);
  }
  current = Math.max(0, current);
  return { vTerm, currentA: current, powerW: vTerm * current };
}
