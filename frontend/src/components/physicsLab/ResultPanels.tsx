/** Result panels of the Tuning & What-If tab: step response, Bode plot, endurance. */
import { useState } from 'react';
import type { BodePlotResult, DroneSpec, EnvelopeResult, StepResponseResult, WhatIfResult } from '../../types/drone';
import { LineChart } from '../../lib/charts';
import { COLORS, Panel, fmt } from '../../lib/ui';
import { Metric } from './Metric';

type Axis = 'roll' | 'pitch' | 'yaw';

export function StepResponsePanel({
  axis,
  step,
  busy,
}: {
  axis: Axis;
  step: StepResponseResult | null;
  busy: boolean;
}) {
  const [showTerms, setShowTerms] = useState(false);
  return (
    <Panel
      title={`Closed-loop step response · ${axis}`}
      right={
        <label className="inline-flex items-center gap-1.5 text-[12px] text-[#94a3b8]">
          <input type="checkbox" checked={showTerms} onChange={(e) => setShowTerms(e.target.checked)} />P / I / D terms
        </label>
      }
    >
      {step ? (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Metric label="Rise time" value={`${step.rise_time_ms.toFixed(0)} ms`} tone="cyan" />
            <Metric
              label="Overshoot"
              value={`${step.overshoot_pct.toFixed(1)} %`}
              tone={step.overshoot_pct > 15 ? 'rose' : step.overshoot_pct > 8 ? 'amber' : 'emerald'}
            />
            <Metric label="Settling time" value={`${step.settling_time_ms.toFixed(0)} ms`} tone="amber" />
            <Metric label="Steady-state err" value={`${step.steady_state_error_pct.toFixed(1)} %`} />
          </div>
          <LineChart
            height={240}
            xLabel="time (s)"
            yLabel="rate (°/s)"
            series={[
              {
                id: 'sp',
                label: 'Setpoint',
                color: COLORS.amber,
                x: step.time_s,
                y: step.setpoint_dps,
                dashed: true,
              },
              {
                id: 'resp',
                label: 'Gyro response',
                color: COLORS.cyan,
                x: step.time_s,
                y: step.response_dps,
                width: 2.2,
              },
              ...(showTerms
                ? [
                    { id: 'p', label: 'P term', color: '#f43f5e', x: step.time_s, y: step.p_term, width: 1.2 },
                    { id: 'i', label: 'I term', color: '#10b981', x: step.time_s, y: step.i_term, width: 1.2 },
                    { id: 'd', label: 'D term', color: '#a78bfa', x: step.time_s, y: step.d_term, width: 1.2 },
                  ]
                : []),
            ]}
          />
        </>
      ) : (
        <div className="py-10 text-center text-[12.5px] text-[#64748b]">
          {busy ? 'Solving…' : 'Waiting for analysis'}
        </div>
      )}
    </Panel>
  );
}

export function BodePanel({ axis, bode, busy }: { axis: Axis; bode: BodePlotResult | null; busy: boolean }) {
  return (
    <Panel title={`Bode plot · ${axis} rate loop`}>
      {bode ? (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Metric
              label="Gain margin"
              value={fmt(bode.gain_margin_db, 1, ' dB')}
              tone={bode.gain_margin_db != null && bode.gain_margin_db < 6 ? 'rose' : 'emerald'}
            />
            <Metric
              label="Phase margin"
              value={fmt(bode.phase_margin_deg, 1, '°')}
              tone={bode.phase_margin_deg != null && bode.phase_margin_deg < 40 ? 'rose' : 'emerald'}
            />
            <Metric label="Crossover" value={fmt(bode.crossover_hz, 1, ' Hz')} tone="cyan" />
            <Metric label="Bandwidth" value={fmt(bode.bandwidth_hz, 1, ' Hz')} />
          </div>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <LineChart
              height={210}
              xLog
              xLabel="frequency (Hz)"
              yLabel="magnitude (dB)"
              hMarkers={[{ value: 0, label: '0 dB', color: '#f59e0b' }]}
              vMarkers={
                bode.crossover_hz ? [{ value: bode.crossover_hz, label: `${bode.crossover_hz.toFixed(1)} Hz` }] : []
              }
              series={[
                { id: 'mag', label: 'Magnitude', color: COLORS.cyan, x: bode.freq_hz, y: bode.mag_db, width: 2 },
              ]}
            />
            <LineChart
              height={210}
              xLog
              xLabel="frequency (Hz)"
              yLabel="phase (°)"
              hMarkers={[{ value: -180, label: '−180°', color: '#f43f5e' }]}
              vMarkers={bode.crossover_hz ? [{ value: bode.crossover_hz, label: '' }] : []}
              series={[
                { id: 'ph', label: 'Phase', color: COLORS.violet, x: bode.freq_hz, y: bode.phase_deg, width: 2 },
              ]}
            />
          </div>
        </>
      ) : (
        <div className="py-10 text-center text-[12.5px] text-[#64748b]">
          {busy ? 'Solving…' : 'Waiting for analysis'}
        </div>
      )}
    </Panel>
  );
}

const sagMax = (r: EnvelopeResult | undefined) => (r ? Math.min(...r.voltage_sag_sweep) : null);

export function EndurancePanel({
  drone,
  whatIf,
  payloadEnv,
  busy,
}: {
  drone: DroneSpec;
  whatIf: WhatIfResult | null;
  payloadEnv: EnvelopeResult | null;
  busy: boolean;
}) {
  return (
    <Panel title="Hover endurance & voltage sag">
      {whatIf ? (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Metric label="Typical mixed flight" value={`${drone.physics.est_flight_time_min.toFixed(1)} min`} />
            <Metric
              label="Ideal hover endurance · baseline"
              value={`${whatIf.baseline.est_flight_time_min.toFixed(1)} min`}
            />
            <Metric
              label="Ideal hover endurance · modified"
              value={`${whatIf.modified.est_flight_time_min.toFixed(1)} min`}
              tone="cyan"
            />
            <Metric label="Min pack V (hover)" value={fmt(sagMax(whatIf.modified), 2, ' V')} tone="amber" />
            <Metric label="Disc loading" value={`${whatIf.modified.disc_loading_g_cm2.toFixed(2)} g/cm²`} />
          </div>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <LineChart
              height={210}
              xLabel="discharged (%)"
              yLabel="pack voltage (V)"
              series={[
                {
                  id: 'b',
                  label: 'Baseline',
                  color: '#64748b',
                  x: whatIf.baseline.soc_pct_sweep.map((s) => 100 - s),
                  y: whatIf.baseline.voltage_sag_sweep,
                  dashed: true,
                },
                {
                  id: 'm',
                  label: 'Your build',
                  color: COLORS.amber,
                  x: whatIf.modified.soc_pct_sweep.map((s) => 100 - s),
                  y: whatIf.modified.voltage_sag_sweep,
                  width: 2.2,
                },
              ]}
            />
            <LineChart
              height={210}
              xLabel="throttle"
              yLabel="thrust (N) / current (A)"
              series={[
                {
                  id: 'tb',
                  label: 'Thrust · baseline',
                  color: '#64748b',
                  x: whatIf.baseline.throttle_sweep,
                  y: whatIf.baseline.thrust_n_sweep,
                  dashed: true,
                },
                {
                  id: 'tm',
                  label: 'Thrust · yours',
                  color: COLORS.cyan,
                  x: whatIf.modified.throttle_sweep,
                  y: whatIf.modified.thrust_n_sweep,
                  width: 2.2,
                },
                {
                  id: 'cm',
                  label: 'Current · yours',
                  color: COLORS.rose,
                  x: whatIf.modified.throttle_sweep,
                  y: whatIf.modified.current_a_sweep,
                  width: 1.6,
                },
              ]}
            />
          </div>
          {payloadEnv && (
            <div className="mt-3">
              <LineChart
                height={190}
                xLabel="payload (g)"
                yLabel="hover time (min)"
                series={[
                  {
                    id: 'pl',
                    label: 'Hover time vs payload',
                    color: COLORS.emerald,
                    x: payloadEnv.payload_g_sweep,
                    y: payloadEnv.flight_time_min_sweep,
                    width: 2.2,
                    fill: true,
                  },
                ]}
              />
            </div>
          )}
        </>
      ) : (
        <div className="py-10 text-center text-[12.5px] text-[#64748b]">
          {busy ? 'Solving…' : 'Waiting for analysis'}
        </div>
      )}
    </Panel>
  );
}
