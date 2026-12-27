import assert from "node:assert/strict";
import { test } from "node:test";
import { StemStretcher } from "../stretch.ts";

const RATE = 44100;
const RATIOS = [0.5, 0.75, 0.94, 1.06, 1.33, 2];

let seed = 1;
const random = (): number => (seed = seed * 16807 % 2147483647) / 2147483647;
const noise = (n: number, level = 0.3): Float32Array => Float32Array.from({ length: n }, () => (random() * 2 - 1) * level);
const sine = (n: number, hz: number, level = 0.5): Float32Array => Float32Array.from({ length: n }, (_, i) => level * Math.sin(2 * Math.PI * hz * i / RATE));

/** Plays whole channels through the stretcher in blocks of 128, as a worklet would. `ratio` may change per block. */
function stretch(song: Float32Array[], frames: number, ratio: number | ((block: number) => number), start = 0, onsetChannels?: number[]): Float32Array[] {
  const s = new StemStretcher({ channels: song.length, sampleRate: RATE, onsetChannels });
  s.source = (at, count, into) => into.forEach((channel, c) => {
    for (let i = 0; i < count; i++) channel[i] = song[c][at + i] ?? 0;
  });
  s.seek(start);
  const out = song.map(() => new Float32Array(Math.ceil(frames / 128) * 128));
  for (let block = 0; block * 128 < frames; block++) {
    s.process(out.map((c) => c.subarray(block * 128, block * 128 + 128)), 128, typeof ratio === "number" ? ratio : ratio(block));
  }
  return out;
}

/** Peaks above `level`, at least 10 ms apart. */
function peaks(signal: Float32Array, level: number): number[] {
  const found: number[] = [];
  for (let i = 0; i < signal.length; i++) {
    if (Math.abs(signal[i]) < level) continue;
    let top = i;
    for (let j = i; j < Math.min(signal.length, i + 441); j++) if (Math.abs(signal[j]) > Math.abs(signal[top])) top = j;
    found.push(top);
    i = top + 441;
  }
  return found;
}

/** Average frequency, from how the phase against a reference tone moves over the signal. */
function frequency(signal: Float32Array, near: number): number {
  const size = 4096;
  const phases: number[] = [];
  for (let from = 0; from + size <= signal.length; from += size / 2) {
    let re = 0, im = 0;
    for (let i = 0; i < size; i++) {
      const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size), a = 2 * Math.PI * near * (from + i) / RATE;
      re += w * signal[from + i] * Math.cos(a); im -= w * signal[from + i] * Math.sin(a);
    }
    const phase = Math.atan2(im, re), last = phases[phases.length - 1] ?? phase;
    phases.push(phase + 2 * Math.PI * Math.round((last - phase) / (2 * Math.PI)));
  }
  // Least-squares slope of the phase, in cycles per second.
  const middle = (phases.length - 1) / 2;
  const slope = phases.reduce((s, p, i) => s + p * (i - middle), 0) / phases.reduce((s, _, i) => s + (i - middle) ** 2, 0);
  return near + slope / (2 * Math.PI) * RATE / (size / 2);
}

test("a tone keeps its pitch within 3 cents", (t) => {
  let worst = 0;
  for (const hz of [41.2, 110, 440, 1000, 4186]) {
    const song = sine(RATE * 14, hz);
    for (const ratio of RATIOS) {
      const [out] = stretch([song], RATE * 6, ratio);
      const cents = 1200 * Math.log2(frequency(out.subarray(RATE), hz) / hz);
      worst = Math.max(worst, Math.abs(cents));
      assert.ok(Math.abs(cents) < 3, `${hz} Hz at ${ratio}: ${cents} cents`);
    }
  }
  t.diagnostic(`worst pitch error: ${worst.toFixed(3)} cents`);
});

test("a tone stays a tone: no gaps, clicks or level changes at the handovers", (t) => {
  let worst = 0;
  for (const hz of [55, 220, 1000]) {
    for (const ratio of RATIOS) {
      const out = stretch([sine(RATE * 10, hz)], RATE * 4, ratio)[0].subarray(RATE);
      const level = Math.sqrt(out.reduce((s, x) => s + x * x, 0) / out.length) / (0.5 / Math.SQRT2);
      // A pure tone never moves faster than its own slope. A click would.
      let fastest = 0;
      for (let i = 1; i < out.length; i++) fastest = Math.max(fastest, Math.abs(out[i] - out[i - 1]));
      const allowed = 2 * 0.5 * Math.sin(Math.PI * hz / RATE);
      worst = Math.max(worst, fastest / allowed);
      assert.ok(level > 0.97 && level < 1.01, `${hz} Hz at ${ratio}: level ${level}`);
      assert.ok(fastest < allowed * 1.2, `${hz} Hz at ${ratio}: step ${fastest / allowed}`);
    }
  }
  t.diagnostic(`steepest step against a clean tone: ${worst.toFixed(3)}`);
});

test("the output is as long as the tempo says, within one window", () => {
  const n = RATE * 5;
  // A song that is loud to its last frame shows where the output really ends.
  const song = noise(n);
  for (const ratio of RATIOS) {
    const [out] = stretch([song], n / ratio + RATE, ratio);
    let end = out.length;
    while (end > 0 && Math.abs(out[end - 1]) < 1e-6) end--;
    assert.ok(Math.abs(end - n / ratio) <= 0.05 * RATE, `${ratio}: ends ${(end - n / ratio) / RATE * 1000} ms off`);
  }
});

test("position follows the tempo exactly", () => {
  const s = new StemStretcher({ channels: 1, sampleRate: RATE });
  s.seek(1000);
  const out = [new Float32Array(128)];
  for (let i = 0; i < 500; i++) s.process(out, 128, i < 250 ? 1.25 : 0.5);
  assert.ok(Math.abs(s.position - (1000 + 250 * 128 * 1.75)) < 1e-6);
});

test("every click is played once and within 5 ms of its place", (t) => {
  let worst = 0;
  const shapes: [name: string, click: (song: Float32Array, at: number) => void][] = [
    ["impulse", (song, at) => { song[at] = 0.9; }],
    ["burst", (song, at) => { for (let i = 0; i < 2000; i++) song[at + i] += (i === 0 ? 0.95 : 0.6 * (random() * 2 - 1)) * Math.exp(-i / 300); }],
  ];
  for (const [name, click] of shapes) {
    // Sixteenths at 174 BPM are 86 ms apart. 0.37 s falls on no block or piece boundary.
    for (const gap of [0.0862, 0.37]) {
      for (const bed of [0, 0.1]) {
        const song = sine(RATE * 9, 82.4, bed), at: number[] = [];
        for (let s = 0.3; s < 8.5; s += gap) { at.push(Math.round(s * RATE)); click(song, at[at.length - 1]); }
        for (const ratio of RATIOS) {
          const [out] = stretch([song], RATE * 8.7 / ratio, ratio);
          const heard = peaks(out, 0.75);
          assert.equal(heard.length, at.length, `${name} every ${gap} s at ${ratio}, bed ${bed}: ${heard.length} of ${at.length}`);
          heard.forEach((h, i) => {
            const error = Math.abs(h - at[i] / ratio) / RATE * 1000;
            worst = Math.max(worst, error);
            assert.ok(error < 5, `${name} ${i} at ${ratio}: ${error} ms`);
          });
        }
      }
    }
  }
  t.diagnostic(`worst click error: ${worst.toFixed(3)} ms`);
});

/** Two bars of four stereo stems: kick and hat, bass line, pad, and a voice-like tone. */
function stems(seconds = 6): Float32Array[] {
  const n = RATE * seconds, beat = RATE * 60 / 128;
  const drums = new Float32Array(n), bass = new Float32Array(n), other = new Float32Array(n), vocals = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const kick = i % beat / RATE, hat = (i + beat / 2) % beat / RATE;
    drums[i] = 0.7 * Math.sin(2 * Math.PI * (50 * kick + 6 * (1 - Math.exp(-kick * 40)))) * Math.exp(-kick * 12) + 0.25 * (random() * 2 - 1) * Math.exp(-hat * 60);
    const note = [55, 55, 65.4, 49][Math.floor(i / beat / 2) % 4];
    bass[i] = 0.3 * Math.sin(2 * Math.PI * note * i / RATE) + 0.1 * Math.sin(4 * Math.PI * note * i / RATE);
    other[i] = 0.1 * [220, 261.6, 329.6].reduce((s, f) => s + Math.sin(2 * Math.PI * f * i / RATE), 0);
    vocals[i] = 0.15 * Math.sin(2 * Math.PI * 440 * i / RATE + 3 * Math.sin(2 * Math.PI * 5.5 * i / RATE));
  }
  return [drums, bass, other, vocals].flatMap((mono, s) => [mono, mono.map((x) => x * (0.6 + 0.1 * s))]);
}

test("stretching four stems and adding them up equals stretching the sum", (t) => {
  const parts = stems();
  const n = parts[0].length;
  const mix = [0, 1].map((side) => Float32Array.from({ length: n }, (_, i) => parts[side][i] + parts[side + 2][i] + parts[side + 4][i] + parts[side + 6][i]));
  let worst = 0;
  for (const ratio of RATIOS) {
    const frames = Math.floor(n / ratio) - 1000;
    const apart = stretch(parts, frames, ratio), whole = stretch(mix, frames, ratio);
    for (const side of [0, 1]) {
      for (let i = 0; i < frames; i++) {
        const sum = apart[side][i] + apart[side + 2][i] + apart[side + 4][i] + apart[side + 6][i];
        worst = Math.max(worst, Math.abs(sum - whole[side][i]));
      }
    }
  }
  t.diagnostic(`largest difference: ${worst.toExponential(2)}`);
  assert.ok(worst < 1e-6);
});

/**
 * Drums as a separator returns them, with soft attacks, a room and a crash, under a bass, chords and a voice that are as
 * loud. This is where hits went astray on real songs (FEEDBACK.md, M1).
 */
function dense(seconds = 12): { hits: { at: number; loud: boolean }[]; song: Float32Array[] } {
  const n = RATE * seconds, step = RATE * 60 / 140 / 4, hits: { at: number; loud: boolean }[] = [];
  const [drums, bass, other, vocals] = Array.from({ length: 4 }, () => new Float32Array(n));
  const strike = (at: number, length: number, sound: (t: number) => number): void => {
    for (let i = 0; i < length * RATE && at + i < n; i++) drums[at + i] += Math.min(1, i / 90) * sound(i / RATE);
  };
  for (let i = 0; (i + 6) * step < n; i++) {
    const at = Math.round((i + 0.5) * step + 60 * random()), beat = i % 16;
    const kick = "x.....x...x..x.."[beat] === "x", snare = beat === 8, hat = "x.xxx.x.x.x.xxxx"[beat] === "x";
    if (kick) strike(at, 0.35, (t) => 0.8 * Math.sin(2 * Math.PI * (48 * t + 5 * (1 - Math.exp(-t * 35)))) * Math.exp(-t * 11) + 0.2 * (random() * 2 - 1) * Math.exp(-t * 300));
    if (snare) strike(at, 0.3, (t) => 0.4 * (random() * 2 - 1) * Math.exp(-t * 14) + 0.35 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 25));
    if (hat) strike(at, 0.06, (t) => 0.12 * (random() * 2 - 1) * Math.exp(-t * 70));
    if (kick || snare || hat) hits.push({ at, loud: kick || snare });
  }
  strike(0, seconds, (t) => 0.05 * (random() * 2 - 1) * Math.exp(-t));
  for (const [delay, level] of [[0.011, 0.2], [0.023, -0.17], [0.041, 0.13], [0.067, -0.1], [0.101, 0.07]]) {
    for (let i = n - 1; i >= delay * RATE; i--) drums[i] += level * drums[i - Math.round(delay * RATE)];
  }
  let low = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, note = [55, 55, 41.2, 49][Math.floor(t * 2) % 4], wobble = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.5 * t);
    low += (0.02 + 0.3 * wobble ** 2) * (2 * (note * t % 1) - 1 - low);
    bass[i] = 0.55 * Math.tanh(3 * low + Math.sin(2 * Math.PI * note * t));
    for (const hz of [220, 277.2, 329.6, 440]) other[i] += 0.07 * (2 * (hz * 1.003 * t % 1) + 2 * (hz * 0.997 * t % 1) - 2);
    const phase = 2 * Math.PI * (330 * t + 0.3 * Math.sin(2 * Math.PI * 5.5 * t));
    vocals[i] = 0.3 * Math.max(0, Math.sin(2 * Math.PI * 2.3 * t)) ** 0.3 * (Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.4 * Math.sin(3 * phase));
  }
  return { hits, song: [drums, bass, other, vocals] };
}

/** Where the 10 ms after a hit are found again, in milliseconds from where they belong. Infinity when nothing is alike. */
function offTime(source: Float32Array, out: Float32Array, at: number, ratio: number): number {
  const length = 441, due = Math.round(at / ratio);
  let best = 0.8, found = Infinity;
  for (let p = due - 1800; p < due + 1800; p++) {
    let ab = 0, aa = 1e-12, bb = 1e-12;
    for (let i = 0; i < length; i++) {
      const x = source[at + i], y = out[p + i] ?? 0;
      ab += x * y; aa += x * x; bb += y * y;
    }
    const alike = ab / Math.sqrt(aa * bb);
    if (alike > best) { best = alike; found = p; }
  }
  return Math.abs(found - at / ratio) / RATE * 1000;
}

test("under a loud bass and voice, drum hits stay in time when onsets are read from the drums", (t) => {
  const { hits, song } = dense();
  for (const ratio of [0.92, 1.06, 1.25]) {
    const errors = (onsetChannels?: number[], loudOnly = false): number[] => {
      const [out] = stretch(song, song[0].length / ratio, ratio, 0, onsetChannels);
      return hits.filter((h) => h.loud || !loudOnly).map((h) => offTime(song[0], out, h.at, ratio)).sort((a, b) => a - b);
    };
    const show = (e: number[]): string => `median ${e[e.length >> 1].toFixed(1)}, 90% ${e[Math.floor(e.length * 0.9)].toFixed(1)} ms`;
    const loud = errors([0], true);
    t.diagnostic(`ratio ${ratio}: ${show(errors([0]))}. Kicks and snares: worst ${loud[loud.length - 1].toFixed(1)} ms. Read from the sum: ${show(errors())}`);
    assert.ok(loud[loud.length - 1] < 5, `${ratio}: a kick or snare is ${loud[loud.length - 1]} ms off`);
  }
});

test("what a separator leaves in the drums of a song without drums decides nothing", (t) => {
  // Bursts at about -60 dB, which are sudden in their own channel and inaudible under the tone.
  const residue = Float32Array.from({ length: RATE * 10 }, (_, i) => (i % 9000 < 1500 ? 0.002 : 0.0002) * (random() * 2 - 1));
  let worst = 0;
  for (const ratio of RATIOS) {
    const out = stretch([residue, sine(RATE * 10, 55)], RATE * 4, ratio, 0, [0])[1].subarray(RATE);
    for (let i = 1; i < out.length; i++) worst = Math.max(worst, Math.abs(out[i] - out[i - 1]) / (Math.sin(Math.PI * 55 / RATE)));
  }
  t.diagnostic(`steepest step against a clean tone: ${worst.toFixed(3)}`);
  assert.ok(worst < 1.2, `step ${worst}`);
});

test("naming onset channels keeps the splice points shared", () => {
  const parts = stems();
  parts[7] = parts[2];
  const out = stretch(parts, RATE * 4, 1.17, 0, [0, 1]);
  assert.deepEqual(out[7], out[2]);
  for (const wrong of [[8], [-1], [0.5]]) assert.throws(() => new StemStretcher({ channels: 8, sampleRate: RATE, onsetChannels: wrong }), RangeError);
});

test("prepare moves the reading out of the first block and changes nothing else", () => {
  const parts = stems(3);
  const run = (prepared: boolean): { out: Float32Array; reads: number[] } => {
    const s = new StemStretcher({ channels: 8, sampleRate: RATE });
    let read = 0;
    s.source = (at, count, into) => { read++; for (let c = 0; c < 8; c++) for (let i = 0; i < count; i++) into[c][i] = parts[c][at + i] ?? 0; };
    const out = new Float32Array(RATE), reads: number[] = [];
    s.seek(20000);
    if (prepared) while (!s.prepare(8)) { assert.ok(read <= 8); read = 0; }
    for (let i = 0; i + 128 <= RATE; i += 128) {
      read = 0;
      s.process(parts.map((_, c) => (c ? new Float32Array(128) : out.subarray(i, i + 128))), 128, 1.3);
      reads.push(read);
    }
    return { out, reads };
  };
  const cold = run(false), warm = run(true);
  assert.deepEqual(warm.out, cold.out);
  assert.ok(cold.reads[0] > 70, `${cold.reads[0]} reads`);
  assert.ok(Math.max(...warm.reads) <= 4, `${Math.max(...warm.reads)} reads`);
});

test("ratio 1 is bit for bit the source, from any starting point", () => {
  const parts = stems(3);
  for (const start of [0, 12345]) {
    const out = stretch(parts, RATE * 2, 1, start);
    out.forEach((channel, c) => assert.deepEqual(channel, parts[c].slice(start, start + channel.length)));
  }
});

test("after a tempo bend the drums settle back onto the grid", () => {
  const song = new Float32Array(RATE * 20);
  const at = Array.from({ length: 60 }, (_, i) => Math.round((0.3 + i * 0.3) * RATE));
  for (const a of at) song[a] = 0.9;
  // Two seconds at 1.08, two at 0.93, then normal speed.
  const ratio = (block: number): number => (block < 689 ? 1.08 : block < 1378 ? 0.93 : 1);
  const [out] = stretch([song], RATE * 15, ratio);
  const offset = 689 * 128 * (1.08 - 1) + 689 * 128 * (0.93 - 1);
  const late = peaks(out, 0.5).filter((p) => p > 1400 * 128);
  assert.ok(late.length > 30);
  for (const p of late) {
    const nearest = at.reduce((x, y) => (Math.abs(y - p - offset) < Math.abs(x - p - offset) ? y : x));
    assert.ok(Math.abs(nearest - p - offset) <= 45, `${Math.abs(nearest - p - offset)} frames off`);
  }
});

test("silence around the song and extreme ratios are safe", () => {
  const out = stretch([sine(1000, 440)], 5000, 1, -2000)[0];
  assert.ok(out.subarray(0, 2000).every((x) => x === 0));
  assert.ok(stretch([noise(RATE)], RATE, 100)[0].every(Number.isFinite));
  assert.ok(stretch([noise(RATE)], RATE, 0)[0].every(Number.isFinite));
  assert.ok(new StemStretcher({ channels: 2, sampleRate: 48000 }).position === 0);
});

/** Eight channels that loop, so a test can run for as long as it likes. */
function deck(): { s: StemStretcher; out: Float32Array[] } {
  const parts = stems(4), n = parts[0].length;
  const s = new StemStretcher({ channels: 8, sampleRate: RATE, onsetChannels: [0, 1] });
  s.source = (at, count, into) => {
    for (let c = 0; c < 8; c++) for (let i = 0; i < count; i++) into[c][i] = parts[c][((at + i) % n + n) % n];
  };
  return { s, out: parts.map(() => new Float32Array(128)) };
}

test("playing allocates nothing once the engine has compiled it", (t) => {
  const { s, out } = deck();
  const slow = 0.8, fast = 1.7;
  const play = (blocks: number): void => { for (let i = 0; i < blocks; i++) s.process(out, 128, i % 3000 < 1500 ? slow : fast); };
  // Handovers are rare, so their code stays interpreted for a while, and interpreted code boxes fractional numbers.
  const perBlock: number[] = [];
  const quiet = (): boolean => perBlock.length >= 3 && perBlock.slice(-3).every((bytes) => Math.abs(bytes) < 1);
  play(100_000);
  while (!quiet() && perBlock.length < 40) {
    const before = process.memoryUsage().heapUsed;
    play(20_000);
    perBlock.push((process.memoryUsage().heapUsed - before) / 20_000);
  }
  t.diagnostic(`quiet after ${100_000 + (perBlock.length - 3) * 20_000} blocks, then ${perBlock.slice(-3).map((b) => b.toFixed(2)).join(", ")} bytes per block`);
  assert.ok(quiet(), `heap growth per block: ${perBlock.map((b) => b.toFixed(2)).join(", ")} bytes`);
});

test("cost per block of 128 frames, 8 channels, in Node", (t) => {
  const { s, out } = deck();
  const times = new Float64Array(20_000);
  for (const ratio of [1, 1.06, 0.5, 2]) {
    s.seek(0);
    for (let i = 0; i < 5000; i++) s.process(out, 128, ratio);
    for (let i = 0; i < times.length; i++) {
      const start = performance.now();
      s.process(out, 128, ratio);
      times[i] = performance.now() - start;
    }
    const mean = times.reduce((a, b) => a + b, 0) / times.length;
    times.sort();
    const at = (share: number): string => (times[Math.floor(share * (times.length - 1))] * 1000).toFixed(0);
    t.diagnostic(`ratio ${ratio}: mean ${(mean * 1000).toFixed(1)} µs, 99% ${at(0.99)} µs, max ${at(1)} µs, of 2902 µs`);
    assert.ok(mean < 128 / RATE * 1000, "slower than real time");
  }
});
