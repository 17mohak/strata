import assert from "node:assert/strict";
import { test } from "node:test";
import type { Analysis } from "../../engine/types.ts";
import { timeInB } from "../align.ts";
import { barBeat, beatClock } from "../clock.ts";
import { bestShift, notesOf, planMash, sings, type Side } from "../mash.ts";
import { key, makeLevels, makeSong, type Shape } from "./support.ts";

const BARS = 80, PLAN: Shape["plan"] = [[0, "intro"], [16, "verse"], [32, "build"], [40, "chorus"], [56, "verse"], [72, "outro"]];
const chords = (song: Analysis, labels: string[]) => ({ ...song, chords: song.sections.length ? labels.map((label, i) => ({ start: (i * song.duration) / labels.length, end: ((i + 1) * song.duration) / labels.length, label, confidence: 1 })) : [] }) as Analysis;
const singer = (shape: Shape = {}, from = 16, to = 72): Side => ({ analysis: makeSong({ bars: BARS, plan: PLAN, ...shape }), levels: makeLevels(BARS, -12, { drums: { db: -14 }, bass: { db: -16 }, other: { db: -16 }, vocals: { db: -14, from, to } }) });
const beat = (shape: Shape = {}): Side => ({ analysis: makeSong({ bars: BARS, bpm: 126, firstBeat: 0.6, plan: [[0, "intro"], [24, "drop"], [56, "breakdown"], [64, "outro"]], ...shape }), levels: makeLevels(BARS, -12, { drums: { db: -14, from: 8 }, bass: { db: -16, from: 24, to: 56 }, other: { db: -16 } }) });

test("a chord name gives its notes", () => {
  assert.deepEqual(notesOf("C"), [0, 4, 7]);
  assert.deepEqual(notesOf("F#m7"), [6, 9, 1, 4]);
  assert.deepEqual(notesOf("N"), []);
});
test("the beat drops where the singer's chorus begins, downbeat on downbeat", () => {
  const a = singer(), b = beat(), m = planMash(a, b)!;
  assert.equal(m.plan.aBar, 40);
  assert.equal(m.plan.bBar, 24);
  assert.equal(m.together, 32);
  assert.ok(m.plan.downbeatsMeet);
  const at = (s: Side, bar: number) => beatClock(s.analysis.grid).time(barBeat(s.analysis.grid, bar));
  for (const n of [0, 7, 20]) assert.ok(Math.abs(timeInB(m.plan.warp, at(a, 40 + n)) - at(b, 24 + n)) < 0.002);
  // two bars at 128 are under four seconds
  assert.equal(m.lead, 2);
  assert.equal(planMash(singer({ bpm: 88 }), beat({ bpm: 88 }))!.lead, 1);
});
test("without a voice, or without a beat, there is nothing to mash", () => {
  const silent = { ...singer(), levels: makeLevels(BARS, -12, { drums: { db: -14 }, vocals: { db: -14, to: 6 } }) };
  assert.equal(sings(silent), false);
  assert.equal(planMash(silent, beat()), null);
  assert.equal(planMash(singer(), { ...beat(), levels: makeLevels(BARS, -12, { other: { db: -14 } }) }), null);
});
test("the beat moves to the singer's notes, by the shorter way", () => {
  const a = chords(makeSong({ key: key(9, "minor") }), ["Am", "F", "C", "G"]);
  assert.equal(bestShift(a, a), 0);
  assert.equal(bestShift(a, chords(makeSong({ key: key(7, "minor") }), ["Gm", "D#", "A#", "F"])), 2);
  assert.equal(bestShift(a, chords(makeSong({ key: key(0, "minor") }), ["Cm", "G#", "D#", "A#"])), -3);
  // C major is the same seven notes, and a key nobody is sure of decides nothing
  assert.equal(bestShift(a, chords(makeSong({ key: key(0, "major") }), ["C", "G", "Am", "F"])), 0);
  assert.equal(bestShift(a, chords(makeSong({ key: key(3, "major", 0) }), ["Am", "F", "C", "G"])), 0);
});
