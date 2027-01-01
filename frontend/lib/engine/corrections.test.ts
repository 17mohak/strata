import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fcp7Xml } from "../export/fcpxml7.ts";
import { rekordboxXml } from "../export/rekordbox.ts";
import { resolveEdl } from "../export/resolveEdl.ts";
import type { ExportSong } from "../export/types.ts";
import { unpackAnalysis } from "../state/unpack.ts";
import { constantGrid, correct, halfAnchor, levelsFor, scaledTempo } from "./corrections.ts";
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

const demo = (id: string) => unpackAnalysis(JSON.parse(readFileSync(new URL(`../../public/demos/${id}/analysis.json`, import.meta.url), "utf8")));
const demos = (JSON.parse(readFileSync(new URL("../../public/demos/demos.json", import.meta.url), "utf8")) as { id: string; title: string }[]).map((d) => ({ ...d, ...demo(d.id) }));
const kept = (a: Analysis) => a.events.filter((e) => e.index !== undefined || e.kind === "breakdown");
const grids = ({ grid: g }: Analysis) => {
  const beat = 60 / g.bpm, anchor = barTime(g, 0), { beatsPerBar } = g;
  return { half: { bpm: g.bpm / 2, anchor, beatsPerBar }, double: { bpm: g.bpm * 2, anchor, beatsPerBar }, "a hundredth more": { bpm: g.bpm + 0.01, anchor, beatsPerBar }, "a beat later": { bpm: g.bpm, anchor: anchor + beat, beatsPerBar }, "two beats later": { bpm: g.bpm, anchor: anchor + 2 * beat, beatsPerBar }, tapped: { bpm: 111.1, anchor: anchor + 0.3, beatsPerBar } };
};

test("a corrected grid keeps every drop, vocal entry and breakdown, each on the bar nearest to it", () => {
  for (const { title, ...base } of demos) for (const [name, grid] of Object.entries(grids(base.analysis))) {
    const now = correct(base, { grid }).analysis, was = kept(base.analysis), bar = (60 / grid.bpm) * grid.beatsPerBar;
    assert.deepEqual(kept(now).map((e) => [e.kind, e.index]), was.map((e) => [e.kind, e.index]), `${title}, ${name}`);
    kept(now).forEach((e, i) => {
      assert.ok(Math.abs(e.time - was[i].time) <= bar / 2 + 1e-6, `${title}, ${name}: ${e.kind} moved from ${was[i].time} to ${e.time}`);
      assert.ok(Math.abs(e.time - barTime(now.grid, e.bar)) < 1e-9);
    });
  }
});

test("the only drop of Running Free is in every export at half tempo", () => {
  const { analysis, ...rest } = demo("131965"), half = correct({ analysis, ...rest }, { grid: grids(analysis).half }).analysis;
  const drop = half.events.find((e) => e.kind === "drop")!, song: ExportSong = { title: "Running Free", artist: "", fileName: "a.wav", sampleRate: 44100, analysis: half };
  assert.deepEqual([drop.bar + 1, Math.round(drop.time * 10) / 10], [14, 36.7]);
  for (const file of [rekordboxXml([song]), fcp7Xml(song, { fps: 25 }), resolveEdl(song, { fps: 25 })]) assert.match(file, /DROP 1[^<\n]*BAR 14/);
});

test("silences are counted in the new bars, and only whole ones", () => {
  const facts = (bpm: number) => correct(song(), { grid: { bpm, anchor: 0, beatsPerBar: 4 } }).analysis.events.find((e) => e.kind === "drop")!.facts.lowEndGoneBars;
  assert.deepEqual([facts(60), facts(120), facts(240), facts(45)], [4, 8, 16, 3]);
});

test("a section put right is still what makes a drop, also on a corrected grid", () => {
  const s = song(), { sections } = s.analysis, as = (label: "drop" | "verse") => sections.map((x, i) => ({ time: x.start, label: i === 3 ? label : x.label }));
  const grid = { bpm: 60, anchor: 2, beatsPerBar: 4 }; // the new bars begin between the old ones
  const on = correct(s, { grid, sections: as("drop") }).analysis, drop = on.events.find((e) => e.kind === "drop")!;
  assert.equal(drop.bar, on.sections[3].bar);
});

test("HALF leaves the sections and drops where they are heard, wherever the playhead stands", () => {
  const heard = (a: Analysis) => [...a.sections.map((s) => s.start), ...a.events.filter((e) => e.kind === "drop").map((e) => e.time)];
  for (const { title, ...base } of demos.filter((d) => ["131965", "144631", "114393"].includes(d.id))) for (const bar of [0, 1, 20, 33]) {
    const g = base.analysis.grid, grid = { bpm: g.bpm / 2, anchor: halfAnchor(base.analysis, barTime(g, bar) + 0.2), beatsPerBar: g.beatsPerBar }, was = heard(base.analysis), now = heard(correct(base, { grid }).analysis);
    assert.equal(now.length, was.length);
    now.forEach((t, i) => assert.ok(Math.abs(t - was[i]) < 0.02, `${title}, from bar ${bar + 1}: ${was[i]} moved to ${t}`));
  }
});

test("a song without its picture keeps its layers on a corrected grid", () => {
  for (const { title, analysis, levels } of demos) for (const [name, grid] of Object.entries(grids(analysis))) {
    const bare = { ...analysis, relief: { rate: 1, columns: 0, bands: 1, level: Object.fromEntries(STEMS.map((s) => [s, new Float32Array()])), bandLevel: {} } } as unknown as Analysis;
    const full = correct({ analysis, levels }, { grid }).levels, now = correct({ analysis: bare, levels }, { grid }).levels;
    assert.equal(now.bars, full.bars);
    for (const s of STEMS) {
      const same = now.on[s].filter((x, i) => x === full.on[s][i]).length / now.bars;
      assert.ok(same > 0.85, `${title}, ${name}: ${s} agrees in ${Math.round(same * 100)}% of the bars`);
    }
  }
});
