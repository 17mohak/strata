/**
 * Separate songs and cache what the analysis needs, so the analysis itself can be re-run in seconds.
 *   node node/prepare.mts <out dir> [--stems] <wav...>
 * Writes <id>.spec.f16 [4,T,81], <id>.cqt.f16 (mix) and <id>.cqh.f16 (no drums) [W*108,144], <id>.lvl.f16
 */
import fs from "node:fs";
import path from "node:path";
import { chordInput, mixDown, structureInput, toMono } from "../../frontend/lib/engine/features.ts";
import { separate } from "../../frontend/lib/engine/separate.ts";
import { STEMS, type StemAudio } from "../../frontend/lib/engine/types.ts";
import { loadModel } from "./ort.mts";
import { readWav, writeWav } from "./wav.mts";

const args = process.argv.slice(2);
const keepStems = args.includes("--stems");
const [out, ...files] = args.filter((a) => !a.startsWith("--"));
fs.mkdirSync(out, { recursive: true });
const f16 = (a: ArrayLike<number>) => Buffer.from(new (globalThis as any).Float16Array(a).buffer);
const model = await loadModel("htdemucs_fp16", "webgpu");
let audioSec = 0, wallSec = 0, n = 0;
for (const file of files) {
  const id = path.basename(file, ".wav");
  if (fs.existsSync(path.join(out, `${id}.spec.f16`)) && (!keepStems || fs.existsSync(path.join(out, `${id}.vocals.wav`)))) continue;
  const t0 = performance.now();
  try {
    const mix = readWav(file), len = mix[0].length;
    const stems = Object.fromEntries(STEMS.map((s) => [s, [new Float32Array(len), new Float32Array(len)]])) as unknown as StemAudio;
    // 10% overlap is enough for analysis features; the app uses 25% for listening quality
    for await (const b of separate(mix, model, { overlap: 0.1 })) for (const s of STEMS) for (const c of [0, 1]) stems[s][c].set(b.stems[s][c], b.start);
    const m = toMono(stems);
    const spec = structureInput(m);
    fs.writeFileSync(path.join(out, `${id}.cqt.f16`), f16(chordInput(mixDown(m, [...STEMS])).data));
    fs.writeFileSync(path.join(out, `${id}.cqh.f16`), f16(chordInput(mixDown(m, ["bass", "other", "vocals"])).data));
    if (keepStems) for (const s of STEMS) writeWav(path.join(out, `${id}.${s}.wav`), stems[s]);
    fs.writeFileSync(path.join(out, `${id}.json`), JSON.stringify({ duration: len / 44100, frames: spec.frames }));
    fs.writeFileSync(path.join(out, `${id}.spec.f16`), f16(spec.data));
    audioSec += len / 44100;
  } catch (e) {
    console.log(id, "FAILED", (e as Error).message);
  }
  wallSec += (performance.now() - t0) / 1000;
  if (++n % 5 === 0 || n === 1) console.log(`${n} songs, ${(audioSec / wallSec).toFixed(2)}x real time`);
}
console.log("finished", n, `${(audioSec / Math.max(1, wallSec)).toFixed(2)}x real time`);
