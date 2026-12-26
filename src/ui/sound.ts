// Sound, off until asked for. Everything is synthesised, so there is nothing to download:
// a quiet room tone, a rush of air that follows the camera, and four short signals.
import type { Stage } from '../engine/stage';
import type { Tools } from './demos';

type Name = Parameters<Tools['play']>[0];

export class Sound {
  on = false;
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private air!: GainNode;
  private tone!: BiquadFilterNode;
  private last = 0;

  private build() {
    const ctx = (this.ctx = new AudioContext());
    this.out = new GainNode(ctx, { gain: 0 });
    this.out.connect(new DynamicsCompressorNode(ctx, { threshold: -18, ratio: 4 })).connect(ctx.destination);

    // Two seconds of noise, looped, shaped by a filter that opens as the camera speeds up
    const noise = new AudioBuffer({ length: ctx.sampleRate * 2, sampleRate: ctx.sampleRate });
    const d = noise.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) d[i] = b = b * 0.96 + (Math.random() * 2 - 1) * 0.12;
    const src = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
    this.tone = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 180, Q: 0.7 });
    this.air = new GainNode(ctx, { gain: 0.02 });
    src.connect(this.tone).connect(this.air).connect(this.out);
    src.start();

    for (const [f, g] of [[98, 0.012], [146.8, 0.008], [220.5, 0.004]] as const) {
      const o = new OscillatorNode(ctx, { frequency: f });
      const lfo = new OscillatorNode(ctx, { frequency: 0.05 + f / 4000 });
      const depth = new GainNode(ctx, { gain: g * 0.6 });
      const gain = new GainNode(ctx, { gain: g });
      lfo.connect(depth).connect(gain.gain);
      o.connect(gain).connect(this.out);
      o.start();
      lfo.start();
    }
  }

  async set(on: boolean) {
    this.on = on;
    if (on && !this.ctx) this.build();
    if (!this.ctx) return;
    if (on) await this.ctx.resume();
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(on ? 0.9 : 0, t, on ? 0.35 : 0.08);
    if (!on) setTimeout(() => !this.on && void this.ctx!.suspend(), 600);
    else this.play('good');
  }

  private note(freq: number, at: number, length: number, level: number, type: OscillatorType = 'sine', bend = 1) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + at;
    const o = new OscillatorNode(ctx, { frequency: freq, type });
    const g = new GainNode(ctx, { gain: 0 });
    o.frequency.exponentialRampToValueAtTime(freq * bend, t + length);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + length + 0.02);
  }

  play(name: Name) {
    if (!this.on || !this.ctx) return;
    const now = performance.now();
    if (name === 'tick' && now - this.last < 45) return;
    this.last = now;
    if (name === 'tick') this.note(1900, 0, 0.035, 0.05, 'triangle', 0.7);
    else if (name === 'soft') this.note(620, 0, 0.12, 0.05, 'sine', 1.25);
    else if (name === 'good') {
      this.note(587, 0, 0.28, 0.06);
      this.note(880, 0.09, 0.42, 0.055);
    } else {
      this.note(220, 0, 0.22, 0.08, 'triangle', 0.72);
    }
  }

  /** Air rushing past, louder and brighter the faster the camera moves. */
  follow(stage: Stage) {
    let k = 0;
    let x = 0;
    let y = 0;
    let v = 0;
    stage.on('frame', ({ cam, dt }) => {
      if (this.on && this.ctx && k) {
        const moved = (Math.hypot(cam.x - x, cam.y - y) * cam.k) / stage.view.w;
        // Several screens in one frame is a step to the next column, which nobody sees
        const speed = (Math.abs(Math.log(cam.k / k)) * 1.6 + (moved > 4 ? 0 : moved)) / (dt / 1000);
        v += (Math.min(3, speed) - v) * 0.12;
        const t = this.ctx.currentTime;
        this.air.gain.setTargetAtTime(0.02 + v * 0.16, t, 0.05);
        this.tone.frequency.setTargetAtTime(180 + v * 620, t, 0.06);
      }
      [k, x, y] = [cam.k, cam.x, cam.y];
    });
  }
}
