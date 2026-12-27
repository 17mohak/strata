/**
 * Run the shipping analysis over cached features and write one JSON per song for bench/score.py.
 *   node bench/run.mts <features dir> <results dir> [structure model]
 */
import fs from "node:fs";
import path from "node:path";
import { assemble } from "../../frontend/lib/engine/analyse.ts";
import { chordProbabilities, keyFeatures } from "../../frontend/lib/engine/harmony.ts";
import { findGrid } from "../../frontend/lib/engine/metre.ts";
import { activations, ids, meta, readF16, spec } from "../node/cached.mts";

const [dir, out, model = "structure1"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
let n = 0;
const started = performance.now();
for (const id of ids(dir, model)) {
  const a = activations(dir, id, model), { duration } = meta(dir, id);
  const cq = readF16(path.join(dir, `${id}.cqh.f16`)), rows = cq.length / 144;
  const times = Float32Array.from({ length: rows }, (_, i) => Math.floor(i / 108) * 10 + ((i % 108) * 2048) / 22050);
  const grid = findGrid(a.beat, a.downbeat, duration);
  const { analysis: r } = assemble(spec(dir, id), a, grid, { data: cq, times }, readF16(path.join(dir, `${id}.cqh.chords.f16`)),
    keyFeatures(readF16(path.join(dir, `${id}.cqt.f16`)), chordProbabilities(readF16(path.join(dir, `${id}.cqt.chords.f16`)))), duration);
  fs.writeFileSync(path.join(out, `${id}.json`), JSON.stringify({
    duration, bpm: grid.bpm, steady: grid.steady, confidence: grid.confidence, beatsPerBar: grid.beatsPerBar,
    beats: grid.beats, downbeats: grid.downbeats.map((i) => grid.beats[i]),
    sections: r.sections.map((s) => [s.start, s.end, s.label, s.confidence]), chords: r.chords.map((c) => [c.start, c.end, c.label]),
    key: r.key, edm: r.style.edm, drops: r.events.filter((e) => e.kind === "drop").map((e) => e.time),
  }));
  n++;
}
console.log(`${n} songs analysed in ${((performance.now() - started) / 1000).toFixed(0)} s`);
