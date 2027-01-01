import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { byFit, over, STRETCHED } from "./fits.ts";
import { unpackAnalysis } from "./unpack.ts";

const at = (id: string) => unpackAnalysis(JSON.parse(readFileSync(new URL(`../../public/demos/${id}/analysis.json`, import.meta.url), "utf8"))).analysis;
const free = at("131965"), mercedes = at("144631"), living = at("097037"), yojimbo = at("114393"), ground = at("137299");
const near = { ...free, grid: { ...free.grid, bpm: 168, beats: free.grid.beats.map((t) => (t * 170) / 168) }, key: { ...free.key, tonic: 6, mode: "minor" as const } };

test("a song of nearly the same speed in a near key comes before every other, and half time counts as the same", () => {
  const songs = [mercedes, living, yojimbo, near].map((analysis, i) => ({ id: i, analysis }));
  assert.equal(byFit(free, songs)[0].id, 3);
  assert.ok(Math.abs(over(free, near).percent - 1.19) < 0.01);
  assert.equal(over(free, near).notes, 6);
  const half = { ...near, grid: { ...near.grid, bpm: 84, beats: near.grid.beats.filter((_, i) => i % 2 === 0), downbeats: near.grid.downbeats.filter((_, i) => i % 2 === 0).map((i) => i / 2) } };
  assert.ok(Math.abs(over(free, half).percent - 1.19) < 0.01);
});

test("the songs that would sound stretched are told apart", () => {
  for (const other of [mercedes, living, yojimbo]) assert.ok(Math.abs(over(free, other).percent) > STRETCHED);
  assert.ok(Math.abs(over(living, mercedes).percent) < 0.1);
});

test("no song that would sound stretched comes before one that would not, however well its key fits", () => {
  const all = { free, mercedes, living, yojimbo, ground };
  for (const [id, song] of Object.entries(all)) {
    const far = byFit(song, Object.entries(all).filter(([other]) => other !== id).map(([, analysis]) => ({ analysis }))).map((x) => Math.abs(x.fit!.percent) > STRETCHED);
    assert.deepEqual(far, [...far].sort((x, y) => Number(x) - Number(y)), id);
  }
  assert.ok(over(living, yojimbo).notes > over(living, mercedes).notes);
  assert.equal(byFit(living, [{ id: "yojimbo", analysis: yojimbo }, { id: "mercedes", analysis: mercedes }])[0].id, "mercedes");
});

test("a song without an analysis stays in the list, at the end", () => {
  assert.deepEqual(byFit(free, [{ id: "a", analysis: null }, { id: "b", analysis: mercedes }, { id: "c", analysis: null }]).map((x) => x.id), ["b", "a", "c"]);
});
