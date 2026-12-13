from __future__ import annotations

import math

import numpy as np

from app.models import BlackboxFFTResult, BlackboxSample


def analyze_blackbox(
    samples: list[BlackboxSample],
    sample_rate_hz: float = 60.0,
) -> BlackboxFFTResult:
    """Perform Hann-windowed rFFT noise spectrum analysis and flight tracking KPIs."""
    n = len(samples)
    if n == 0:
        return BlackboxFFTResult(
            freq_hz=[],
            gyro_roll_db=[],
            gyro_pitch_db=[],
            gyro_yaw_db=[],
            peak_noise_hz=0.0,
            tracking_rmse_dps=[0.0, 0.0, 0.0],
            max_g_force=0.0,
            peak_current_a=0.0,
            min_voltage=0.0,
            sample_count=0,
            duration_s=0.0,
        )

    fs = float(sample_rate_hz) if sample_rate_hz > 0.0 else 60.0
    timestamps = np.array([s.t_s for s in samples], dtype=np.float64)
    duration_s = float(max(0.0, timestamps[-1] - timestamps[0])) if n >= 2 else 0.0
    if duration_s <= 0.0 and n >= 2:
        duration_s = float((n - 1) / fs)

    gyro = np.array([s.gyro_dps for s in samples], dtype=np.float64)        # (n, 3)
    setpoint = np.array([s.setpoint_dps for s in samples], dtype=np.float64)  # (n, 3)
    g_forces = np.array([s.g_force for s in samples], dtype=np.float64)
    currents = np.array([s.current_a for s in samples], dtype=np.float64)
    voltages = np.array([s.voltage for s in samples], dtype=np.float64)

    err = setpoint - gyro
    rmse = np.sqrt(np.mean(err * err, axis=0))

    if n < 2:
        return BlackboxFFTResult(
            freq_hz=[0.0],
            gyro_roll_db=[-120.0],
            gyro_pitch_db=[-120.0],
            gyro_yaw_db=[-120.0],
            peak_noise_hz=0.0,
            tracking_rmse_dps=[round(float(x), 3) for x in rmse],
            max_g_force=round(float(np.max(g_forces)), 3),
            peak_current_a=round(float(np.max(currents)), 3),
            min_voltage=round(float(np.min(voltages)), 3),
            sample_count=n,
            duration_s=round(duration_s, 4),
        )

    # If timestamps are uneven (>2% dt jitter), resample onto a uniform grid before rFFT
    fs_fft = fs
    gyro_for_fft = gyro
    if timestamps[-1] > timestamps[0]:
        dts = np.diff(timestamps)
        if np.all(dts >= 0.0):
            t_span = float(timestamps[-1] - timestamps[0])
            dt_mean = t_span / float(n - 1)
            rel_jitter = float(np.max(np.abs(dts - dt_mean)) / max(dt_mean, 1e-12))
            if rel_jitter > 0.02:
                t_uniform = np.linspace(float(timestamps[0]), float(timestamps[-1]), n, dtype=np.float64)
                if np.any(dts == 0.0):
                    uniq_t, uniq_idx = np.unique(timestamps, return_index=True)
                    if len(uniq_t) >= 2:
                        gyro_for_fft = np.column_stack(
                            [np.interp(t_uniform, uniq_t, gyro[uniq_idx, ax]) for ax in range(3)]
                        )
                        fs_fft = float(n - 1) / t_span
                else:
                    gyro_for_fft = np.column_stack(
                        [np.interp(t_uniform, timestamps, gyro[:, ax]) for ax in range(3)]
                    )
                    fs_fft = float(n - 1) / t_span

    window = np.hanning(n)
    win_norm = max(float(np.sum(window)) / 2.0, 1e-9)
    freq_hz = np.fft.rfftfreq(n, d=1.0 / fs_fft)

    specs: list[np.ndarray] = []
    specs_db: list[list[float]] = []
    for ax in range(3):
        sig = gyro_for_fft[:, ax] - float(np.mean(gyro_for_fft[:, ax]))
        mag = np.abs(np.fft.rfft(sig * window)) / win_norm
        specs.append(mag)
        db = 20.0 * np.log10(np.maximum(mag, 1e-6))
        specs_db.append([round(float(v), 3) for v in db])

    # Combined spectral energy across all 3 gyro axes to find peak noise frequency (excluding DC)
    combined_power = specs[0] ** 2 + specs[1] ** 2 + specs[2] ** 2
    if len(freq_hz) > 1:
        # Prefer frequencies >= 1.0 Hz if present, else any non-DC bin
        non_dc = np.where(freq_hz >= 1.0)[0]
        if len(non_dc) == 0:
            non_dc = np.arange(1, len(freq_hz))
        peak_idx = int(non_dc[int(np.argmax(combined_power[non_dc]))])
        peak_noise_hz = float(freq_hz[peak_idx])
    else:
        peak_noise_hz = 0.0

    if not math.isfinite(peak_noise_hz):
        peak_noise_hz = 0.0

    return BlackboxFFTResult(
        freq_hz=[round(float(f), 4) for f in freq_hz],
        gyro_roll_db=specs_db[0],
        gyro_pitch_db=specs_db[1],
        gyro_yaw_db=specs_db[2],
        peak_noise_hz=round(peak_noise_hz, 3),
        tracking_rmse_dps=[round(float(x), 3) for x in rmse],
        max_g_force=round(float(np.max(g_forces)), 3),
        peak_current_a=round(float(np.max(currents)), 3),
        min_voltage=round(float(np.min(voltages)), 3),
        sample_count=n,
        duration_s=round(duration_s, 4),
    )
