/** Print one song's analysis for a sanity read. node tests/look.mts <dir> <id...> */
import { activations, ids, meta, spec } from "../node/cached.mts";
import { findGrid } from "../../frontend/lib/engine/metre.ts";
import { findSections } from "../../frontend/lib/engine/sections.ts";
import { barLevels, findEvents, frameEnergy } from "../../frontend/lib/engine/events.ts";

const [dir, ...want] = process.argv.slice(2);
for (const id of want.length ? want : ids(dir, process.env.MODEL ?? "structure1")) {
  const t0 = performance.now();
  const a = activations(dir, id, process.env.MODEL ?? "structure1"), { duration } = meta(dir, id);
  const grid = findGrid(a.beat, a.downbeat, duration), t1 = performance.now();
  const { sections, edm } = findSections(a, grid, duration);
  const lv = barLevels(frameEnergy(spec(dir, id)), grid, duration), ev = findEvents(lv, sections, grid);
  console.log(`\n${id}  ${duration.toFixed(0)}s  ${grid.bpm} BPM ${grid.beatsPerBar}/4 ${grid.steady ? "steady" : "loose"} conf ${grid.confidence.toFixed(2)}  style[1]=${edm.toFixed(2)}  grid ${(t1 - t0).toFixed(0)} ms`);
  console.log("  " + sections.map((s) => `${s.bar + 1}:${s.label}(${s.confidence.toFixed(2)})`).join(" "));
  for (const s of ["drums", "bass", "other", "vocals"] as const) console.log("  " + s.padEnd(7) + [...lv.on[s]].map((v) => (v ? "#" : ".")).join(""));
  console.log("  " + ev.filter((e) => ["drop", "vocal-in", "breakdown"].includes(e.kind)).map((e) => `${e.kind}@${e.bar + 1}[${e.confidence.toFixed(2)}] ${JSON.stringify(e.facts)}`).join("  "));
}
