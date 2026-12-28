import assert from "node:assert/strict";
import { test } from "node:test";
import { constantGrid, correct, levelsFor, scaledTempo } from "./corrections.ts";
import { barTime, nearestBar } from "./metre.ts";
import { findEvents } from "./events.ts";
import { STEMS, type Analysis, type Relief, type Stem } from "./types.ts";

/** 64 bars at 120: bass and drums drop out for bars 25-32 and come back at 33. */
function song(): { analysis: Analysis; levels: ReturnType<typeof levelsFor> } {
  const duration = 128, rate = 25, columns = duration * rate, grid = constantGrid(120, 0, 4, duration);
  const playing = (s: Stem, bar: number) => (s === "bass" || s === "drums" ? bar < 24 || bar >= 32 : s === "vocals" ? bar >= 8 : true);
  const level = Object.fromEntries(STEMS.map((s) => [s, Float32Array.from({ length: columns }, (_, i) => (playing(s, Math.floor(i / rate / 2)) ? 0.5 : 0.001))])) as Relief["level"];
  const relief: Relief = { rate, columns, bands: 1, level, bandLevel: Object.fromEntries(STEMS.map((s) => [s, new Uint8Array(columns)])) as Relief["bandLevel"] };
  const sections = [[0, "intro"], [8, "verse"], [24, "breakdown"], [32, "drop"]].map(([bar, label], i, all) => ({ bar: bar as number, label: label as "drop", start: (bar as number) * 2, end: i + 1 < all.length ? (all[i + 1][0] as number) * 2 : duration, confidence: 0.8 }));
  const key = { tonic: 9, mode: "minor" as const, name: "Am", camelot: "8A", confidence: 0.5, runnerUp: { name: "C", camelot: "8B" } };
  const bare = { version: 1, duration, grid, sections, style: { edm: 1, pop: 0 }, key, chords: [], events: [], relief } as Analysis;
  const levels = levelsFor(bare, grid);
  return { analysis: { ...bare, events: findEvents(levels, sections, grid) }, levels };
}

test("the drop is found where bass and drums return, with the bars counted", () => {
  const drop = song().analysis.events.find((e) => e.kind === "drop")!;
  assert.equal(drop.bar, 32);
  assert.equal(drop.facts.lowEndGoneBars, 8);
  assert.deepEqual([...drop.stems].sort(), ["bass", "drums"]);
});

test("no corrections returns the same objects", () => {
  const s = song();
  assert.equal(correct(s, {}), s);
});

test("a new tempo moves the grid but leaves boundaries where they are heard", () => {
  const s = song(), out = correct(s, { grid: { bpm: 60, anchor: 0, beatsPerBar: 4 } }).analysis;
  assert.equal(out.grid.downbeats.length, 32);
  assert.equal(out.sections[3].bar, 16);
  assert.ok(Math.abs(out.sections[3].start - 64) < 1e-9);
  assert.equal(out.events.find((e) => e.kind === "drop")!.time, 64);
});

test("the anchor is a downbeat, wherever it lies in the song", () => {
  const g = constantGrid(127.3, 41.237, 4, 200), bar = nearestBar(g, 41.237);
  assert.ok(Math.abs(barTime(g, bar) - 41.237) < 1e-9);
  assert.ok(g.beats[0] >= 0 && g.beats[0] < 60 / 127.3);
});

test("drops marked by hand replace the found ones and are measured", () => {
  const out = correct(song(), { drops: [16.3, 64] }).analysis.events.filter((e) => e.kind === "drop");
  assert.deepEqual(out.map((e) => [e.bar, e.index]), [[8, 1], [32, 2]]);
  assert.equal(out[1].facts.lowEndGoneBars, 8);
  assert.equal(out[0].facts.lowEndGoneBars, undefined);
});

test("the key keeps the engine's own guess as the runner-up", () => {
  const { key } = correct(song(), { key: { tonic: 7, mode: "major" } }).analysis;
  assert.deepEqual([key.name, key.camelot, key.runnerUp.name], ["G", "9B", "Am"]);
});

test("doubling or halving never lands on a tempo that is neither", () => {
  assert.equal(scaledTempo(120, 2), 240);
  assert.equal(scaledTempo(87, 2), 174);
  assert.equal(scaledTempo(174, 0.5), 87);
  assert.equal(scaledTempo(133.58, 2), null); // was quietly saved as 240
  assert.equal(scaledTempo(70, 0.5), null);
});
