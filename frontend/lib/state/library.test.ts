import assert from "node:assert/strict";
import { test } from "node:test";
import { constantGrid } from "../engine/corrections.ts";
import { STEMS, type Analysis } from "../engine/types.ts";
import { listCrate, type CrateSong } from "./library.ts";

const none = <T>(f: () => T) => Object.fromEntries(STEMS.map((s) => [s, f()]));
const duration = 60;
const analysis = {
  version: 1, duration, grid: constantGrid(133.58, 0, 4, duration), sections: [{ bar: 0, label: "intro", start: 0, end: duration, confidence: 1 }],
  style: { edm: 1, pop: 0 }, key: { tonic: 7, mode: "minor", name: "Gm", camelot: "6A", confidence: 0.56, runnerUp: { name: "Bb", camelot: "6B" } }, chords: [], events: [],
  relief: { rate: 5, columns: 300, bands: 1, level: none(() => new Float32Array(300)), bandLevel: none(() => new Uint8Array(300)) },
} as unknown as Analysis;
const song = (id: string, added: number, corrections: CrateSong["corrections"]) =>
  ({ id, title: id, artist: "", fileName: `${id}.mp3`, added, analysis, levels: { bars: 0, mix: new Float32Array(), db: none(() => new Float32Array()), on: none(() => new Uint8Array()) }, corrections, cue: 0, audio: true }) as unknown as CrateSong;

/** Just enough of IndexedDB to read the crate. */
function holding(songs: CrateSong[]) {
  const answer = (result: unknown) => {
    const r = { result, onsuccess: null as null | (() => void) };
    queueMicrotask(() => r.onsuccess?.());
    return r;
  };
  const db = { transaction: () => ({ objectStore: () => ({ getAll: () => answer(songs) }) }) };
  Object.assign(globalThis, { indexedDB: { open: () => answer(db) } });
}

test("the crate lists the tempo and key the deck will show, the person's own where they gave them", async () => {
  holding([song("corrected", 2, { grid: { bpm: 240, anchor: 0, beatsPerBar: 4 }, key: { tonic: 11, mode: "major" } }), song("untouched", 1, {})]);
  const [corrected, untouched] = await listCrate();
  assert.deepEqual([corrected.bpm, corrected.key, corrected.camelot], [240, "B", "1B"]);
  assert.deepEqual([untouched.bpm, untouched.key, untouched.camelot], [133.58, "Gm", "6A"]);
});
