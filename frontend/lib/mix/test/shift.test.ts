import assert from "node:assert/strict";
import { test } from "node:test";
import { STEMS } from "../../engine/types.ts";
import { lay, type Lay, type Layers } from "../render.ts";
import { Faster, Notes, Parts, Vocoder, type Read } from "../shift.ts";

const RATE = 44100, TOP = 30000;
type Signal = (i: number) => number;
const read = (f: Signal, g: Signal = f): Read => (at, frames, left, right) => {
  for (let i = 0; i < frames; i++) [left[i], right[i]] = [f(at + i), g(at + i)];
};
const sine = (hz: number, level = 0.4, phase = 0): Signal => (i) => level * Math.sin((2 * Math.PI * hz * i) / RATE + phase);
/** the same random number for the same place */
const noise = (i: number) => {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};
function play(v: Faster, frames: number): [Float32Array, Float32Array] {
  const L = new Float32Array(Math.ceil(frames / 1024) * 1024), R = L.slice();
  for (let i = 0; i < L.length; i += 1024) v.next(1024, L.subarray(i, i + 1024), R.subarray(i, i + 1024));
  return [L, R];
}
const same = (factor: number) => (u: number) => (u - Faster.EARLY) / factor;
/** Strength and phase of one frequency in a stretch of sound. */
function tone(x: Float32Array, hz: number, from = 8192, n = 65536) {
  let re = 0, im = 0, w = 0;
  for (let i = 0; i < n; i++) {
    const k = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / n) + 0.08 * Math.cos((4 * Math.PI * i) / n), a = (2 * Math.PI * hz * (from + i)) / RATE;
    re += k * x[from + i] * Math.cos(a);
    im -= k * x[from + i] * Math.sin(a);
    w += k;
  }
  return { level: (2 * Math.hypot(re, im)) / w, phase: Math.atan2(im, re) };
}
/** Average frequency near a guess, from how far the phase has turned between two stretches. */
function pitch(x: Float32Array, near: number): number {
  const n = 32768, gap = 8192, a = tone(x, near, 8192, n).phase, b = tone(x, near, 8192 + gap, n).phase, turn = b - a - 2 * Math.PI * Math.round((b - a) / (2 * Math.PI));
  return near + (turn / (2 * Math.PI)) * (RATE / gap);
}
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);
const loud = (x: Float32Array, from = 0, to = x.length) => Math.sqrt(x.subarray(from, to).reduce((s, v) => s + v * v, 0) / (to - from));

test("what rings and what is struck add up to the source", () => {
  const f: Signal = (i) => sine(330)(i) + (i % 11025 < 200 ? noise(i) * 0.5 : 0), p = new Parts(read(f), 0), a = [new Float32Array(1024), new Float32Array(1024)], b = [new Float32Array(1024), new Float32Array(1024)];
  for (let at = 0; at < 44100; at += 1024) {
    p.rings(at, 1024, a[0], a[1]);
    p.struck(at, 1024, b[0], b[1]);
    for (let i = 0; i < 1024; i++) assert.ok(Math.abs(a[0][i] + b[0][i] - f(at + i)) < 1e-6);
  }
});

test("a tone stays with what rings, a click with what is struck", (t) => {
  const quiet = (f: Signal, part: "rings" | "struck") => {
    const p = new Parts(read(f), 0), x = new Float32Array(44100), y = new Float32Array(44100);
    p[part](8192, 22050, x, y);
    return loud(x, 0, 22050) / loud(Float32Array.from({ length: 22050 }, (_, i) => f(8192 + i)));
  };
  const chord: Signal = (i) => [220, 277.2, 329.6, 440, 554.4].reduce((s, hz) => s + sine(hz, 0.1)(i), 0), clicks: Signal = (i) => (i % 9000 === 0 ? 0.9 : 0);
  const a = 20 * Math.log10(quiet(chord, "struck")), b = 20 * Math.log10(quiet(clicks, "rings"));
  t.diagnostic(`a chord leaves ${a.toFixed(0)} dB among the struck, clicks leave ${b.toFixed(0)} dB among what rings`);
  assert.ok(a < -40 && b < -10);
});

test("the pitch moves by exactly what was asked, and the level stays", (t) => {
  let off = 0, level = 0;
  for (const semitones of [-4, -3, -1, 2, 4]) for (const hz of [82.4, 440, 3000]) {
    const f = 2 ** (semitones / 12), [x] = play(new Faster(new Vocoder(read(sine(hz)), same(f)), f), 90000), goal = hz * f;
    off = Math.max(off, Math.abs(cents(pitch(x, goal), goal)));
    level = Math.max(level, Math.abs(20 * Math.log10(tone(x, goal).level / 0.4)));
  }
  t.diagnostic(`worst ${off.toFixed(3)} cents, ${level.toFixed(2)} dB`);
  assert.ok(off < 0.5 && level < 0.2);
});

test("both sides turn together, so a sound keeps its place", () => {
  const f = 2 ** (-3 / 12), [l, r] = play(new Faster(new Vocoder(read(sine(440, 0.4), sine(440, 0.2, 1)), same(f)), f), 90000);
  const a = tone(l, 440 * f), b = tone(r, 440 * f);
  assert.ok(Math.abs(b.level / a.level - 0.5) < 0.01);
  assert.ok(Math.abs(Math.cos(b.phase - a.phase) - Math.cos(1)) < 0.02);
});

test("low notes stay clean, and are as long as they were", (t) => {
  let worst = -99;
  for (const hz of [32.7, 41.2, 55]) for (const semitones of [-3, 2]) {
    const f = 2 ** (semitones / 12), voice: Signal = (i) => [1, 2, 3, 4].reduce((s, h) => s + sine(hz * h, 0.25 / h, h)(i), 0);
    const [x] = play(new Faster(new Notes(read(voice), same(f), RATE), f), 90000), from = 8192, n = 65536;
    const kept = [1, 2, 3, 4].reduce((s, h) => s + tone(x, hz * h * f, from, n).level ** 2 / 2, 0);
    // whatever is not one of the four partials
    worst = Math.max(worst, 10 * Math.log10(Math.abs(loud(x, from + n / 4, from + (3 * n) / 4) ** 2 - kept) / kept));
  }
  t.diagnostic(`everything else is ${worst.toFixed(0)} dB below the note`);
  assert.ok(worst < -20);
});

/** Four layers of a made-up song: clicks for drums, a bass, a chord with picks, and a voice. */
function song(seconds: number): Layers {
  const n = Math.round(seconds * RATE), make = (f: Signal): Layers[number] => [Int16Array.from({ length: n }, (_, i) => f(i) * TOP), Int16Array.from({ length: n }, (_, i) => f(i) * TOP)];
  return STEMS.map((s) => make({
    drums: (i: number) => (i % 22050 < 60 ? noise(i) * 0.8 : 0),
    bass: sine(55, 0.3),
    other: (i: number) => sine(440, 0.2)(i) + (i % 22050 < 60 ? noise(i + 9) * 0.5 : 0),
    vocals: sine(660, 0.2),
  }[s]));
}
const steady = (ratio = 1, a = 0): Lay => ({ warp: [{ b: 0, a, ratio }], semitones: 0, pitched: [false, true, true, true], rate: RATE });
function whole(pcm: Layers, how: Lay, from: number, start: number, to: number) {
  const out = Array.from({ length: 8 }, () => new Float32Array(to - from)), order: number[] = [];
  for (const p of lay(pcm, how, from, start, to, 1 / TOP)) {
    order.push(p.at);
    p.out.forEach((x, c) => out[c].set(x, p.at - from));
  }
  return { out, order };
}

test("in the same tempo and key the second song is copied to the sample", () => {
  const pcm = song(3), { out } = whole(pcm, steady(), 0, 0, 2 * RATE);
  out.forEach((x, c) => {
    for (let i = 0; i < x.length; i += 7) assert.ok(Math.abs(x[i] - pcm[c >> 1][c & 1][i] / TOP) < 1e-6);
  });
});

test("a new key leaves the drums as they are, to the sample", () => {
  const pcm = song(3), { out } = whole(pcm, { ...steady(), semitones: -3 }, 0, 0, 2 * RATE);
  for (let i = 0; i < 2 * RATE; i++) assert.ok(Math.abs(out[0][i] - pcm[0][0][i] / TOP) < 1e-6);
});

test("picks in the melody stay on the beat, whatever the key and tempo", (t) => {
  const pcm = song(6), other = 2 * STEMS.indexOf("other");
  for (const [semitones, ratio] of [[-3, 1], [2, 1.06], [4, 0.93]]) {
    const { out } = whole(pcm, { ...steady(ratio), semitones }, 0, 0, 4 * RATE), x = out[other];
    // the pick is broad noise, so it stands out above the tone in the steps from sample to sample
    let worst = 0;
    for (let k = 1; k < 7; k++) {
      const due = Math.round((k * 22050) / ratio);
      let at = due - 1500;
      while (at < due + 1500 && Math.abs(x[at + 1] - x[at]) < 0.12) at++;
      worst = Math.max(worst, (Math.abs(at - due) / RATE) * 1000);
    }
    t.diagnostic(`${semitones} semitones at ${ratio}: worst ${worst.toFixed(2)} ms`);
    assert.ok(worst < 3);
  }
});

test("it starts where someone waits for it, and the seam does not click", () => {
  const pcm = song(8), how = { ...steady(), semitones: 2 }, { out, order } = whole(pcm, how, 0, 3 * RATE, 6 * RATE);
  assert.equal(order[0], 3 * RATE);
  assert.ok(order.includes(0));
  const step = (x: Float32Array, from: number, to: number) => {
    let top = 0;
    for (let i = from; i < to; i++) top = Math.max(top, Math.abs(x[i + 1] - x[i]));
    return top;
  };
  for (const s of ["bass", "vocals"] as const) {
    const x = out[2 * STEMS.indexOf(s)];
    assert.ok(step(x, 3 * RATE - 3000, 3 * RATE + 3000) < 1.3 * step(x, RATE, RATE + 20000));
  }
});
