import assert from "node:assert/strict";
import { test } from "node:test";
import { barsToSamples, encodeWav } from "../wav.ts";
import type { WavOptions } from "../wav.ts";
import { join, makeGrid } from "./support.ts";

interface Wav { chunks: Map<string, DataView>; order: string[]; channels: Float32Array[]; bitDepth: number; sampleRate: number }

/** A separate reader, written from the format description and not from the writer. */
function readWav(bytes: Uint8Array): Wav {
  const all = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const id = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  assert.equal(id(0), "RIFF");
  assert.equal(all.getUint32(4, true), bytes.length - 8, "RIFF size");
  assert.equal(id(8), "WAVE");
  const chunks = new Map<string, DataView>(), order: string[] = [];
  let at = 12;
  while (at < bytes.length) {
    const size = all.getUint32(at + 4, true);
    order.push(id(at));
    chunks.set(id(at), new DataView(bytes.buffer, bytes.byteOffset + at + 8, size));
    at += 8 + size + (size & 1);
  }
  assert.equal(at, bytes.length, "chunks fill the file");
  const format = chunks.get("fmt ")!, data = chunks.get("data")!;
  const count = format.getUint16(2, true), bitDepth = format.getUint16(14, true), width = bitDepth / 8;
  assert.equal(format.getUint16(12, true), count * width);
  assert.equal(format.getUint32(8, true), format.getUint32(4, true) * count * width);
  assert.equal(format.getUint16(0, true), bitDepth === 32 ? 3 : 1);
  const sample = (o: number): number =>
    bitDepth === 32 ? data.getFloat32(o, true)
      : bitDepth === 24 ? (data.getUint8(o) | (data.getUint8(o + 1) << 8) | (data.getInt8(o + 2) << 16)) / 0x800000
        : data.getInt16(o, true) / 0x8000;
  const frames = data.byteLength / (count * width);
  const channels = Array.from({ length: count }, (_, c) => Float32Array.from({ length: frames }, (_, i) => sample((i * count + c) * width)));
  return { chunks, order, channels, bitDepth, sampleRate: format.getUint32(4, true) };
}

const wave = (n: number, hz: number, level = 0.5): Float32Array => Float32Array.from({ length: n }, (_, i) => level * Math.sin(2 * Math.PI * hz * i / 44100));
const write = (channels: Float32Array[], options?: WavOptions): Wav => readWav(join(encodeWav(channels, 44100, options)));
const worst = (a: Float32Array, b: Float32Array): number => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

test("round trip at each depth", () => {
  const stereo = [wave(150_001, 440), wave(150_001, 997, 0.9)];
  const step = { 16: 1.5 / 0x8000, 24: 0.5 / 0x800000 + 2 ** -24, 32: 0 };
  for (const bitDepth of [16, 24, 32] as const) {
    const back = write(stereo, { bitDepth });
    assert.equal(back.bitDepth, bitDepth);
    assert.equal(back.sampleRate, 44100);
    stereo.forEach((c, i) => assert.ok(worst(c, back.channels[i]) <= step[bitDepth], `${bitDepth}-bit error`));
  }
});

test("out-of-range samples clip instead of wrapping", () => {
  const loud = [Float32Array.of(1.5, -1.5, 1, -1, NaN)];
  for (const bitDepth of [16, 24] as const) {
    const [c] = write(loud, { bitDepth }).channels;
    assert.ok(c[0] > 0.9999 && c[1] === -1 && c[2] > 0.9999 && c[3] < -0.9999 && Math.abs(c[4]) < 1e-4);
  }
});

test("dither keeps a tone smaller than half a step, which plain rounding would erase", () => {
  const n = 44100, quiet = wave(n, 441, 0.4 / 0x8000);
  const [back] = write([quiet]).channels;
  let level = 0, error = 0;
  for (let i = 0; i < n; i++) {
    level += back[i] * Math.sin(2 * Math.PI * 441 * i / 44100) * 2 / n;
    error += ((back[i] - quiet[i]) * 0x8000) ** 2 / n;
  }
  assert.ok(Math.abs(level * 0x8000 - 0.4) < 0.02, `tone ${level * 0x8000}`);
  // Triangular dither plus rounding has a variance of 1/4 step squared, whatever the signal.
  assert.ok(Math.abs(error - 0.25) < 0.01, `noise ${error}`);
  assert.deepEqual(write([quiet]).channels, write([quiet]).channels);
});

test("a range writes exactly those frames, and neighbours join without a seam", () => {
  const grid = makeGrid({ bpm: 127.3, firstBeat: 0.137, bars: 16 });
  const song = [wave(44100 * 40, 220)];
  const loops = [0, 4, 8, 12].map((bar) => barsToSamples(grid, bar, bar + 4, 44100));
  loops.slice(1).forEach((l, i) => assert.equal(l.start, loops[i].end));
  const joined = loops.flatMap((range) => [...write(song, { bitDepth: 32, range }).channels[0]]);
  assert.deepEqual(Float32Array.from(joined), song[0].slice(loops[0].start, loops[3].end));
});

test("bars follow drifting grids and run on past the last downbeat", () => {
  const grid = makeGrid({ drift: (i) => 1 + 0.01 * Math.sin(i / 9), bars: 12, pickup: 3, beatsPerBar: 3 });
  for (let bar = 0; bar < 12; bar++) {
    const { start, end } = barsToSamples(grid, bar, bar + 1, 48000);
    assert.equal(start, Math.round(grid.beats[grid.downbeats[bar]] * 48000));
    if (bar < 11) assert.equal(end, Math.round(grid.beats[grid.downbeats[bar + 1]] * 48000));
    else assert.ok(Math.abs((end - start) / 48000 - 3 * 60 / 128) < 0.02);
  }
  assert.equal(barsToSamples(makeGrid({ firstBeat: 0.1 }), -1, 0, 44100).start, 0);
});

test("loop, cues and labels read back", () => {
  const { chunks, order } = write([wave(1001, 100), wave(1001, 100)], {
    bitDepth: 24, loop: { start: 10, end: 900 }, cues: [{ frame: 0, label: "DROP 1" }, { frame: 500, label: "夜" }],
  });
  assert.deepEqual(order, ["fmt ", "data", "cue ", "LIST", "smpl"]);
  const words = (name: string): number[] => {
    const v = chunks.get(name)!;
    return Array.from({ length: v.byteLength / 4 }, (_, i) => v.getUint32(i * 4, true));
  };
  const smpl = words("smpl");
  assert.equal(smpl[2], 22676);                                     // nanoseconds per sample at 44.1 kHz
  assert.deepEqual([smpl[7], smpl[11], smpl[12]], [1, 10, 899]);    // the end point is itself played
  const cue = words("cue ");
  assert.deepEqual([cue[0], cue[1], cue[2], cue[6], cue[7], cue[8], cue[12]], [2, 1, 0, 0, 2, 500, 500]);
  const list = chunks.get("LIST")!;
  const text = new TextDecoder().decode(new Uint8Array(list.buffer, list.byteOffset, list.byteLength));
  assert.ok(text.startsWith("adtllabl") && text.includes("DROP 1\0") && text.includes("夜\0"));
  assert.deepEqual(words("smpl").length, 15);
  assert.equal(write([wave(100, 1)], { loop: true }).chunks.get("smpl")!.getUint32(48, true), 99);
});

test("odd data is padded and the pad is not counted", () => {
  const { chunks } = write([wave(3, 100)], { bitDepth: 24, loop: true });
  assert.equal(chunks.get("data")!.byteLength, 9);
});

test("bad ranges are refused", () => {
  const mono = [wave(100, 1)];
  const bad: WavOptions[] = [{ range: { start: 0, end: 101 } }, { range: { start: -1, end: 5 } }, { range: { start: 9, end: 5 } },
    { loop: { start: 0, end: 101 } }, { loop: { start: 5, end: 5 } }, { cues: [{ frame: 101, label: "" }] }, { range: { start: 0.5, end: 5 } }];
  for (const options of bad) assert.throws(() => encodeWav(mono, 44100, options), RangeError);
  assert.throws(() => encodeWav([], 44100), RangeError);
  assert.throws(() => encodeWav([wave(5, 1), wave(6, 1)], 44100), RangeError);
});

test("ten minutes of stereo needs no allocation over 1 MB", () => {
  const silence = new Float32Array(44100 * 600);
  const parts = encodeWav([silence, silence], 44100, { bitDepth: 32 });
  assert.ok(Math.max(...parts.map((p) => p.length)) <= 1 << 20);
  assert.equal(parts.reduce((n, p) => n + p.length, 0), 44100 * 600 * 8 + 12 + 26 + 12 + 8);
});
