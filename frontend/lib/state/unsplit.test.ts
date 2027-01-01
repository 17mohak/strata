import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeckState } from "./deck.ts";
import { beforeSplit } from "./unsplit.ts";

const song = { id: "1", title: "Running Free", artist: "", source: "demo", duration: 196 } as const, analysis = {} as DeckState["analysis"];
const at = (s: Partial<DeckState>) => beforeSplit({ song: null, phase: "empty", analysis: null, work: null, ask: null, ...s });

test("a song that can be split has SPLIT in the tray, which covers the key on the deck", () => {
  assert.deepEqual(at({ song, analysis, phase: "solid" }), { text: "Split Running Free first.", why: true, key: "SPLIT" });
  assert.equal(at({ song, analysis, phase: "solid", work: { text: "Loading the sound", progress: 0.4, eta: null, device: null } }).key, "SPLIT"); // as on the deck
  assert.equal(at({ song, analysis, phase: "cracking" }).key, "SPLITTING");
});

test("without a song that can be split, the tray leads to one", () => {
  for (const s of [{}, { song: { ...song, source: "link" as const }, analysis, phase: "open" as const }, { song: { ...song, source: "file" as const }, phase: "solid" as const }]) assert.equal(at(s).key, "PICK A SONG");
});

test("a song on its way says how far it is", () => {
  assert.deepEqual(at({ song: { ...song, source: "file" }, phase: "solid", work: { text: "Splitting", progress: 0.634, eta: 20, device: null } }), { text: "Splitting 63%.", why: true, key: null });
  assert.equal(at({ song: { ...song, source: "file" }, phase: "solid", ask: { text: "", keys: [] } }).key, null);
});
