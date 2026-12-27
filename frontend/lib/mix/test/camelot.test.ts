import assert from "node:assert/strict";
import { test } from "node:test";
import { camelotCode, keyRelation, keyWithoutLock, semitonesAt } from "../camelot.ts";
import { key } from "./support.ts";

test("codes match the published wheel", () => {
  // C C# D Eb E F F# G Ab A Bb B. https://dj.studio/blog/camelot-wheel
  const major = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"];
  const minor = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"];
  major.forEach((code, tonic) => assert.equal(camelotCode({ tonic, mode: "major" }), code));
  minor.forEach((code, tonic) => assert.equal(camelotCode({ tonic, mode: "minor" }), code));
});

test("relations around A minor", () => {
  const am = key(9, "minor");
  const cases: [number, "major" | "minor", string, number][] = [
    [9, "minor", "same", 7], [4, "minor", "adjacent", 6], [2, "minor", "adjacent", 6], [0, "major", "relative", 7],
    [7, "major", "far", 6], [10, "minor", "far", 2], [3, "minor", "far", 2], [11, "minor", "far", 5], [9, "major", "far", 4],
  ];
  for (const [tonic, mode, relation, shared] of cases) {
    const r = keyRelation(am, key(tonic, mode));
    assert.deepEqual([r.relation, r.sharedNotes], [relation, shared], r.line);
    assert.equal(keyRelation(key(tonic, mode), am).relation, relation);
  }
});

test("only the four named relations occur, in the right numbers", () => {
  const all = (["major", "minor"] as const).flatMap((mode) => Array.from({ length: 12 }, (_, tonic) => key(tonic, mode)));
  for (const a of all) {
    const count: Record<string, number> = {};
    for (const b of all) { const { relation } = keyRelation(a, b); count[relation] = (count[relation] ?? 0) + 1; }
    assert.deepEqual(count, { same: 1, adjacent: 2, relative: 1, far: 20 });
  }
});

test("a shift moves the key, and what is left over is reported in cents", () => {
  const am = key(9, "minor", 0.9), gm = key(7, "minor", 0.4);
  assert.equal(keyRelation(am, gm).relation, "far");
  const up = keyRelation(am, gm, 2.13);
  assert.deepEqual([up.relation, up.b, up.cents, up.confidence], ["same", "8A", 13, 0.4]);
  assert.equal(up.line, "8A / 8A · SAME KEY · 7 OF 7 NOTES SHARED · +13 CENTS");
  assert.equal(keyRelation(am, gm, -10).relation, "same");
  assert.equal(keyRelation(am, am, -0.4).cents, -40);
});

test("without key lock the key follows the tempo", () => {
  assert.equal(semitonesAt(2), 12);
  assert.equal(semitonesAt(1), 0);
  const faster = keyWithoutLock(key(9, "minor"), 1.06);
  assert.equal(faster.camelot, "3A");
  assert.equal(faster.line, "KEY LOCK OFF · +6.0% TEMPO IS +1.01 SEMITONES · 8A PLAYS AS 3A");
  assert.equal(keyWithoutLock(key(9, "minor"), 0.98).camelot, "8A");
  assert.match(keyWithoutLock(key(9, "minor"), 0.94).line, /-6.0% TEMPO IS -1.07 SEMITONES · 8A PLAYS AS 1A$/);
});
