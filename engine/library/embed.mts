/**
 * Fingerprint the library with the shipping engine: node library/embed.mts [part] [parts]
 * Reads work/library/stems/<id>.s16 from split.py, writes work/library/dna/<id>.json (tempo, key, levels), then deletes
 * the audio. The four CLAP embeddings in <id>.f32 come from split.py, or from here with --clap: then both are kept, to compare. Runs until split.py is done.
 */
import fs from "node:fs";
import path from "node:path";
import { fingerprint } from "../../frontend/lib/engine/dna.ts";
import { chordInput, mixDown, structureInput } from "../../frontend/lib/engine/features.ts";
import { chordProbabilities, keyFeatures } from "../../frontend/lib/engine/harmony.ts";
import { findGrid } from "../../frontend/lib/engine/metre.ts";
import type { StructureOutput } from "../../frontend/lib/engine/sections.ts";
import { STEMS, type Stem } from "../../frontend/lib/engine/types.ts";
import { loadModel } from "../node/ort.mts";

const [part = 0, parts = 1] = process.argv.slice(2).filter((a) => !a.startsWith("--")).map(Number);
const W = "work/library", stemsDir = path.join(W, "stems"), out = path.join(W, "dna");
fs.mkdirSync(out, { recursive: true });
const compare = process.argv.includes("--clap");
const [structure, chords, clap] = [await loadModel("structure1", "cpu", 3), await loadModel("chords", "cpu", 3), compare ? await loadModel("clap", "cpu", 3) : null];
const most = Number(process.argv.find((a) => a.startsWith("--limit="))?.slice(8) ?? Infinity);
let idle = 0, n = 0;
const started = performance.now();
while (idle < 90 && n < most) {
  const ready = fs.existsSync(stemsDir) ? fs.readdirSync(stemsDir).filter((f) => f.endsWith(".s16") && Number(f.slice(0, 5)) % parts === part) : [];
  for (const f of ready.slice(0, most - n)) {
    const id = f.replace(".s16", ""), b = fs.readFileSync(path.join(stemsDir, f)), pcm = new Int16Array(b.buffer, b.byteOffset, b.length >> 1), len = pcm.length / 4;
    const stems = Object.fromEntries(STEMS.map((s, k) => [s, Float32Array.from(pcm.subarray(k * len, (k + 1) * len), (v) => v / 32767)])) as Record<Stem, Float32Array>;
    const duration = len / 44100, spec = structureInput(stems);
    const o = (await structure.run({ spec: { data: spec.data, dims: [1, 4, spec.frames, 81] } })) as unknown as StructureOutput;
    const grid = findGrid(o.beat, o.downbeat, duration);
    const q = chordInput(mixDown(stems, [...STEMS])), { logits } = await chords.run({ cqt: { data: q.data, dims: [q.windows, 108, 144] } });
    const rms = STEMS.map((s) => Math.round(1e5 * Math.sqrt(stems[s].reduce((a, v) => a + v * v, 0) / len)) / 1e5);
    if (clap) {
      const dna = await fingerprint(stems, clap, 2), all = new Float32Array(4 * 512);
      STEMS.forEach((s, k) => dna[s] && all.set(dna[s], k * 512));
      fs.writeFileSync(path.join(out, `${id}.node.f32`), Buffer.from(all.buffer));
    }
    fs.writeFileSync(path.join(out, `${id}.json`), JSON.stringify({
      bpm: grid.bpm, beat: grid.confidence, steady: grid.steady, rms, key: Array.from(keyFeatures(q.data, chordProbabilities(logits)), (v) => Math.round(v * 1e6) / 1e6),
    }));
    fs.unlinkSync(path.join(stemsDir, f));
    if (++n % 25 === 0) console.log(n, "clips,", ((performance.now() - started) / n / 1000).toFixed(2), "s each");
  }
  if (ready.length) idle = 0;
  else idle++;
  await new Promise((r) => setTimeout(r, 2000));
}
console.log("finished", n);
