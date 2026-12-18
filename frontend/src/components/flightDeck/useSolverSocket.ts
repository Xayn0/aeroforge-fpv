/**
 * Connects the flight deck to the Python solver over /ws/sim (auto-reconnects; the local solver
 * covers gaps) and pauses the server session while the flight deck is hidden.
 */
import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { SimWebSocketClient } from '../../api/client';
import type { DroneAudioEngine } from '../../sim/audioEngine';
import type { SimState } from '../../types/drone';

interface LiveRef {
  solver: 'python' | 'local';
  hover: number;
  armed: boolean;
  wsState: null | { state: SimState; rtt: number; t: number };
}

interface Options {
  ws: SimWebSocketClient;
  audio: DroneAudioEngine;
  active: boolean;
  live: MutableRefObject<LiveRef>;
  lastWsIdsRef: MutableRefObject<{ droneId: string; envId: string }>;
  setRecording: Dispatch<SetStateAction<{ active: boolean; samples: number }>>;
  setWsConnected: (c: boolean) => void;
  setArmed: (a: boolean) => void;
  notify: (text: string, tone?: 'info' | 'ok' | 'warn' | 'error') => void;
}

export function useSolverSocket({
  ws,
  audio,
  active,
  live,
  lastWsIdsRef,
  setRecording,
  setWsConnected,
  setArmed,
  notify,
}: Options): void {
  // WebSocket to the Python solver (auto-reconnects; local RK4 covers gaps).
  useEffect(() => {
    ws.connect(
      (state, rttMs, rec, hoverThrottle) => {
        live.current.wsState = { state, rtt: rttMs, t: performance.now() };
        if (hoverThrottle !== undefined && live.current.solver === 'python') live.current.hover = hoverThrottle;
        setRecording((prev) =>
          prev.active === rec.active && prev.samples === rec.sample_count
            ? prev
            : { active: rec.active, samples: rec.sample_count },
        );
      },
      (connected) => {
        // Every (re)connection starts a fresh server session: the first config must carry drone_id + env_id.
        lastWsIdsRef.current = { droneId: '', envId: '' };
        setWsConnected(connected);
        if (!connected) live.current.wsState = null;
      },
      (session) => notify(`Blackbox saved · ${session.label || 'flight'} (${session.duration_s.toFixed(1)} s)`, 'ok'),
      (ack) => {
        if (live.current.solver === 'python') live.current.hover = ack.hover_throttle;
      },
      (detail) => notify(detail, 'error'),
    );
    return () => ws.disconnect();
  }, [ws, notify, live, lastWsIdsRef, setRecording, setWsConnected]);

  // Freeze the authoritative solver while the Flight Deck is not visible (other workspace / hidden tab)
  // and disarm, so the drone can never keep flying off with no pilot input.
  useEffect(() => {
    const sync = () => {
      const paused = !active || document.hidden;
      ws.sendPause(paused);
      if (paused) {
        live.current.armed = false;
        setArmed(false);
        audio.silence();
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [active, ws, audio, setArmed, live]);
}
