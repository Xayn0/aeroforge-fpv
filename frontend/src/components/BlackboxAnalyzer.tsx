import { useCallback, useEffect, useMemo, useState } from 'react';
import { Database, RefreshCw, Trash2 } from 'lucide-react';
import type { BlackboxSessionDetail, BlackboxSessionSummary } from '../types/drone';
import { deleteBlackboxSession, fetchBlackboxSession, fetchBlackboxSessions } from '../api/client';
import { useApp } from '../state/AppContext';
import { LineChart } from '../lib/charts';
import { COLORS, EmptyState, Panel, Segmented, Spinner } from '../lib/ui';

type Axis = 0 | 1 | 2;
const AXIS_NAMES = ['Roll', 'Pitch', 'Yaw'] as const;
const MOTOR_COLORS = ['#f43f5e', '#22d3ee', '#a78bfa', '#f59e0b'];

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <div
      className="rounded-lg border px-2.5 py-1.5"
      style={{ borderColor: COLORS.line, background: 'rgba(148,163,184,0.05)' }}
    >
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">{label}</div>
      <div className="num mono text-[14px] font-semibold text-[#f1f5f9]">{value}</div>
    </div>
  );
}

export default function BlackboxAnalyzer() {
  const { droneId, drones, notify } = useApp();
  const [scope, setScope] = useState<'drone' | 'all'>('all');
  const [sessions, setSessions] = useState<BlackboxSessionSummary[]>([]);
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BlackboxSessionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [axis, setAxis] = useState<Axis>(0);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setListState('loading');
    fetchBlackboxSessions(scope === 'drone' ? droneId : undefined)
      .then((s) => {
        if (cancelled) return;
        setSessions(s);
        setListState('ready');
      })
      .catch(() => {
        if (!cancelled) setListState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [scope, droneId, tick]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    fetchBlackboxSession(selectedId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => {
        if (!cancelled) {
          setDetail(null);
          notify('Could not load that blackbox session', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, notify]);

  const onDelete = async (id: string) => {
    try {
      await deleteBlackboxSession(id);
      if (selectedId === id) setSelectedId(null);
      refresh();
      notify('Blackbox log deleted', 'ok');
    } catch {
      notify('Delete failed', 'error');
    }
  };

  const t = useMemo(() => detail?.samples.map((s) => s.t_s) ?? [], [detail]);
  const gyro = useMemo(() => detail?.samples.map((s) => s.gyro_dps[axis]) ?? [], [detail, axis]);
  const sp = useMemo(() => detail?.samples.map((s) => s.setpoint_dps[axis]) ?? [], [detail, axis]);
  const err = useMemo(() => detail?.samples.map((s) => s.setpoint_dps[axis] - s.gyro_dps[axis]) ?? [], [detail, axis]);
  const motors = useMemo(
    () => [0, 1, 2, 3].map((m) => detail?.samples.map((s) => s.motor_norm[m] * 100) ?? []),
    [detail],
  );
  const droneName = (id: string) => drones.find((d) => d.id === id)?.name ?? id;

  return (
    <div className="grid grid-cols-1 gap-4 p-5 xl:grid-cols-[320px_1fr]">
      <Panel
        title="Saved flights"
        bodyClassName="p-0"
        right={
          <button type="button" className="btn btn-ghost btn-sm" onClick={refresh} aria-label="Refresh sessions">
            <RefreshCw size={12} />
          </button>
        }
      >
        <div className="border-b px-3 py-2" style={{ borderColor: COLORS.line }}>
          <Segmented
            size="sm"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'all' as const, label: 'All drones' },
              { value: 'drone' as const, label: 'Active drone' },
            ]}
          />
        </div>
        <div className="max-h-[560px] overflow-y-auto">
          {listState === 'loading' && (
            <div className="p-4">
              <Spinner label="Loading sessions…" />
            </div>
          )}
          {listState === 'error' && (
            <EmptyState
              title="Backend not reachable"
              body="Blackbox logs live in the SQLite database served by the backend. Start it and refresh."
            />
          )}
          {listState === 'ready' && sessions.length === 0 && (
            <EmptyState
              icon={<Database size={22} />}
              title="No blackbox logs yet"
              body="Open the Flight Deck, hit Record in the Quick Tune drawer, fly, then stop — the log appears here with its FFT."
            />
          )}
          <ul>
            {sessions.map((s) => (
              <li key={s.id}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedId(s.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSelectedId(s.id)}
                  className="group flex cursor-pointer items-start gap-2 border-b px-3 py-2.5 hover:bg-[rgba(148,163,184,0.06)]"
                  style={{
                    borderColor: COLORS.line,
                    background: selectedId === s.id ? 'rgba(34,211,238,0.08)' : undefined,
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[#f1f5f9]">
                      {s.label || 'Untitled flight'}
                    </div>
                    <div className="truncate text-[11.5px] text-[#94a3b8]">
                      {droneName(s.drone_id)} · {s.env_id}
                    </div>
                    <div className="num mt-0.5 text-[11px] text-[#64748b]">
                      {fmtDate(s.created_at)} · {s.duration_s.toFixed(1)} s · peak {s.peak_noise_hz.toFixed(0)} Hz
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm opacity-0 group-hover:opacity-100"
                    aria-label="Delete session"
                    onClick={(e) => {
                      e.stopPropagation();
                      void onDelete(s.id);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Panel>

      <div className="min-w-0 space-y-4">
        {!selectedId && (
          <Panel title="Blackbox analyzer">
            <EmptyState
              title="Pick a flight"
              body="Select a saved session to compare gyro against setpoint, inspect motor outputs and read the NumPy FFT for vibration and propwash."
            />
          </Panel>
        )}
        {selectedId && detailLoading && !detail && <Spinner label="Loading flight…" />}
        {detail && (
          <>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
              <Chip label="Duration" value={`${detail.duration_s.toFixed(1)} s`} />
              <Chip label="Samples" value={`${detail.sample_count}`} />
              <Chip label="Log rate" value={`${detail.sample_rate_hz.toFixed(0)} Hz`} />
              <Chip label="Noise peak" value={`${detail.fft.peak_noise_hz.toFixed(0)} Hz`} />
              <Chip label="Max G" value={`${detail.fft.max_g_force.toFixed(1)} g`} />
              <Chip label="Peak current" value={`${detail.fft.peak_current_a.toFixed(1)} A`} />
              <Chip label="Min voltage" value={`${detail.fft.min_voltage.toFixed(2)} V`} />
              <Chip label="RMSE roll" value={`${detail.fft.tracking_rmse_dps[0].toFixed(1)} °/s`} />
              <Chip label="RMSE pitch" value={`${detail.fft.tracking_rmse_dps[1].toFixed(1)} °/s`} />
              <Chip label="RMSE yaw" value={`${detail.fft.tracking_rmse_dps[2].toFixed(1)} °/s`} />
            </div>

            <Panel
              title="Gyro vs setpoint"
              right={
                <Segmented
                  size="sm"
                  value={axis}
                  onChange={setAxis}
                  options={AXIS_NAMES.map((n, i) => ({ value: i as Axis, label: n }))}
                />
              }
            >
              <LineChart
                height={230}
                xLabel="time (s)"
                yLabel="rate (°/s)"
                series={[
                  { id: 'sp', label: 'Setpoint', color: COLORS.amber, x: t, y: sp, dashed: true },
                  { id: 'gy', label: 'Gyro', color: COLORS.cyan, x: t, y: gyro, width: 1.6 },
                ]}
              />
              <div className="mt-2">
                <LineChart
                  height={140}
                  xLabel="time (s)"
                  yLabel="error (°/s)"
                  series={[
                    { id: 'er', label: 'Tracking error', color: COLORS.rose, x: t, y: err, width: 1.3, fill: true },
                  ]}
                />
              </div>
            </Panel>

            <Panel title="Motor outputs">
              <LineChart
                height={210}
                xLabel="time (s)"
                yLabel="output (%)"
                yDomain={[0, 105]}
                series={motors.map((y, i) => ({
                  id: `m${i}`,
                  label: `M${i + 1}`,
                  color: MOTOR_COLORS[i],
                  x: t,
                  y,
                  width: 1.4,
                }))}
              />
            </Panel>

            <Panel
              title="Gyro FFT · vibration & propwash"
              right={<span className="badge badge-amber num">peak {detail.fft.peak_noise_hz.toFixed(0)} Hz</span>}
            >
              <LineChart
                height={240}
                xLabel="frequency (Hz)"
                yLabel="power (dB)"
                vMarkers={[
                  {
                    value: detail.fft.peak_noise_hz,
                    label: `${detail.fft.peak_noise_hz.toFixed(0)} Hz`,
                    color: COLORS.amber,
                  },
                ]}
                series={[
                  { id: 'fr', label: 'Roll', color: COLORS.cyan, x: detail.fft.freq_hz, y: detail.fft.gyro_roll_db },
                  {
                    id: 'fp',
                    label: 'Pitch',
                    color: COLORS.violet,
                    x: detail.fft.freq_hz,
                    y: detail.fft.gyro_pitch_db,
                  },
                  { id: 'fy', label: 'Yaw', color: COLORS.emerald, x: detail.fft.freq_hz, y: detail.fft.gyro_yaw_db },
                ]}
              />
              <p className="mt-2 text-[12px] text-[#94a3b8]">
                A tall narrow spike means a resonance (loose prop, bent shaft, frame flex) — raise the D-term low-pass
                or fix the hardware. Broad low-frequency energy below ~100 Hz is propwash from flying through your own
                turbulence.
              </p>
            </Panel>
          </>
        )}
      </div>
    </div>
  );
}
