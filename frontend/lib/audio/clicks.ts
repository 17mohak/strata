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
}
