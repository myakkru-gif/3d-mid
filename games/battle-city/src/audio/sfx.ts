import type { GameEvent } from '../core/types';

class RetroAudio {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  public muted = false;

  public unlock(): void {
    if (this.muted) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 0.5;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainLevel = 0.12,
    delay = 0,
  ): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

    gain.gain.setValueAtTime(gainLevel, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  private playNoise(duration: number, filterFreq: number, gainLevel = 0.16): void {
    if (this.muted || !this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.frequency.exponentialRampToValueAtTime(120, now + duration);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainLevel, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + duration);
  }

  public playEvents(events: GameEvent[]): void {
    if (this.muted || events.length === 0) return;
    for (const ev of events) {
      switch (ev.type) {
        case 'shoot':
          if (ev.isAp) {
            this.playTone(760, 140, 0.15, 'sawtooth', 0.13);
          } else {
            this.playTone(520, 180, 0.09, 'square', 0.08);
          }
          break;
        case 'brick_break':
          this.playNoise(0.07, 1400, 0.09);
          break;
        case 'steel_hit':
          this.playTone(1350, 920, 0.09, 'triangle', 0.1);
          break;
        case 'steel_break':
          this.playNoise(0.16, 2200, 0.16);
          this.playTone(620, 110, 0.15, 'sawtooth', 0.1);
          break;
        case 'hit':
          if (ev.outcome === 'ricochet') {
            this.playTone(1680, 1080, 0.11, 'triangle', 0.12);
          } else if (ev.outcome === 'crit') {
            this.playTone(340, 120, 0.12, 'sawtooth', 0.14);
            this.playNoise(0.1, 1800, 0.12);
          } else {
            this.playNoise(0.09, 1200, 0.11);
          }
          break;
        case 'explosion':
          this.playNoise(0.28, 900, 0.22);
          this.playTone(130, 42, 0.25, 'sawtooth', 0.12);
          break;
        case 'eagle_hit':
          this.playTone(240, 90, 0.2, 'sawtooth', 0.16);
          break;
        case 'powerup':
          this.playTone(523, 523, 0.07, 'square', 0.09, 0);
          this.playTone(659, 659, 0.07, 'square', 0.09, 0.06);
          this.playTone(784, 784, 0.07, 'square', 0.09, 0.12);
          this.playTone(1046, 1046, 0.12, 'square', 0.1, 0.18);
          break;
        case 'ability':
          this.playTone(440, 880, 0.11, 'triangle', 0.1);
          break;
        case 'victory':
          this.playTone(523, 523, 0.1, 'square', 0.1, 0);
          this.playTone(659, 659, 0.1, 'square', 0.1, 0.11);
          this.playTone(784, 784, 0.1, 'square', 0.1, 0.22);
          this.playTone(1046, 1046, 0.24, 'square', 0.11, 0.33);
          break;
        case 'gameover':
          this.playTone(392, 349, 0.16, 'sawtooth', 0.12, 0);
          this.playTone(349, 293, 0.16, 'sawtooth', 0.12, 0.18);
          this.playTone(261, 130, 0.35, 'sawtooth', 0.14, 0.36);
          break;
      }
    }
  }
}

export const retroAudio = new RetroAudio();
