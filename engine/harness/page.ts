/** Runs the shipping engine in a real browser over a list of songs and posts the features back. */
import * as ort from "onnxruntime-web/webgpu";
import { chordInput, mixDown, structureInput, toMono } from "../../frontend/lib/engine/features.ts";
import { separate } from "../../frontend/lib/engine/separate.ts";
import { STEMS, type Model, type StemAudio, type Stereo } from "../../frontend/lib/engine/types.ts";

ort.env.wasm.wasmPaths = "/ort/";
ort.env.logLevel = "error";

async function model(name: string, ep: string): Promise<Model> {
  const s = await ort.InferenceSession.create(`/models/${name}.onnx`, { executionProviders: [ep] });
  return {
    async run(inputs) {
      const feeds = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, new ort.Tensor("float32", v.data, v.dims)]));
      const out = await s.run(feeds);
      return Object.fromEntries(Object.entries(out).map(([k, t]) => [k, t.data as Float32Array]));
    },
  };
}

const post = (name: string, a: ArrayLike<number>) => fetch(`/put/${name}`, { method: "POST", body: new (window as any).Float16Array(a) });
let demucs: Model;

(window as any).adapter = async () => {
  const i = (await (navigator as any).gpu.requestAdapter()).info;
  return `${i.vendor} ${i.architecture}`;
};
(window as any).song = async (url: string, id: string, keepStems: boolean) => {
  demucs ??= await model("htdemucs_fp16", "webgpu");
  const ctx = new OfflineAudioContext(2, 1, 44100);
  const buf = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
  const mix: Stereo = [buf.getChannelData(0), buf.getChannelData(buf.numberOfChannels > 1 ? 1 : 0)];
  const n = mix[0].length, t0 = performance.now();
  const stems = Object.fromEntries(STEMS.map((s) => [s, [new Float32Array(n), new Float32Array(n)]])) as unknown as StemAudio;
  for await (const b of separate(mix, demucs, { overlap: 0.1 })) for (const s of STEMS) for (const c of [0, 1]) stems[s][c].set(b.stems[s][c], b.start);
  const split = performance.now() - t0;
  const m = toMono(stems);
  await post(`${id}.cqt.f16`, chordInput(mixDown(m, [...STEMS])).data);
  await post(`${id}.cqh.f16`, chordInput(mixDown(m, ["bass", "other", "vocals"])).data);
  if (keepStems)
    for (const s of STEMS) {
      const pcm = new Int16Array(2 * n);
      for (let i = 0; i < n; i++) for (const c of [0, 1]) pcm[2 * i + c] = Math.max(-32768, Math.min(32767, Math.round(stems[s][c][i] * 32767)));
      await fetch(`/put/${id}.${s}.s16`, { method: "POST", body: pcm });
    }
  const spec = structureInput(m);
  await fetch(`/put/${id}.json`, { method: "POST", body: JSON.stringify({ duration: n / 44100, frames: spec.frames }) });
  await post(`${id}.spec.f16`, spec.data);
  return { sec: n / 44100, split: split / 1000, total: (performance.now() - t0) / 1000 };
};
(window as any).ready = true;
