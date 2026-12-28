/**
 * The sound of a split, made from the song that is being split. The music winds down like a stopped platter. At the break the drums
 * are back, then bass, the rest and the voice, each on its own beat and each staying in, until the whole song stands and rings out.
 * All four come from one stretch of the song, so what you hear is the arrangement itself, put together again.
 */
import type { Grid } from "../engine/types.ts";
import { PEAK_RATE, type Peaks } from "./peaks.ts";

/** seconds from the key to the moment the rock breaks; the picture uses the same */
export const BREAK = 0.62;
const ORDER = [0, 1, 2, 3]; // drums, bass, other, vocals: STEMS order
const PAN = [-0.12, 0.08, -0.22, 0.16];

export interface Stretch {
  /** where it starts, in seconds, and the time between two entries */
  at: number;
  step: number;
  length: number;
}

/** The two bars where most layers are properly there. A drop wins against a place that is only as good. */
export function choose(peaks: Peaks, grid: Grid, duration: number, drops: number[]): Stretch | null {
  const beat = 60 / grid.bpm, step = beat > 0.52 ? beat / 2 : beat < 0.27 ? beat * 2 : beat, length = step * 9;
  let best: Stretch | null = null, most = 0;
  for (const i of grid.downbeats) {
    const at = grid.beats[i];
    if (at === undefined || at < 1.2 || at + length > duration) continue;
    let score = drops.some((d) => Math.abs(d - at) < 0.1) ? 0.35 : 0;
    for (const k of ORDER) {
      const p = peaks.of(k), top = peaks.top(k);
      if (!p || !top) continue;
      // what counts for a layer is the time from its own entry on
      const from = Math.floor((at + k * step) * PEAK_RATE), to = Math.floor((at + length) * PEAK_RATE);
      let sum = 0;
      for (let j = from; j < to; j++) sum += p[j] ?? 0;
      score += Math.sqrt(sum / (to - from) / top);
    }
    if (score > most) [most, best] = [score, { at, step, length }];
  }
  return best;
}

type Pcm = [Int16Array, Int16Array];
export interface Parts extends Stretch {
  /** per layer: `lead` seconds before the stretch, then the stretch */
  layers: Pcm[];
  lead: number;
}

const HEADROOM = 1.5;
let hall: { ctx: BaseAudioContext; buffer: AudioBuffer } | null = null;
/** A dark, medium room: noise that dies away, duller as it goes. */
function room(ctx: BaseAudioContext): AudioBuffer {
  if (hall?.ctx === ctx) return hall.buffer;
  const n = Math.round(ctx.sampleRate * 1.6), buffer = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buffer.getChannelData(c);
    let low = 0;
    for (let i = 0; i < n; i++) {
      low += (Math.random() * 2 - 1 - low) * (0.5 * Math.exp((-3 * i) / n) + 0.04);
      d[i] = low * Math.exp((-6.5 * i) / n) * Math.min(1, i / 300);
    }
  }
  hall = { ctx, buffer };
  return buffer;
}

/** Plays it. `late` is how much of the wind-down has already passed. Returns a way to stop. */
export function breakUp(ctx: BaseAudioContext, parts: Parts, level: number, late = 0, calm = false): () => void {
  const now = ctx.currentTime + 0.01, hit = now + BREAK - late, { step } = parts, rate = 44100, end = hit + 8 * step;
  const out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), echo = ctx.createConvolver(), low = ctx.createBiquadFilter(), hold = ctx.createDynamicsCompressor();
  low.type = "highpass";
  low.frequency.value = 28;
  hold.threshold.value = -5;
  hold.knee.value = 4;
  hold.ratio.value = 14;
  hold.attack.value = 0.002;
  hold.release.value = 0.12;
  echo.buffer = room(ctx);
  wet.gain.value = 0.16;
  out.gain.value = level * (calm ? 0.55 : 0.86);
  dry.connect(low);
  dry.connect(echo).connect(wet).connect(low);
  low.connect(hold).connect(out).connect(ctx.destination);
  const buffers = parts.layers.map((pcm) => {
    const b = ctx.createBuffer(2, Math.max(1, pcm[0].length), rate);
    pcm.forEach((x, c) => {
      const d = b.getChannelData(c);
      for (let i = 0; i < x.length; i++) d[i] = (x[i] * HEADROOM) / 32768;
    });
    return b;
  });

  // the platter stops: everything slows and sinks, and the room keeps the last of it
  const down = ctx.createGain(), dull = ctx.createBiquadFilter(), stop = hit - 0.05;
  dull.type = "lowpass";
  dull.frequency.setValueAtTime(15000, now);
  dull.frequency.exponentialRampToValueAtTime(500, stop);
  down.gain.setValueAtTime(0, now);
  down.gain.linearRampToValueAtTime(0.85, now + 0.03);
  down.gain.setValueAtTime(0.85, stop - 0.12);
  down.gain.linearRampToValueAtTime(0, stop);
  down.connect(dull).connect(dry);
  for (const b of buffers) {
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.playbackRate.setValueAtTime(1, now);
    s.playbackRate.setTargetAtTime(0.06, now + 0.04, 0.2);
    s.connect(down);
    s.start(now, Math.max(0, parts.lead - 0.42));
    s.stop(stop + 0.02);
  }

  // each layer runs from the break in time with the others, and is let in on its beat
  buffers.forEach((b, k) => {
    const s = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner(), t = hit + k * step;
    s.buffer = b;
    p.pan.setValueAtTime(PAN[k] * 3, t);
    p.pan.linearRampToValueAtTime(0, hit + 4 * step); // they come from their own sides and meet in the middle
    g.gain.setValueAtTime(0, hit);
    g.gain.setValueAtTime(0, Math.max(hit, t - 0.006));
    g.gain.linearRampToValueAtTime(k === 3 ? 1.1 : 1, t + (k === 0 ? 0.002 : 0.012));
    g.gain.setValueAtTime(k === 3 ? 1.1 : 1, hit + 5.5 * step);
    g.gain.setTargetAtTime(0, hit + 5.5 * step, step * 0.75);
    s.connect(g).connect(p).connect(dry);
    s.start(hit, parts.lead);
    s.stop(end + 0.3);
    if (!calm) thud(ctx, dry, t, k);
  });
  wet.gain.setValueAtTime(0.16, hit + 4 * step);
  wet.gain.linearRampToValueAtTime(0.42, hit + 6 * step);

  return () => {
    const t = ctx.currentTime;
    out.gain.cancelScheduledValues(t);
    out.gain.setTargetAtTime(0, t, 0.02);
    window.setTimeout(() => out.disconnect(), 200);
  };
}

/** Weight under each entry: something heavy coming to rest, felt more than heard. The first one is the break. */
function thud(ctx: BaseAudioContext, to: AudioNode, t: number, k: number) {
  const o = ctx.createOscillator(), g = ctx.createGain(), first = k === 0, long = first ? 0.6 : 0.2;
  o.frequency.setValueAtTime(first ? 92 : 78, t);
  o.frequency.exponentialRampToValueAtTime(first ? 33 : 46, t + long * 0.5);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(first ? 0.55 : 0.2, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0004, t + long);
  o.connect(g).connect(to);
  o.start(t);
  o.stop(t + long + 0.02);
}
