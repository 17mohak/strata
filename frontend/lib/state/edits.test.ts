import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { demoEdits, demoShown, keepDemo } from "./edits.ts";
import { unpackAnalysis } from "./unpack.ts";

let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) }, configurable: true });
});
const free = () => unpackAnalysis(JSON.parse(readFileSync(new URL("../../public/demos/131965/analysis.json", import.meta.url), "utf8")));
const half = { grid: { bpm: 85, anchor: 0.0005, beatsPerBar: 4 } };

test("what was put right in a demo is there the next time, and each demo has its own", () => {
  keepDemo("131965", { corrections: half });
  keepDemo("131965", { cue: 36.7 });
  assert.deepEqual(demoEdits("131965"), { corrections: half, cue: 36.7 });
  assert.deepEqual(demoEdits("144631"), { corrections: {}, cue: 0 });
  const { analysis } = demoShown("131965", free());
  assert.equal(analysis.grid.bpm, 85);
  assert.equal(analysis.events.filter((e) => e.kind === "drop").length, 1);
});

test("UNDO ALL leaves nothing behind", () => {
  keepDemo("131965", { corrections: half });
  keepDemo("131965", { corrections: {} });
  assert.equal(saved.size, 0);
  const base = free();
  assert.equal(demoShown("131965", base), base);
});

test("a browser that stores nothing plays the demos as they are", () => {
  Object.defineProperty(globalThis, "localStorage", { get: () => { throw new Error("denied"); }, configurable: true });
  keepDemo("131965", { corrections: half });
  assert.deepEqual(demoEdits("131965"), { corrections: {}, cue: 0 });
});
