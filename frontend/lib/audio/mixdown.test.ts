import assert from "node:assert/strict";
import { test } from "node:test";
import { CEILING } from "./limiter.ts";
import { mixdown } from "./mixdown.ts";
import { fromPcm, toPcm } from "./protocol.ts";

const RATE = 44100, N = RATE * 2 + 37;
const tone = (hz: number, a: number): [Int16Array, Int16Array] => {
  const x = toPcm(Float32Array.from({ length: N }, (_, i) => a * Math.sin((2 * Math.PI * hz * i) / RATE)));
  return [x, x.slice()];
};

test("the sum is the layers at their levels, not a sample late", () => {
  const a = tone(220, 0.2), b = tone(330, 0.3), [l, r] = mixdown([a, b], [{ at: 0, levels: [1, 0.5] }], RATE), x = fromPcm(a[0]), y = fromPcm(b[0]);
  let worst = 0;
  for (let i = 0; i < N; i++) worst = Math.max(worst, Math.abs(l[i] - x[i] - 0.5 * y[i]), Math.abs(r[i] - l[i]));
  assert.ok(worst < 1e-6, `${worst}`);
});
test("levels change at their moment", () => {
  const a = tone(220, 0.2), b = tone(330, 0.3), at = RATE, [l] = mixdown([a, b], [{ at: 0, levels: [1, 0] }, { at, levels: [0, 1] }], RATE), x = fromPcm(a[0]), y = fromPcm(b[0]);
  for (const i of [1000, at - 5]) assert.ok(Math.abs(l[i] - x[i]) < 1e-6);
  for (const i of [at + 2000, N - 9]) assert.ok(Math.abs(l[i] - y[i]) < 1e-6);
});
test("two loud songs together stay under the ceiling", () => {
  const [l] = mixdown([tone(100, 0.9), tone(101, 0.9)], [{ at: 0, levels: [1, 1] }], RATE);
  assert.ok(l.every((x) => Math.abs(x) <= CEILING + 1e-6));
});
test("the ends are faded to nothing", () => {
  const [l] = mixdown([tone(100, 0.5)], [{ at: 0, levels: [1] }], RATE, 8000);
  assert.ok(Math.abs(l[0]) < 1e-6 && Math.abs(l[N - 1]) < 1e-6 && Math.max(...l.slice(N - 800)) < 0.06);
});
