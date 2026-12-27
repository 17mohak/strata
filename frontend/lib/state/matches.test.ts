import assert from "node:assert/strict";
import { test } from "node:test";
import { STEMS } from "../engine/types.ts";
import { AXES, parseLibrary, placeOnMap, project, soundsLike, tempoFit, whatMixes, type Mine, type Tune } from "./matches.ts";

let seed = 5;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const unit = (v: number[]) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const layer = () => unit(Array.from({ length: AXES }, rnd));
const near = (v: number[], e: number) => unit(v.map((x) => x + (e * rnd()) / 8));
const tune = (i: number, v: number[][], more: Partial<Tune> = {}): Tune => ({
  id: `t${i}`, title: `T${i}`, artist: `A${i}`, page: { url: "", licence: "", genre: "" }, bpm: 124, steady: true, key: { tonic: 9, mode: "minor", confidence: 0.9 },
  x: i / 100, y: 0, v: Float32Array.from(v.flat()), has: v.map((x) => x.some(Boolean)), ...more,
});
const none = () => new Array<number>(AXES).fill(0);
const base = STEMS.map(layer);
const mine: Mine = { id: "me", bpm: 124, key: { tonic: 9, mode: "minor", name: "Am", camelot: "8A", confidence: 0.9, runnerUp: { name: "", camelot: "" } }, v: Float32Array.from(base.flat()), has: [true, true, true, true] };
const crowd = Array.from({ length: 200 }, (_, i) => tune(i, STEMS.map(layer)));

test("a song that shares only the drum sound is found by its drums and says so", () => {
  const twin = tune(500, [near(base[0], 0.3), layer(), layer(), layer()]);
  const [first] = soundsLike(mine, [...crowd, twin], ["drums"]);
  assert.equal(first.tune.id, "t500");
  assert.deepEqual(first.reasons, [{ kind: "layer", stem: "drums", closer: 1 }]);
  const all = soundsLike(mine, [...crowd, twin], [...STEMS], 300).find((m) => m.tune.id === "t500")!;
  assert.equal(all.reasons[0].kind === "layer" && all.reasons[0].stem, "drums");
});
test("songs without the layer asked for are left out", () => {
  const silent = tune(501, [base[0], base[1], base[2], none()]);
  assert.ok(!soundsLike(mine, [silent, ...crowd], ["vocals"]).some((m) => m.tune.id === "t501"));
  assert.deepEqual(soundsLike({ ...mine, has: [true, true, true, false] }, crowd, ["vocals"]), []);
});
test("reasons differ between matches", () => {
  const said = whatMixes(mine, crowd.map((t, i) => ({ ...t, bpm: 120 + (i % 9) }))).map((m) => JSON.stringify(m.reasons));
  assert.equal(new Set(said).size, said.length);
});
test("tempo and key are gates, half time counts as the same beat", () => {
  assert.deepEqual(tempoFit(124, 62), { percent: 0, times: 2 });
  const ids = whatMixes(mine, [
    tune(1, base), tune(2, base, { bpm: 62 }), tune(3, base, { bpm: 134 }), tune(4, base, { key: { tonic: 3, mode: "minor", confidence: 0.9 } }),
    tune(5, base, { key: { tonic: 4, mode: "minor", confidence: 0.9 } }), tune(6, base, { steady: false }),
  ]).map((m) => m.tune.id).sort();
  assert.deepEqual(ids, ["t1", "t2", "t5"]);
});
test("one song per artist from the library", () => {
  assert.equal(soundsLike(mine, crowd.map((t) => ({ ...t, artist: "Same" })), ["drums"]).length, 1);
});
test("files round trip, and the map puts a song next to its twin", () => {
  const q = Int8Array.from([...base.flat(), ...crowd[0].v], (x) => Math.round(x * 127));
  const songs = { songs: [["a", "b", "u", "l", "g", "G", 120.5, 0.5, 19, 0.8, 0.9, 0.1], ["c", "d", "u", "l", "g", "G", 90, 0.1, 0, 0.4, 0.1, 0.9]] };
  // basis: mean 0, axes = first 64 unit directions, as half floats (1.0 = 0x3c00)
  const b = new Uint16Array(4 * 512 * (AXES + 1));
  for (let s = 0; s < 4; s++) for (let a = 0; a < AXES; a++) b[s * 512 * (AXES + 1) + 512 + a * 512 + a] = 0x3c00;
  const lib = parseLibrary(songs, q.buffer, b.buffer);
  assert.deepEqual([lib.tunes[0].key, lib.tunes[0].steady, lib.tunes[1].steady], [{ tonic: 9, mode: "minor", confidence: 0.8 }, true, false]);
  const raw = new Float32Array(2048);
  base.forEach((v, s) => v.forEach((x, i) => (raw[s * 512 + i] = x)));
  const p = project(raw, lib.basis);
  assert.ok(p.has.every(Boolean) && Math.abs(p.v[3] - base[0][3]) < 1e-3);
  const at = placeOnMap({ ...mine, ...p }, lib.tunes);
  assert.ok(Math.hypot(at.x - 0.9, at.y - 0.1) < 0.02, JSON.stringify(at));
});
