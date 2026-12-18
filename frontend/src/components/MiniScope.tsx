import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Ref } from 'react';

export interface MiniScopeHandle {
  /** Push one 60 Hz sample (setpoint & gyro in °/s, pilot order roll/pitch/yaw) and redraw immediately. */
  push: (setpoint: readonly [number, number, number], gyro: readonly [number, number, number]) => void;
  clear: () => void;
}

const N = 300; // ≈ 5 s at 60 Hz
const AXES = ['Roll', 'Pitch', 'Yaw'] as const;

/**
 * Setpoint-vs-gyro oscilloscope drawn straight onto a <canvas>.
 * It bypasses React state entirely so it stays smooth at the full sim rate.
 */
export default function MiniScope({ ref, className = '' }: { ref?: Ref<MiniScopeHandle>; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const spBuf = useRef(new Float32Array(N * 3));
  const gyBuf = useRef(new Float32Array(N * 3));
  const head = useRef(0);
  const count = useRef(0);
  const axisRef = useRef(0);
  const scaleRef = useRef(200);
  const [axis, setAxis] = useState(0);

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = cv.clientWidth;
    const cssH = cv.clientHeight;
    if (cssW === 0 || cssH === 0) return;
    if (cv.width !== Math.round(cssW * dpr) || cv.height !== Math.round(cssH * dpr)) {
      cv.width = Math.round(cssW * dpr);
      cv.height = Math.round(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const a = axisRef.current;
    const n = count.current;
    const start = (head.current - n + N) % N;

    // Auto-scale with slow decay so the trace doesn't jitter vertically.
    let peak = 40;
    for (let i = 0; i < n; i++) {
      const idx = ((start + i) % N) * 3 + a;
      peak = Math.max(peak, Math.abs(spBuf.current[idx]), Math.abs(gyBuf.current[idx]));
    }
    scaleRef.current += (peak * 1.15 - scaleRef.current) * 0.08;
    const range = Math.max(40, scaleRef.current);

    const midY = cssH / 2;
    const toY = (v: number) => midY - (v / range) * (cssH / 2 - 4);

    ctx.strokeStyle = 'rgba(148,163,184,0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY + 0.5);
    ctx.lineTo(cssW, midY + 0.5);
    ctx.stroke();

    const stepX = cssW / (N - 1);
    const trace = (buf: Float32Array, color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = (N - n + i) * stepX;
        const y = toY(buf[((start + i) % N) * 3 + a]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    trace(spBuf.current, '#f59e0b', 1.4);
    trace(gyBuf.current, '#22d3ee', 1.7);

    ctx.fillStyle = 'rgba(148,163,184,0.75)';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`±${range.toFixed(0)}°/s`, cssW - 4, 11);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      push(setpoint, gyro) {
        const h = head.current;
        for (let k = 0; k < 3; k++) {
          spBuf.current[h * 3 + k] = setpoint[k];
          gyBuf.current[h * 3 + k] = gyro[k];
        }
        head.current = (h + 1) % N;
        count.current = Math.min(N, count.current + 1);
        draw();
      },
      clear() {
        head.current = 0;
        count.current = 0;
        draw();
      },
    }),
    [draw],
  );

  useEffect(() => {
    axisRef.current = axis;
    draw();
  }, [axis, draw]);

  return (
    <div className={`card-glass overflow-hidden ${className}`}>
      <div className="flex items-center justify-between px-2.5 pt-1.5">
        <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-[#94a3b8]">
          Gyro scope
          <span className="inline-flex items-center gap-1 normal-case tracking-normal">
            <i className="inline-block h-[2px] w-3" style={{ background: '#f59e0b' }} />
            SP
          </span>
          <span className="inline-flex items-center gap-1 normal-case tracking-normal">
            <i className="inline-block h-[2px] w-3" style={{ background: '#22d3ee' }} />
            Gyro
          </span>
        </div>
        <div className="flex gap-0.5">
          {AXES.map((n, i) => (
            <button
              key={n}
              type="button"
              onClick={() => setAxis(i)}
              className="rounded px-1.5 text-[10.5px] font-semibold"
              style={{
                color: axis === i ? '#22d3ee' : '#94a3b8',
                background: axis === i ? 'rgba(34,211,238,0.12)' : 'transparent',
              }}
            >
              {n[0]}
            </button>
          ))}
        </div>
      </div>
      <canvas ref={canvasRef} className="block h-[84px] w-full" />
    </div>
  );
}
