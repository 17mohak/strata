import assert from "node:assert/strict";
import { test } from "node:test";
import { planMix } from "../align.ts";
import type { MixPlan } from "../align.ts";
import { findClashes } from "../clash.ts";
import type { Clash } from "../clash.ts";
import type { BarLevels } from "../types.ts";
import type { Analysis } from "../../engine/types.ts";
import { key, makeLevels, makeSong } from "./support.ts";

const close = (a: number, b: number, within = 1e-6): void => assert.ok(Math.abs(a - b) <= within, `${a} for ${b}`);
/** Plan that puts bar one of B on `aBar`. */
const at = (a: Analysis, b: Analysis, aBar: number): MixPlan => {
  const plan = planMix(a, b, { limit: 1000, minOverlapBars: 1 }).find((p) => p.aBar === aBar);
  assert.ok(plan);
  return plan;
};
const only = (clashes: Clash[], kind: Clash["kind"]): Clash[] => clashes.filter((c) => c.kind === kind);

const a = makeSong({ bars: 32 }), b = makeSong({ bars: 32, bpm: 125 });

test("two voices at once are one span over the bars they share", () => {
  const la = makeLevels(32, -10, { vocals: { db: -16, from: 4, to: 12 } });
  const lb = makeLevels(32, -12, { vocals: { db: -22, from: 0, to: 6 } });
  const [clash, ...rest] = findClashes(at(a, b, 8), a, b, la, lb);     // B's bars 0 to 5 sound over A's bars 8 to 13
  assert.equal(rest.length, 0);
  assert.deepEqual([clash.kind, clash.startBar, clash.endBar], ["vocals", 8, 12]);
  close(clash.start, a.grid.beats[32]); close(clash.end, a.grid.beats[48]);
  // The quieter voice, -22 dB, against the louder mix, -10 dB: 12 dB down is a quarter in amplitude.
  close(clash.severity, 10 ** (-12 / 20));
  close(clash.db.a, -16, 1e-4); close(clash.db.b, -22, 1e-4);
});

test("nothing is flagged when parts take turns or only one song has them", () => {
  const la = makeLevels(32, -10, { vocals: { db: -16, to: 8 }, bass: { db: -14 } });
  const lb = makeLevels(32, -10, { vocals: { db: -16, from: 8 }, drums: { db: -12 } });
  assert.deepEqual(findClashes(at(a, b, 0), a, b, la, lb), []);
});

test("a gap splits a span, and the worst bar is named", () => {
  const la = makeLevels(32, -10, { bass: { db: -12 } });
  const lb = makeLevels(32, -10, { bass: { db: -20 } });
  lb.on.bass[5] = 0;
  lb.db.bass[7] = -13;
  const spans = only(findClashes(at(a, b, 0), a, b, la, lb), "bass");
  assert.deepEqual(spans.map((s) => [s.startBar, s.endBar, s.worst.bar]), [[0, 5, 0], [6, 32, 7]]);
  close(spans[1].worst.severity, 10 ** (-3 / 20));
});

test("severity never leaves 0 to 1 and rises with the quieter part", () => {
  let last = 0;
  for (const db of [-60, -30, -20, -12, -6, 0, 6]) {
    const [c] = findClashes(at(a, b, 0), a, b, makeLevels(32, -8, { vocals: { db: 6 } }), makeLevels(32, -8, { vocals: { db } }));
    assert.ok(c.severity >= last && c.severity <= 1);
    last = c.severity;
  }
  assert.equal(last, 1);
});

test("keys clash only where both songs have pitched parts, scaled by the notes they do not share", () => {
  const far = makeSong({ bars: 32, key: key(3, "minor") });            // 2A against 8A: two notes in common
  const mild = makeSong({ bars: 32, key: key(11, "minor") });          // 10A: five notes
  const near = makeSong({ bars: 32, key: key(4, "minor") });           // 9A: one step
  const la = makeLevels(32, -10, { drums: { db: -12 }, other: { db: -16, from: 8, to: 16 } });
  const lb = makeLevels(32, -10, { drums: { db: -12 }, bass: { db: -16 } });
  const clash = (song: Analysis): Clash[] => only(findClashes(at(a, song, 0), a, song, la, lb), "key");
  assert.deepEqual(clash(far).map((c) => [c.startBar, c.endBar, c.key?.b]), [[8, 16, "2A"]]);
  close(clash(far)[0].severity, 10 ** (-6 / 20));
  close(clash(mild)[0].severity, 10 ** (-6 / 20) * 2 / 5);
  assert.deepEqual(clash(near), []);
});

test("without key lock the shifted key is the one that counts", () => {
  const song = makeSong({ bars: 32, bpm: 128 / 2 ** (2 / 12), key: key(7, "minor") });
  const levels = makeLevels(32, -10, { other: { db: -16 } });
  const plan = at(a, song, 0);
  assert.equal(findClashes(plan, a, song, levels, levels).length, 1);
  assert.equal(findClashes(plan, a, song, levels, levels, { keyLock: false }).length, 0);
});

test("half and double time compare the bars that really sound together", () => {
  const vocals = (from: number, to: number): BarLevels => makeLevels(32, -10, { vocals: { db: -16, from, to } });
  const slow = makeSong({ bars: 32, bpm: 64 }), fast = makeSong({ bars: 32, bpm: 256 });
  // One bar of the slow song lasts two bars of A, one bar of the fast song half a bar.
  const span = (song: Analysis, from: number, to: number): number[][] =>
    findClashes(at(a, song, 0), a, song, makeLevels(32, -10, { vocals: { db: -16 } }), vocals(from, to)).map((c) => [c.startBar, c.endBar]);
  assert.deepEqual(span(slow, 3, 5), [[6, 10]]);
  assert.deepEqual(span(fast, 6, 9), [[3, 5]]);
  // Bar 5 of A holds bar 9 of the fast song, silent, and bar 8, singing: half the power is left.
  const [c] = findClashes(at(a, fast, 0), a, fast, makeLevels(32, -10, { vocals: { db: -16, from: 4, to: 5 } }), vocals(6, 9));
  close(c.severity, Math.sqrt(10 ** (-6 / 10) / 2));
});

test("drifting grids keep bars matched to the end", () => {
  const drift = (beat: number): number => 1 + 0.04 * Math.sin(beat / 15);
  const x = makeSong({ bars: 64, drift }), y = makeSong({ bars: 64, bpm: 121, drift: (beat) => drift(beat + 40) });
  const la = makeLevels(64, -10, { bass: { db: -16 } }), lb = makeLevels(64, -10, { bass: { db: -16, from: 50, to: 51 } });
  assert.deepEqual(findClashes(at(x, y, 3), x, y, la, lb).map((c) => [c.startBar, c.endBar]), [[53, 54]]);
});
