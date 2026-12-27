/** 192 key features per clip from the full mix: node node/keyfeatures.mts <mono dir> <out.json>. Resumable. */
import fs from "node:fs";
import path from "node:path";
import { chordInput } from "../../frontend/lib/engine/features.ts";
import { chordProbabilities, keyFeatures } from "../../frontend/lib/engine/harmony.ts";
import { loadModel } from "./ort.mts";

const [dir, out] = process.argv.slice(2);
const done: Record<string, number[]> = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : {};
const model = await loadModel("chords", "cpu", 2);
let n = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".s16"))) {
  const id = f.replace(".s16", "");
  if (done[id]) continue;
  const b = fs.readFileSync(path.join(dir, f)), pcm = new Int16Array(b.buffer, b.byteOffset, b.length >> 1);
  const q = chordInput(Float32Array.from(pcm, (v) => v / 32767));
  const { logits } = await model.run({ cqt: { data: q.data, dims: [q.windows, 108, 144] } });
  done[id] = Array.from(keyFeatures(q.data, chordProbabilities(logits)), (v) => Math.round(v * 1e6) / 1e6);
  if (++n % 25 === 0) fs.writeFileSync(out, JSON.stringify(done));
}
fs.writeFileSync(out, JSON.stringify(done));
console.log(n, "new,", Object.keys(done).length, "in all");
