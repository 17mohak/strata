/** Fingerprint a demo so its matches appear at once: node node/dna.mts <stems dir> <id> <out dir> */
import fs from "node:fs";
import path from "node:path";
import { DNA_SIZE, fingerprint } from "../../frontend/lib/engine/dna.ts";
import { STEMS, type Stem } from "../../frontend/lib/engine/types.ts";
import { loadModel } from "./ort.mts";

const [src, id, out] = process.argv.slice(2);
const stems = Object.fromEntries(STEMS.map((s) => {
  const b = fs.readFileSync(path.join(src, `${id}.${s}.s16`)), pcm = new Int16Array(b.buffer, b.byteOffset, b.length >> 1);
  return [s, Float32Array.from({ length: pcm.length / 2 }, (_, i) => (pcm[2 * i] + pcm[2 * i + 1]) / 65534)];
})) as Record<Stem, Float32Array>;
const d = await fingerprint(stems, await loadModel("clap_q8", "cpu", 3)), raw = new Float32Array(4 * DNA_SIZE);
STEMS.forEach((s, k) => d[s] && raw.set(d[s], k * DNA_SIZE));
fs.writeFileSync(path.join(out, "dna.bin"), Buffer.from(raw.buffer));
console.log(id, "layers heard:", STEMS.filter((s) => d[s]).join(", "));
