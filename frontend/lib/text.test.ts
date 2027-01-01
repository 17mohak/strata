import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { LABELS } from "./engine/corrections.ts";
import { eventCues, sectionCues } from "./export/cues.ts";
import { unpackAnalysis } from "./state/unpack.ts";
import { padLabel, sectionName } from "./text.ts";

test("SECTIONS and MOMENTS of Running Free agree on how many drops there are", () => {
  const { analysis: a } = unpackAnalysis(JSON.parse(readFileSync(new URL("../public/demos/131965/analysis.json", import.meta.url), "utf8")));
  const sections = a.sections.map((s) => sectionName(s.label)), moments = a.events.map((e) => padLabel(e)[0]);
  assert.equal(sections.filter((n) => n === "main").length, 8);
  assert.deepEqual([...sections, ...moments].filter((n) => /drop/i.test(n)), ["DROP 1"]);
  assert.deepEqual([...eventCues(a), ...sectionCues(a)].map((c) => c.head).filter((n) => /drop/i.test(n)), ["DROP 1"]);
});

test("every section has a name of its own", () => assert.equal(new Set(LABELS.map(sectionName)).size, LABELS.length));
