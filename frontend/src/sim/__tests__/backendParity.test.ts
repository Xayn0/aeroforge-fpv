/**
 * The TypeScript solver must agree with the Python one. Reference values come from
 * backend/scripts/export_frontend_data.py (a backend test keeps the fixture current).
 */
import { describe, expect, it } from 'vitest';
import type { ControlInput, FlightMode } from '../../types/drone';
import { FALLBACK_DRONE_CONFIGS, FALLBACK_ENVIRONMENTS, LocalDroneSimulator } from '../localPhysics';
import { ocvPerCell, solveBatteryLoad } from '../physics/battery';
import { groundEffectFactor } from '../physics/propulsion';
import ref from './fixtures/backendReference.json';

interface ScenarioStep {
  until_s: number;
  throttle: 'hover' | 'hover+0.15';
  roll?: number;
  pitch?: number;
  yaw?: number;
  flight_mode: FlightMode;
}
interface Sample {
  t: number;
  position: number[];
  velocity: number[];
  euler_deg: number[];
  angular_velocity: number[];
  battery_voltage: number;
  motor_rpm: number[];
}
interface Trajectory {
  drone_id: string;
  env_id: string;
  spawn: [number, number, number];
  hover_throttle: number;
  frame_dt: number;
  sample_every: number;
  samples: Sample[];
}

const scenario = ref.scenario as ScenarioStep[];
const trajectories = ref.trajectories as Trajectory[];

describe('battery and aerodynamics match the backend', () => {
  it('open-circuit voltage curves', () => {
    for (const chem of ['lipo', 'liion'] as const) {
      for (const [soc, v] of ref.ocv[chem]) expect(ocvPerCell(soc, chem)).toBeCloseTo(v, 6);
    }
  });

  it('battery load solution', () => {
    for (const [vOc, r, p, cells, v, i, pw] of ref.battery_load) {
      const out = solveBatteryLoad(vOc, r, p, cells);
      expect(out.vTerm).toBeCloseTo(v, 5);
      expect(out.currentA).toBeCloseTo(i, 5);
      expect(out.powerW).toBeCloseTo(pw, 4);
    }
  });

  it('ground effect factor', () => {
    for (const [z, r, strength, ducted, k] of ref.ground_effect as [number, number, number, boolean, number][]) {
      expect(groundEffectFactor(z, r, strength, ducted)).toBeCloseTo(k, 6);
    }
  });

  it('hover throttle for every drone, fresh and with a half-empty pack plus payload', () => {
    const hover = ref.hover_throttle as Record<string, { full: number; soc40_payload5pct: number }>;
    for (const [id, expected] of Object.entries(hover)) {
      const sim = new LocalDroneSimulator(id, 'bando_park');
      expect(sim.getHoverThrottle()).toBeCloseTo(expected.full, 5);
      const mass = FALLBACK_DRONE_CONFIGS[id].physics.mass_kg;
      sim.updateConfig({ battery_soc: 0.4, payload_kg: 0.05 * mass });
      expect(sim.getHoverThrottle()).toBeCloseTo(expected.soc40_payload5pct, 5);
    }
  });
});

describe('closed-loop trajectories match the backend', () => {
  for (const traj of trajectories) {
    it(`${traj.drone_id}: hover, angle-mode roll/pitch/yaw, acro punch`, () => {
      const bundle = FALLBACK_DRONE_CONFIGS[traj.drone_id];
      const quiet = { ...bundle, physics: { ...bundle.physics, gyro_noise_dps: 0, gyro_bias_dps: 0 } };
      const sim = new LocalDroneSimulator(quiet, FALLBACK_ENVIRONMENTS[traj.env_id]);
      sim.updateConfig({ wind_ms: [0, 0, 0] });
      sim.reset({ position: traj.spawn, yaw_rad: 0 });
      const hover = sim.getHoverThrottle();
      expect(hover).toBeCloseTo(traj.hover_throttle, 5);

      const results: Sample[] = [];
      let frame = 0;
      for (const seg of scenario) {
        const control: ControlInput = {
          throttle: seg.throttle === 'hover+0.15' ? hover + 0.15 : hover,
          roll: seg.roll ?? 0,
          pitch: seg.pitch ?? 0,
          yaw: seg.yaw ?? 0,
          arm: true,
          flight_mode: seg.flight_mode,
        };
        while ((frame + 1) * traj.frame_dt <= seg.until_s + 1e-9) {
          const st = sim.step(traj.frame_dt, control);
          frame += 1;
          if (frame % traj.sample_every === 0) {
            results.push({ ...st, t: st.sim_time } as unknown as Sample);
          }
        }
      }

      expect(results).toHaveLength(traj.samples.length);
      traj.samples.forEach((exp, k) => {
        const got = results[k];
        expect(got.t).toBeCloseTo(exp.t, 6);
        for (let i = 0; i < 3; i++) {
          expect(Math.abs(got.position[i] - exp.position[i])).toBeLessThan(1e-3);
          expect(Math.abs(got.velocity[i] - exp.velocity[i])).toBeLessThan(1e-3);
          expect(Math.abs(got.euler_deg[i] - exp.euler_deg[i])).toBeLessThan(1e-2);
        }
        expect(got.battery_voltage).toBeCloseTo(exp.battery_voltage, 4);
        for (let i = 0; i < 4; i++) expect(Math.abs(got.motor_rpm[i] - exp.motor_rpm[i])).toBeLessThan(0.5);
      });
    });
  }
});
