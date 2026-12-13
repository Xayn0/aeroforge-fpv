/**
 * Wind gusts as a first-order Gauss-Markov process around the mean wind (a simplification of the
 * Dryden turbulence model). Mirrors DrydenWindModel in backend/app/physics/rigid_body.py.
 */
import { SeededRandom, type Vec3 } from './math';

const TAU_GUST_S = 1.8;

export class GustModel {
  private mean: Vec3 = [0, 0, 0];
  private gust: Vec3 = [0, 0, 0];
  private rng: SeededRandom;

  constructor(meanWindMs: readonly number[] = [0, 0, 0], seed = 101) {
    this.rng = new SeededRandom(seed);
    this.setMeanWind(meanWindMs);
  }

  setMeanWind(meanWindMs: readonly number[]): void {
    this.mean = [meanWindMs[0] ?? 0, meanWindMs[1] ?? 0, meanWindMs[2] ?? 0];
    if (Math.hypot(...this.mean) < 1e-6) this.gust = [0, 0, 0];
  }

  reset(): void {
    this.gust = [0, 0, 0];
  }

  step(dt: number): Vec3 {
    const speed = Math.hypot(...this.mean);
    if (speed < 1e-6) {
      this.gust = [0, 0, 0];
      return [...this.mean];
    }
    const sigma: Vec3 = [0.22 * speed, 0.1 * speed, 0.22 * speed];
    const decay = Math.exp(-dt / TAU_GUST_S);
    const noiseScale = Math.sqrt(Math.max(0, 1 - decay * decay));
    for (let i = 0; i < 3; i++) this.gust[i] = decay * this.gust[i] + sigma[i] * noiseScale * this.rng.normal();
    return [this.mean[0] + this.gust[0], this.mean[1] + this.gust[1], this.mean[2] + this.gust[2]];
  }
}
