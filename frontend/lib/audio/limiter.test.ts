import assert from "node:assert/strict";
import { test } from "node:test";
import { CEILING, Limiter } from "./limiter.ts";

const N = 128;
const play = (x: Float32Array) => {
  const lim = new Limiter(N, 44100), out = new Float32Array(x.length), other = new Float32Array(N);
  for (let i = 0; i + N <= x.length; i += N) lim.run(x.subarray(i, i + N), x.subarray(i, i + N), out.subarray(i, i + N), other);
  return out;
};
const sine = (level: number, hz = 220) => Float32Array.from({ length: N * 700 }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / 44100));

test("quiet sound comes out untouched, one block late", () => {
  const x = sine(0.9), y = play(x);
  for (let i = N; i < x.length; i++) assert.equal(y[i], x[i - N]);
});
test("nothing passes the ceiling, whatever comes in", () => {
  let seed = 1;
  const x = Float32Array.from({ length: N * 700 }, (_, i) => ((seed = (seed * 16807) % 2147483647) / 1073741824 - 1) * (i % 9000 < 300 ? 3 : 0.8));
  assert.ok(play(x).reduce((m, v) => Math.max(m, Math.abs(v)), 0) <= CEILING + 1e-6);
});
test("a tone that is too loud stays a clean tone", () => {
  const y = play(sine(1.26)).subarray(N * 300, N * 300 + 44100), hz = 220;
  const part = (f: number) => { let a = 0, b = 0; for (let i = 0; i < y.length; i++) { a += y[i] * Math.cos((2 * Math.PI * f * i) / 44100); b += y[i] * Math.sin((2 * Math.PI * f * i) / 44100); } return Math.hypot(a, b); };
  assert.ok(20 * Math.log10(part(hz * 3) / part(hz)) < -50);
});
