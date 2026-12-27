/**
 * Render the deck's stretcher for a solo check: node tests/solo.mts <song id> <start second> [seconds]
 * --voice-only feeds it the voice and nothing else, to tell what sharing the cuts costs.
 * All eight channels go through together, as on the deck, and each layer is written out alone. Four extra channels carry
 * the reading position (whole thousands and rest) and its negative. They cancel in the sum the stretcher decides from,
 * so they change nothing, and they show exactly where every piece was cut and how far it jumped.
 */
import fs from "node:fs";
import { STRETCH_CHANNELS } from "../../frontend/lib/audio/stretcher.ts";
import { StemStretcher } from "../../frontend/lib/mix/stretch.ts";
import { STEMS } from "../../frontend/lib/engine/types.ts";

const only = process.argv.includes("--voice-only");
const [id, start, seconds = "20"] = process.argv.slice(2).filter((a) => !a.startsWith("--")), RATE = 44100, PAD = RATE * 2, N = RATE * Number(seconds);
const out = "work/solo";
fs.mkdirSync(out, { recursive: true });
const src = STEMS.flatMap((s) => {
  const b = Buffer.alloc((N + 2 * PAD) * 4), fd = fs.openSync(`work/demos/stems/${id}.${s}.s16`, "r");
  fs.readSync(fd, b, 0, b.length, Math.max(0, Number(start) * RATE - PAD) * 4);
  const p = new Int16Array(b.buffer, b.byteOffset, b.length >> 1);
  return [0, 1].map((c) => Float32Array.from({ length: p.length / 2 }, (_, i) => p[2 * i + c] / 32768));
});
const f32 = (name: string, x: Float32Array) => fs.writeFileSync(`${out}/${id}.${name}.f32`, Buffer.from(x.buffer, x.byteOffset, x.byteLength));
STEMS.forEach((s, k) => [0, 1].forEach((c) => f32(`${s}${c}.src`, src[2 * k + c].slice(PAD, PAD + N))));
for (const ratio of [0.92, 1.06]) {
  const s = new StemStretcher({ channels: STRETCH_CHANNELS + 4, sampleRate: RATE, onsetChannels: only ? [6, 7] : [0, 1] });
  s.source = (at, n, into) => {
    for (let c = 0; c < STRETCH_CHANNELS; c++) for (let i = 0; i < n; i++) into[c][i] = only && c < 6 ? 0 : (src[c][at + i] ?? 0);
    for (let i = 0; i < n; i++) {
      const p = at + i, hi = Math.floor(p / 1024);
      into[STRETCH_CHANNELS + 1][i] = -(into[STRETCH_CHANNELS][i] = hi * 2 ** -20);
      into[STRETCH_CHANNELS + 3][i] = -(into[STRETCH_CHANNELS + 2][i] = (p - hi * 1024) * 2 ** -20);
    }
  };
  s.seek(PAD);
  s.prepare();
  const M = Math.floor(N / ratio / 128) * 128, y = Array.from({ length: STRETCH_CHANNELS + 4 }, () => new Float32Array(M)), block = y.map(() => new Float32Array(128));
  for (let i = 0; i < M; i += 128) {
    s.process(block, 128, ratio);
    block.forEach((b, c) => y[c].set(b, i));
  }
  if (!only) STEMS.forEach((name, k) => [0, 1].forEach((c) => f32(`${name}${c}.${ratio}`, y[2 * k + c])));
  const read = Float64Array.from(y[STRETCH_CHANNELS], (v, i) => (v * 1024 + y[STRETCH_CHANNELS + 2][i]) * 2 ** 20 - PAD);
  fs.writeFileSync(`${out}/${id}.read${only ? "-voice" : ""}.${ratio}.f64`, Buffer.from(read.buffer));
}
