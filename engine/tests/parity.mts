/** The TypeScript engine against the original Python implementations. Run tests/reference.py first. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { separateWindow, packedSpectrogram, SEGMENT } from "../../frontend/lib/engine/separate.ts";
import { BANDS, frameCount, logFilterbank } from "../../frontend/lib/engine/spectrogram.ts";
import { STEMS } from "../../frontend/lib/engine/types.ts";
import { CQT_BINS, CQT_HOP, constantQ, decimate } from "../../frontend/lib/engine/cqt.ts";
import { loadModel } from "../node/ort.mts";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "work", "parity");
const read = (n: string) => {
  const b = fs.readFileSync(path.join(DIR, `${n}.f32`));
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
let failed = 0;
function check(name: string, want: Float32Array, got: Float32Array, minDb: number) {
  let s = 0, e = 0;
  for (let i = 0; i < want.length; i++) {
    s += want[i] ** 2;
    e += (want[i] - got[i]) ** 2;
  }
  const db = 10 * Math.log10(s / (e + 1e-30));
  const ok = want.length === got.length && db >= minDb;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(34)} ${db.toFixed(1)} dB (needs ${minDb})`);
}

const clip = read("clip");
check("STFT vs demucs", read("packed"), packedSpectrogram(clip), 90);

const mono = new Float32Array(SEGMENT);
for (let i = 0; i < SEGMENT; i++) mono[i] = (clip[i] + clip[SEGMENT + i]) / 2;
const fb = new Float32Array(frameCount(SEGMENT) * BANDS);
logFilterbank(mono, fb);
check("log filterbank vs madmom", read("filterbank"), fb, 80);

{
  const half = decimate(mono);
  const want = read("cqt"), frames = want.length / CQT_BINS;
  const t = performance.now();
  const got = constantQ(half, Array.from({ length: frames }, (_, i) => i * CQT_HOP));
  console.log(`     CQT of 7.8 s in ${(performance.now() - t).toFixed(0)} ms`);
  // compare what the model sees: log magnitudes, away from the clip's edges
  const edge = 12 * CQT_BINS, lg = (a: Float32Array) => a.slice(edge, -edge).map((v) => Math.log(v + 1e-3));
  check("log CQT vs librosa", lg(want), lg(got), 25);
}

// DirectML is left out on purpose: on the Radeon 780M it returns garbage for this graph (-80 dB or NaN).
const runs = (process.argv[2] ?? "htdemucs_fp16:webgpu").split(",").map((r) => r.split(":") as [string, "webgpu" | "cpu" | "dml"]);
for (const [name, ep] of runs) {
  const model = await loadModel(name, ep);
  await separateWindow(clip, model);
  const t = performance.now();
  const got = await separateWindow(clip, model);
  const ms = performance.now() - t;
  const want = read("stems");
  STEMS.forEach((s, k) => {
    const g = new Float32Array(2 * SEGMENT);
    g.set(got[k][0]);
    g.set(got[k][1], SEGMENT);
    check(`${name} ${ep} ${s} (${ms.toFixed(0)} ms)`, want.subarray(2 * k * SEGMENT, 2 * (k + 1) * SEGMENT), g, 30);
  });
  await model.release();
}
process.exit(failed ? 1 : 0);
