/// <reference lib="webworker" />
/** Splits a song on the visitor's device, block by block, and hands the finished layers on to be listened to. */
import * as ort from "onnxruntime-web/webgpu";
import { toPcm } from "../audio/protocol.ts";
import { structureInput } from "../engine/features.ts";
import { makeRelief } from "../engine/relief.ts";
import { separate } from "../engine/separate.ts";
import { STEMS, type Model, type Stem } from "../engine/types.ts";
import { shelf } from "./models.ts";
import type { Device, FromWorker, ToSplitter } from "./protocol.ts";

declare const self: DedicatedWorkerGlobalScope;
const say = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);

ort.env.wasm.wasmPaths = "/ort/";
// half the processor: the song plays meanwhile, and the rest of the computer has to stay usable
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(16, Math.max(1, navigator.hardwareConcurrency >> 1)) : 1;
ort.env.logLevel = "error";

let current = 0;
let stop: AbortController | null = null;
let device: Promise<Device> | null = null;
/** ?gpu=off in the address, to try the path of a device without WebGPU */
const noGpu = self.name === "no-gpu";
const load = shelf(ort, (loaded, total) => say({ type: "download", job: current, from: "split", loaded, total }));

const cpu = (): Device => ({ kind: "cpu", threads: ort.env.wasm.numThreads ?? 1 });
async function pickDevice(): Promise<Device> {
  if (noGpu) return cpu();
  const adapter = await (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string>; info?: { vendor: string; architecture: string } } | null> } }).gpu
    ?.requestAdapter()
    .catch(() => null);
  // Without 16-bit shaders the model would need twice the download and run at half speed; the CPU path is safer there.
  if (adapter?.features.has("shader-f16")) return { kind: "gpu", name: [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(" ") };
  return cpu();
}

async function split({ job, modelBase, left, right }: Extract<ToSplitter, { type: "split" }>) {
  stop?.abort();
  stop = new AbortController();
  const { signal } = stop;
  current = job;
  try {
    device ??= pickDevice();
    let dev = await device;
    say({ type: "device", job, device: dev });
    say({ type: "stage", job, text: "Setting up the splitter for this device" });
    let demucs: Model;
    try {
      demucs = await load(modelBase, "htdemucs_fp16.onnx", dev.kind === "gpu" ? "webgpu" : "wasm");
    } catch (e) {
      if (dev.kind !== "gpu") throw e;
      dev = cpu();
      device = Promise.resolve(dev);
      say({ type: "device", job, device: dev });
      demucs = await load(modelBase, "htdemucs_fp16.onnx", "wasm");
    }
    const n = left.length;
    const mono = Object.fromEntries(STEMS.map((s) => [s, new Float32Array(n)])) as Record<Stem, Float32Array>;
    say({ type: "stage", job, text: "Splitting" });
    let last = performance.now(), avg = 0;
    for await (const b of separate([left, right], demucs, { signal })) {
      if (job !== current) return;
      const now = performance.now();
      // the first window includes compiling the model for this chip, which says nothing about the rest
      if (b.done > 1) avg = avg ? avg * 0.7 + (now - last) * 0.3 : now - last;
      last = now;
      const pcm = {} as Record<Stem, [Int16Array, Int16Array]>;
      const part = {} as Record<Stem, Float32Array>;
      for (const s of STEMS) {
        const [l, r] = b.stems[s];
        const x = mono[s].subarray(b.start, b.start + b.length);
        for (let i = 0; i < b.length; i++) x[i] = (l[i] + r[i]) / 2;
        part[s] = x;
        pcm[s] = [toPcm(l), toPcm(r)];
      }
      const relief = makeRelief(structureInput(part).data);
      say({ type: "block", job, at: b.start, pcm, done: b.done, total: b.total, perWindow: avg }, STEMS.flatMap((s) => [pcm[s][0].buffer, pcm[s][1].buffer]));
      say({ type: "relief", job, relief, upTo: b.start / 44100 });
    }
    if (job === current) say({ type: "layers", job, stems: mono }, STEMS.map((s) => mono[s].buffer));
  } catch (e) {
    if (signal.aborted) return;
    const text = e instanceof Error ? e.message : String(e);
    say({ type: "failed", job, message: /memory|alloc|OOM/i.test(text) ? "This device ran out of memory. Close other tabs or try a shorter song." : text });
  }
}

self.onmessage = (e: MessageEvent<ToSplitter>) => {
  if (e.data.type === "split") void split(e.data);
  else {
    stop?.abort();
    current = 0;
  }
};
