/** Fingerprint parity: node tests/dna.mts <mono s16 at 44.1 kHz> writes our mel picture and embedding for tests/dna.py to compare. */
import fs from "node:fs";
import { clapInput, to48k } from "../../frontend/lib/engine/dna.ts";
import { loadModel } from "../node/ort.mts";
const b = fs.readFileSync(process.argv[2]), pcm = new Int16Array(b.buffer, b.byteOffset, b.length >> 1);
const x = Float32Array.from(pcm.subarray(44100 * 20, 44100 * 30), (v) => v / 32767);
let t = performance.now();
const x48 = to48k(x), m = clapInput(x48);
console.log("mel", (performance.now() - t).toFixed(0), "ms");
fs.mkdirSync("work/dna", { recursive: true });
fs.writeFileSync("work/dna/x48.f32", Buffer.from(x48.buffer));
fs.writeFileSync("work/dna/mel.f32", Buffer.from(m.buffer));
for (const name of ["clap", "clap_q8"]) {
  const model = await loadModel(name, "cpu", 4);
  await model.run({ input_features: { data: m, dims: [1, 1, 1001, 64] } });
  t = performance.now();
  const o = await model.run({ input_features: { data: m, dims: [1, 1, 1001, 64] } });
  console.log(name, Object.keys(o), (performance.now() - t).toFixed(0), "ms");
  fs.writeFileSync(`work/dna/${name}.f32`, Buffer.from(o.audio_embeds.slice().buffer));
}
