/** Run the structure and chord models over prepared features: node node/activations.mts <features dir> [structure model] */
import fs from "node:fs";
import path from "node:path";
import { loadModel } from "./ort.mts";

const [dir, name = "structure8"] = process.argv.slice(2);
const F16 = (globalThis as any).Float16Array;
export const readF16 = (f: string): Float32Array => {
  const b = fs.readFileSync(f);
  return Float32Array.from(new F16(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)));
};
const structure = await loadModel(name, "cpu", 8), chords = await loadModel("chords", "cpu", 8);
const ids = fs.readdirSync(dir).filter((f) => f.endsWith(".spec.f16")).map((f) => f.replace(".spec.f16", ""));
const f16 = (a: ArrayLike<number>) => Buffer.from(new F16(a).buffer);
let n = 0, ms = 0, audio = 0;
for (const id of ids) {
  const p = (e: string) => path.join(dir, `${id}.${e}`);
  if (!fs.existsSync(p(`${name}.f16`))) {
    const spec = readF16(p("spec.f16")), T = spec.length / (4 * 81);
    const t = performance.now();
    const o = await structure.run({ spec: { data: spec, dims: [1, 4, T, 81] } });
    ms += performance.now() - t;
    audio += T / 100;
    // beat, downbeat, section [T], pop [10,T], edm [11,T], style [2]
    const all = new Float32Array(T * 24 + 2);
    let at = 0;
    for (const k of ["beat", "downbeat", "section", "pop", "edm", "style"]) {
      all.set(o[k], at);
      at += o[k].length;
    }
    fs.writeFileSync(p(`${name}.f16`), f16(all));
    n++;
  }
  for (const v of ["cqt", "cqh"]) {
    if (fs.existsSync(p(`${v}.chords.f16`)) || !fs.existsSync(p(`${v}.f16`))) continue;
    const x = readF16(p(`${v}.f16`));
    const o = await chords.run({ cqt: { data: x, dims: [x.length / (108 * 144), 108, 144] } });
    fs.writeFileSync(p(`${v}.chords.f16`), f16(o.logits));
  }
}
console.log(`${name}: ${n} songs, ${(ms / Math.max(1, audio) * 240 / 1000).toFixed(1)} s per 4-minute song`);
