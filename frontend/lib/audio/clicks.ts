/**
 * The sounds of the hardware itself, synthesised: a short noise burst through a resonance or two is
 * what a small mechanism sounds like. They stay silent while music plays, so they never sit on top
 * of the song.
 */
type Kind = "press" | "release" | "detent" | "toggle" | "slide" | "stop";

const VOICES: Record<Kind, { f: number[]; q: number; ms: number; level: number }> = {
  press: { f: [1900, 520], q: 5, ms: 16, level: 0.5 },
  release: { f: [2700, 800], q: 5, ms: 11, level: 0.26 },
  detent: { f: [4200], q: 8, ms: 5, level: 0.16 },
  toggle: { f: [2300, 950, 260], q: 7, ms: 26, level: 0.6 },
  slide: { f: [3100, 1200], q: 3, ms: 14, level: 0.3 },
  stop: { f: [700, 180], q: 3, ms: 30, level: 0.4 },
};

export class Clicks {
  enabled = true;
  quiet: () => boolean = () => false;
  private noise: AudioBuffer;
  private last = 0;
  private readonly ctx: AudioContext;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.noise = ctx.createBuffer(1, 4410, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  play(kind: Kind) {
    const { ctx } = this;
    if (!this.enabled || this.quiet() || ctx.state !== "running") return;
    const v = VOICES[kind], t = ctx.currentTime;
    if (kind === "detent" && t - this.last < 0.012) return;
    this.last = t;
    const src = ctx.createBufferSource(), env = ctx.createGain();
    src.buffer = this.noise;
    src.loop = true;
    src.loopStart = Math.random() * 0.05;
    env.gain.setValueAtTime(v.level * (0.85 + Math.random() * 0.3), t);
    env.gain.exponentialRampToValueAtTime(0.0008, t + v.ms / 1000);
    for (const f of v.f) {
      const b = ctx.createBiquadFilter();
      b.type = "bandpass";
      b.frequency.value = f * (0.96 + Math.random() * 0.08);
      b.Q.value = v.q;
      src.connect(b).connect(env);
    }
    env.connect(ctx.destination);
    src.start(t);
    src.stop(t + v.ms / 1000 + 0.02);
  }

  /** The split: a crack, then the weight of it. */
  crack(reduced = false) {
    const { ctx } = this;
    if (!this.enabled || ctx.state !== "running") return;
    const t = ctx.currentTime, out = ctx.createGain();
    out.gain.value = reduced ? 0.25 : 0.8;
    out.connect(ctx.destination);
    // rumble rising into the break
    const low = ctx.createOscillator(), lg = ctx.createGain();
    low.type = "sine";
    low.frequency.setValueAtTime(34, t);
    low.frequency.exponentialRampToValueAtTime(58, t + 0.62);
    low.frequency.exponentialRampToValueAtTime(27, t + 1.7);
    lg.gain.setValueAtTime(0.0001, t);
    lg.gain.exponentialRampToValueAtTime(0.35, t + 0.6);
    lg.gain.exponentialRampToValueAtTime(0.9, t + 0.66);
    lg.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
    low.connect(lg).connect(out);
    low.start(t);
    low.stop(t + 2);
    // stone snapping: a cluster of sharp grains, dense at the break and thinning out as debris
    const grains = reduced ? 4 : 46;
    for (let i = 0; i < grains; i++) {
      const at = i < 9 ? t + 0.1 + i * 0.055 : t + 0.64 + Math.pow(Math.random(), 2.4) * 0.95;
      const big = i >= 9 && i < 16;
      const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner();
      s.buffer = this.noise;
      b.type = "bandpass";
      b.frequency.value = big ? 160 + Math.random() * 500 : 900 + Math.random() * 5200;
      b.Q.value = big ? 1.2 : 6;
      p.pan.value = Math.random() * 1.6 - 0.8;
      const len = big ? 0.12 : 0.012 + Math.random() * 0.03;
      g.gain.setValueAtTime(big ? 1.5 : (i < 9 ? 0.16 : 0.5) * Math.random() + 0.05, at);
      g.gain.exponentialRampToValueAtTime(0.0005, at + len);
      s.connect(b).connect(g).connect(p).connect(out);
      s.start(at, Math.random() * 0.06, len + 0.01);
    }
  }
}
