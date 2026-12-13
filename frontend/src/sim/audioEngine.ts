import type { ControllerArch, DroneCategory, SimState } from '../types/drone';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

interface MotorVoice {
  osc: OscillatorNode;
  subOsc: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

interface AcousticProfile {
  bladeCount: number;
  pitchScale: number;
  baseQ: number;
  oscType: OscillatorType;
  subRatio: number;
  gainScale: number;
}

const ACOUSTIC_PROFILES: Record<DroneCategory, AcousticProfile> = {
  diy_arduino: {
    bladeCount: 2,
    pitchScale: 1.45, // Brushed coreless whine + 490 Hz PWM carrier shimmer
    baseQ: 3.4,
    oscType: 'sawtooth',
    subRatio: 0.5,
    gainScale: 0.14,
  },
  tinywhoop: {
    bladeCount: 3,
    pitchScale: 1.15, // High tinywhoop mosquito buzz
    baseQ: 2.8,
    oscType: 'sawtooth',
    subRatio: 0.5,
    gainScale: 0.12,
  },
  cinewhoop: {
    bladeCount: 4,
    pitchScale: 0.72, // Ducted resonant mid-whoosh
    baseQ: 4.0,
    oscType: 'triangle',
    subRatio: 0.5,
    gainScale: 0.16,
  },
  toothpick: {
    bladeCount: 2,
    pitchScale: 0.92,
    baseQ: 2.4,
    oscType: 'sawtooth',
    subRatio: 0.5,
    gainScale: 0.15,
  },
  freestyle: {
    bladeCount: 3,
    pitchScale: 0.88, // Iconic 5" 6S tri-blade scream
    baseQ: 2.2,
    oscType: 'sawtooth',
    subRatio: 0.5,
    gainScale: 0.17,
  },
  longrange: {
    bladeCount: 2,
    pitchScale: 0.65, // Deep 7" low hum
    baseQ: 1.8,
    oscType: 'triangle',
    subRatio: 0.5,
    gainScale: 0.18,
  },
};

export class DroneAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private motors: MotorVoice[] = [];
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private propwashFilter: BiquadFilterNode | null = null;
  private propwashGain: GainNode | null = null;

  private muted = false;
  private volume = 0.45;
  private initialized = false;
  private lastCategory: DroneCategory = 'freestyle';
  private lastImpactMs = 0;

  public unlock(): void {
    this.ensureContext();
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Browser may require another user gesture
      });
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(vol: number): void {
    this.volume = clamp(vol, 0, 1);
    this.applyMasterGain();
  }

  public getVolume(): number {
    return this.volume;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
  }

  private ensureContext(): boolean {
    if (this.initialized && this.ctx) return true;
    if (typeof window === 'undefined') return false;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(ctx.destination);
      this.masterGain = master;

      // 4 Motor Oscillator + Bandpass Layers (slight detune per motor creates realistic FPV beat!)
      const detunes = [-7, 5, -3, 9];
      this.motors = [];
      for (let i = 0; i < 4; i++) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = 180;
        osc.detune.value = detunes[i];

        const subOsc = ctx.createOscillator();
        subOsc.type = 'triangle';
        subOsc.frequency.value = 90;
        subOsc.detune.value = detunes[i] * 0.5;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 320;
        filter.Q.value = 2.4;

        const gain = ctx.createGain();
        gain.gain.value = 0;

        osc.connect(filter);
        subOsc.connect(filter);
        filter.connect(gain);
        gain.connect(master);

        osc.start();
        subOsc.start();
        this.motors.push({ osc, subOsc, filter, gain });
      }

      // Shared white-noise buffer for wind rush & propwash flutter
      const bufferLen = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferLen, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferLen; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const windNoise = ctx.createBufferSource();
      windNoise.buffer = noiseBuffer;
      windNoise.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 500;
      windFilter.Q.value = 0.85;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windNoise.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windNoise.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      const pwNoise = ctx.createBufferSource();
      pwNoise.buffer = noiseBuffer;
      pwNoise.loop = true;
      const pwFilter = ctx.createBiquadFilter();
      pwFilter.type = 'bandpass';
      pwFilter.frequency.value = 240;
      pwFilter.Q.value = 3.2;
      const pwGain = ctx.createGain();
      pwGain.gain.value = 0;
      pwNoise.connect(pwFilter);
      pwFilter.connect(pwGain);
      pwGain.connect(master);
      pwNoise.start();
      this.propwashFilter = pwFilter;
      this.propwashGain = pwGain;

      this.initialized = true;
      return true;
    } catch {
      return false;
    }
  }

  public update(
    state: SimState,
    droneCategory: DroneCategory = 'freestyle',
    arch?: ControllerArch,
  ): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;

    const category: DroneCategory = arch === 'arduino_ymfc' ? 'diy_arduino' : droneCategory;
    const profile = ACOUSTIC_PROFILES[category] ?? ACOUSTIC_PROFILES.freestyle;
    const now = this.ctx.currentTime;

    if (category !== this.lastCategory) {
      for (const m of this.motors) {
        m.osc.type = profile.oscType;
        m.filter.Q.setTargetAtTime(profile.baseQ, now, 0.05);
      }
      this.lastCategory = category;
    }

    for (let i = 0; i < 4; i++) {
      const m = this.motors[i];
      const rpm = Math.max(0, state.motor_rpm[i] || 0);
      const norm = clamp(state.motor_norm[i] || 0, 0, 1);

      if (!state.armed && rpm < 120) {
        m.gain.gain.setTargetAtTime(0, now, 0.04);
        continue;
      }

      // Blade pass frequency: (RPM / 60) * bladeCount * pitchScale
      const bpf = clamp((rpm / 60) * profile.bladeCount * profile.pitchScale, 75, 2900);
      m.osc.frequency.setTargetAtTime(bpf, now, 0.02);
      m.subOsc.frequency.setTargetAtTime(bpf * profile.subRatio, now, 0.02);
      m.filter.frequency.setTargetAtTime(clamp(bpf * 1.45, 160, 4800), now, 0.025);

      const level = profile.gainScale * (0.25 + 0.75 * Math.pow(norm, 0.8)) * (state.armed ? 1 : 0.35);
      m.gain.gain.setTargetAtTime(clamp(level, 0, 0.28), now, 0.025);
    }

    // Wind rush scales smoothly with airspeed
    if (this.windFilter && this.windGain) {
      const speedNorm = clamp(state.speed_ms / 38, 0, 1);
      this.windFilter.frequency.setTargetAtTime(280 + speedNorm * 1450, now, 0.05);
      this.windGain.gain.setTargetAtTime(speedNorm * speedNorm * 0.22, now, 0.05);
    }

    // Propwash flutter
    if (this.propwashFilter && this.propwashGain) {
      const pw = clamp(state.propwash_intensity, 0, 1);
      const flutter = 0.65 + 0.35 * Math.sin(now * 68);
      this.propwashFilter.frequency.setTargetAtTime(180 + pw * 320, now, 0.03);
      this.propwashGain.gain.setTargetAtTime(pw * 0.24 * flutter, now, 0.03);
    }

    if (state.collided && state.impact_intensity > 0.18) {
      this.playImpactSound(state.impact_intensity);
    }
  }

  /** Smoothly ramp motor, propwash and wind voices to silence (view hidden, disarmed, crashed). */
  public silence(): void {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (const m of this.motors) m.gain.gain.setTargetAtTime(0, now, 0.04);
    this.windGain?.gain.setTargetAtTime(0, now, 0.05);
    this.propwashGain?.gain.setTargetAtTime(0, now, 0.04);
  }

  public playArmChime(arch: ControllerArch, armed: boolean): void {
    if (this.muted) return;
    if (!this.ensureContext() || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const now = this.ctx.currentTime;
    // BLHeli_S iconic 3-note chime vs 8-bit Arduino piezo buzzer
    const notes =
      arch === 'arduino_ymfc'
        ? armed
          ? [987.77, 1318.51] // B5 -> E6 square buzzer
          : [1318.51, 783.99]
        : armed
          ? [1046.5, 1318.5, 1568.0, 2093.0] // C6 E6 G6 C7 BLHeli_S arming melody
          : [1568.0, 1174.66, 880.0]; // Descending disarm

    const wave: OscillatorType = arch === 'arduino_ymfc' ? 'square' : 'triangle';
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const start = now + idx * 0.075;
      const dur = 0.068;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(arch === 'arduino_ymfc' ? 0.12 : 0.18, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + dur + 0.01);
    });
  }

  public playGateChime(gateIndex: number, isFinish = false): void {
    if (this.muted) return;
    if (!this.ensureContext() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const pentatonic = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];
    const baseFreq = pentatonic[Math.abs(gateIndex) % pentatonic.length];
    const chord = isFinish ? [baseFreq, baseFreq * 1.25, baseFreq * 1.5, baseFreq * 2] : [baseFreq, baseFreq * 1.5];

    chord.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const start = now + i * 0.045;
      const dur = isFinish ? 0.34 : 0.16;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });
  }

  public playImpactSound(intensity: number): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastImpactMs < 140) return;
    this.lastImpactMs = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140 + intensity * 90, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.11);

    const amp = clamp(intensity * 0.35, 0.05, 0.38);
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public dispose(): void {
    for (const m of this.motors) {
      try {
        m.osc.stop();
        m.subOsc.stop();
        m.osc.disconnect();
        m.subOsc.disconnect();
        m.filter.disconnect();
        m.gain.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.motors = [];
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
    this.windFilter = null;
    this.windGain = null;
    this.propwashFilter = null;
    this.propwashGain = null;
    this.initialized = false;
  }
}
