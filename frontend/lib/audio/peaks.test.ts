import assert from "node:assert/strict";
import { test } from "node:test";
import { Flow } from "./clock.ts";
import { PEAK, Peaks } from "./peaks.ts";

test("pieces give the same picture as the whole", () => {
  const n = PEAK * 50 + 77, x = Int16Array.from({ length: n }, (_, i) => Math.round(20000 * Math.sin(i / 9) * Math.sin(i / 2500))), whole = new Peaks(), parts = new Peaks();
  whole.add(0, 0, x, x);
  for (let at = 0; at < n; at += 1200) parts.add(0, at, x.subarray(at, at + 1200), x.subarray(at, at + 1200));
  assert.deepEqual(parts.of(0)!.subarray(0, 51), whole.of(0)!.subarray(0, 51));
  assert.equal(parts.top(0), whole.top(0));
});
test("silence is zero, and a cleared layer is gone", () => {
  const p = new Peaks(), z = new Int16Array(3000);
  p.add(2, 9000, z, z);
  assert.equal(p.of(2)!.reduce((a, b) => a + b, 0), 0);
  p.clear([2]);
  assert.equal(p.of(2), null);
});
test("a position reported in steps flows", () => {
  const f = new Flow();
  let was = 0, worst = 0;
  for (let ms = 0; ms < 6000; ms += 16) {
    const v = f.read(Math.floor(ms / 150) * 0.15, 1, ms);
    if (ms > 2000) worst = Math.max(worst, Math.abs(v - was - 0.016));
    was = v;
  }
  assert.ok(worst < 0.006, String(worst));
  assert.ok(Math.abs(was - 5.9) < 0.12, String(was));
});
test("a seek is followed at once", () => {
  const f = new Flow();
  f.read(1, 1, 0);
  f.read(1.01, 1, 16);
  assert.equal(f.read(40, 1, 32), 40);
});
