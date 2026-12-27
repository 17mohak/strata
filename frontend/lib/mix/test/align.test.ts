import assert from "node:assert/strict";
import { test } from "node:test";
import type { Analysis } from "../../engine/types.ts";
import { planMix, tempoMatches, timeInA, timeInB } from "../align.ts";
import type { MixPlan, Reason } from "../align.ts";
import { barBeat, beatClock } from "../clock.ts";
import { key, makeSong } from "./support.ts";
import type { Shape } from "./support.ts";

const CLUB: Shape["plan"] = [[0, "intro"], [16, "build"], [24, "drop"], [40, "breakdown"], [48, "outro"]];
const reason = <K extends Reason["kind"]>(plan: MixPlan, kind: K): Extract<Reason, { kind: K }> =>
  plan.reasons.find((r) => r.kind === kind) as Extract<Reason, { kind: K }>;
const downbeat = (song: Analysis, bar: number): number => beatClock(song.grid).time(barBeat(song.grid, bar));

test("the smallest tempo change wins, counting half and double time", () => {
  const match = (a: number, b: number) => tempoMatches(beatClock(makeSong({ bpm: a }).grid), beatClock(makeSong({ bpm: b }).grid))[0];
  const cases: [number, number, number, number][] = [[128, 125, 1, 2.4], [140, 70, 2, 0], [87, 174, 0.5, 0], [172, 88, 2, -2.27], [100, 100, 1, 0]];
  for (const [a, b, beatsOfA, percent] of cases) {
    const m = match(a, b);
    assert.equal(m.beatsOfA, beatsOfA, `${a} against ${b}`);
    assert.ok(Math.abs(m.percent - percent) < 0.005, `${m.percent}`);
    // Played at this speed, B's beat is A's beat, or half or double of it.
    assert.ok(Math.abs(b * m.ratio * m.beatsOfA - a) < 1e-6);
  }
});

test("equal plans land bar one on bar one with every edge meeting", () => {
  const song = makeSong({ plan: CLUB });
  const [best, second] = planMix(song, song);
  assert.equal(best.aBar, 0);
  assert.equal(best.score, 1);
  assert.ok(second.score < 1);
  assert.deepEqual(reason(best, "boundaries").met.map((m) => [m.aBar, m.bBar, m.a, m.b]),
    [[16, 16, "build", "build"], [24, 24, "drop", "drop"], [40, 40, "breakdown", "breakdown"], [48, 48, "outro", "outro"]]);
});

test("finds the bar where sections meet when the intros differ", () => {
  const a = makeSong({ bars: 80, plan: [[0, "intro"], [16, "intro"], [32, "build"], [40, "drop"], [56, "breakdown"], [64, "outro"]] });
  const b = makeSong({ bpm: 126, firstBeat: 0.7, pickup: 2, plan: CLUB });
  const [best] = planMix(a, b);
  assert.equal(best.aBar, 16);
  assert.equal(reason(best, "boundaries").value, 1);
  assert.deepEqual(best.overlap, { startBar: 16, endBar: 80 });
  // Asking for B's drop finds A's drop.
  const [drop] = planMix(a, b, { bBar: 24 });
  assert.deepEqual([drop.aBar, drop.bBar, reason(drop, "landing").label], [40, 24, "drop"]);
});

test("candidates are ranked, distinct, limited, and explained by numbers that add up", () => {
  const a = makeSong({ plan: CLUB }), b = makeSong({ bpm: 120, plan: [[0, "intro"], [8, "drop"], [24, "outro"]], bars: 32 });
  const plans = planMix(a, b, { limit: 5 });
  assert.equal(plans.length, 5);
  assert.equal(new Set(plans.map((p) => p.aBar)).size, 5);
  plans.forEach((p, i) => {
    assert.ok(i === 0 || p.score <= plans[i - 1].score);
    const weight = p.reasons.reduce((s, r) => s + r.weight, 0);
    assert.ok(Math.abs(p.score - p.reasons.reduce((s, r) => s + r.value * r.weight, 0) / weight) < 1e-12);
    assert.ok(p.reasons.every((r) => r.value >= 0 && r.value <= 1));
    assert.ok(p.overlap.endBar - p.overlap.startBar >= 8);
  });
  assert.deepEqual(plans, planMix(a, b, { limit: 5 }));
});

const sway = (depth: number, length: number) => (beat: number): number => 1 + depth * Math.sin(beat / length);
const PAIRS: [name: string, a: Shape, b: Shape][] = [
  ["steady", {}, { bpm: 125, pickup: 1 }],
  ["A drifts", { drift: sway(0.03, 17) }, { bpm: 131 }],
  ["B drifts", { firstBeat: 1.3 }, { bpm: 122, drift: sway(0.04, 23), pickup: 3 }],
  ["both drift", { drift: sway(0.02, 11) }, { bpm: 133, drift: sway(0.03, 29) }],
  ["half time", { bpm: 140, drift: sway(0.02, 13) }, { bpm: 71, bars: 32, drift: sway(0.03, 7) }],
  ["double time", { bpm: 87 }, { bpm: 172, drift: sway(0.03, 19) }],
  ["waltz", { beatsPerBar: 3, drift: sway(0.02, 9) }, { beatsPerBar: 3, bpm: 124 }],
];

test("downbeats of B land on downbeats of A, on steady and drifting grids", () => {
  for (const [name, shapeA, shapeB] of PAIRS) {
    const a = makeSong(shapeA), b = makeSong(shapeB);
    for (const plan of planMix(a, b, { bBar: 4 })) {
      const { beatsOfA } = plan.tempo;
      assert.ok(plan.downbeatsMeet);
      const step = Math.max(1, 1 / beatsOfA);                      // at double time every other bar of B starts a bar of A
      for (let bar = 0; bar * step + 4 < b.grid.downbeats.length; bar++) {
        const barA = plan.aBar + bar * step * beatsOfA;
        const error = timeInA(plan.warp, downbeat(b, 4 + bar * step)) - downbeat(a, barA);
        assert.ok(Math.abs(error) < 1e-9, `${name}, bar ${bar}: ${error}`);
      }
    }
  }
});

test("the map runs both ways, never backwards, and its ratio is its slope", () => {
  for (const [name, shapeA, shapeB] of PAIRS) {
    const { warp, tempo } = planMix(makeSong(shapeA), makeSong(shapeB))[0];
    let last = -Infinity;
    for (let t = -5; t < 130; t += 0.0837) {
      const a = timeInA(warp, t);
      assert.ok(a > last, name);
      assert.ok(Math.abs(timeInB(warp, a) - t) < 1e-9, name);
      last = a;
    }
    for (const p of warp) assert.ok(Math.abs(p.ratio / tempo.ratio - 1) < 0.1, `${name}: ${p.ratio}`);
  }
  assert.equal(planMix(makeSong(), makeSong({ bpm: 125 }))[0].warp.length, 1);
});

test("a steady grid with rounded beat times still plays at one speed", () => {
  const b = makeSong({ bpm: 125.7 });
  b.grid.beats = b.grid.beats.map((t) => Math.round(t * 1000) / 1000);
  const [plan] = planMix(makeSong(), b);
  assert.equal(plan.warp.length, 1);
  assert.ok(Math.abs(plan.tempo.ratio - 128 / 125.7) < 1e-6);
});

test("3/4 over 4/4 is allowed but says that the bars part ways", () => {
  const [plan] = planMix(makeSong(), makeSong({ beatsPerBar: 3 }));
  assert.equal(plan.downbeatsMeet, false);
  assert.ok(Math.abs(timeInA(plan.warp, downbeat(makeSong({ beatsPerBar: 3 }), 0)) - downbeat(makeSong(), plan.aBar)) < 1e-9);
});

test("the key is judged with and without key lock", () => {
  const a = makeSong({ bpm: 128, key: key(9, "minor") }), b = makeSong({ bpm: 128 / 2 ** (2 / 12), key: key(7, "minor") });
  const [{ key: k }] = planMix(a, b);
  assert.deepEqual([k.locked.relation, k.unlocked.relation, k.unlocked.cents], ["far", "same", 0]);
});

test("short songs, no sections and forced counting still give an answer", () => {
  assert.equal(planMix(makeSong({ bars: 4 }), makeSong({ bars: 2 }))[0].overlap.endBar, 2);
  const bare = makeSong(); bare.sections = [];
  assert.equal(planMix(bare, bare)[0].aBar, 0);
  const [forced] = planMix(makeSong({ bpm: 140 }), makeSong({ bpm: 70 }), { beatsOfA: 1 });
  assert.ok(Math.abs(forced.tempo.percent - 100) < 1e-6);
});
