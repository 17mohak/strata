import assert from "node:assert/strict";
import { test } from "node:test";
import { planMix, timeInA, timeInB } from "../align.ts";
import { barAt, barFrom, beatFrom, heardAt, slid } from "../slide.ts";
import { makeSong } from "./support.ts";

const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} against ${b}`);
const a = makeSong({ bpm: 130, bars: 100, firstBeat: 0.31 }), b = makeSong({ bpm: 124, bars: 80, firstBeat: 0.72, pickup: 2 });
const plan = planMix(a, b, { bBar: 16, limit: 200 }).find((p) => p.aBar === 40)!;

test("a part of the second song comes in on a bar of the first", () => {
  near(heardAt(plan, b.grid, 16), barAt(a.grid, 40));
  const moved = slid(plan, barAt(a.grid, 51) - heardAt(plan, b.grid, 64), a.grid, b.duration);
  for (const n of [0, 1, 7, 15]) near(timeInB(moved.warp, barAt(a.grid, 51 + n)), barAt(b.grid, 64 + n));
  assert.equal(moved.warp[0].ratio, plan.warp[0].ratio);
});
test("where the two are heard together moves along", () => {
  const later = slid(plan, 10 * (60 / 130) * 4, a.grid, b.duration);
  assert.deepEqual(later.overlap, { startBar: plan.overlap.startBar + 10, endBar: Math.min(100, plan.overlap.endBar + 10) });
  const gone = slid(plan, -500, a.grid, b.duration);
  assert.equal(gone.overlap.startBar, gone.overlap.endBar);
  assert.ok(timeInA(gone.warp, 0) < 0);
});
test("the next bar and the next beat, also past the end of the song and before its first bar", () => {
  const bar = (60 / 130) * 4;
  assert.equal(barFrom(a.grid, 0), 0);
  assert.equal(barFrom(a.grid, 0.31), 0);
  assert.equal(barFrom(a.grid, 0.32), 1);
  assert.equal(barFrom(a.grid, 0.31 + 57 * bar), 57);
  assert.equal(barFrom(a.grid, 0.31 + 57 * bar + 0.01), 58);
  assert.equal(barFrom(a.grid, 0.31 + 120.5 * bar), 121);
  near(beatFrom(a.grid, 0.31 + 9.2 * (60 / 130)), 0.31 + 10 * (60 / 130));
});
test("nothing changes without a move", () => assert.equal(slid(plan, 0, a.grid, b.duration), plan));
