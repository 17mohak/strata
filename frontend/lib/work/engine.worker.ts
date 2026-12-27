/// <reference lib="webworker" />
/** The heavy half of Strata: splits a song and analyses it, entirely on the visitor's device. */
import * as ort from "onnxruntime-web/webgpu";
import { toPcm } from "../audio/protocol.ts";
import { analyse } from "../engine/analyse.ts";
import { DNA_SIZE, fingerprint } from "../engine/dna.ts";
import { structureInput } from "../engine/features.ts";
import { makeRelief } from "../engine/relief.ts";
import { separate } from "../engine/separate.ts";
import { STEMS, type Model, type Stem } from "../engine/types.ts";
import type { Device, FromWorker, ToWorker } from "./protocol.ts";

declare const self: DedicatedWorkerGlobalScope;
const say = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);

ort.env.wasm.wasmPaths = "/ort/";
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(16, Math.max(1, navigator.hardwareConcurrency - 1)) : 1;
ort.env.logLevel = "error";

const CACHE = "strata-models-1";

/** Download once, then serve from the browser's cache storage. */
async function fetchModel(url: string, onBytes: (loaded: number, total: number) => void): Promise<Uint8Array> {
  const cache = await caches.open(CACHE).catch(() => null);
  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`Could not download a model (${r.status}).`);
  const total = Number(r.headers.get("content-length")) || 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  for (const reader = r.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    onBytes((loaded += value.length), total);
  }
  const blob = new Blob(parts);
  await cache?.put(url, new Response(blob)).catch(() => {}); // a full disk only costs the next visit a download
  return new Uint8Array(await blob.arrayBuffer());
}

function wrap(session: ort.InferenceSession): Model {
  return {
    async run(inputs) {
      const feeds = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, new ort.Tensor("float32", v.data, v.dims)]));
      const out = await session.run(feeds);
      return Object.fromEntries(Object.entries(out).map(([k, t]) => [k, t.data as Float32Array]));
    },
  };
}

async function pickDevice(): Promise<Device> {
  if (noGpu) return { kind: "cpu", threads: ort.env.wasm.numThreads ?? 1 };
  const adapter = await (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string>; info?: { vendor: string; architecture: string } } | null> } }).gpu
    ?.requestAdapter()
    .catch(() => null);
  // Without 16-bit shaders the model would need twice the download and run at half speed; the CPU path is safer there.
  if (adapter?.features.has("shader-f16")) return { kind: "gpu", name: [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(" ") };
  return { kind: "cpu", threads: ort.env.wasm.numThreads ?? 1 };
}

let current = 0;
/** ?gpu=off in the address, to try the path of a device without WebGPU */
const noGpu = self.name === "no-gpu";
let stop: AbortController | null = null;
const sessions = new Map<string, Promise<Model>>();
/** bytes on their way, all models together, so one honest total is shown */
const incoming = new Map<string, [number, number]>();
let device: Promise<Device> | null = null;

function load(base: string, name: string, ep: "webgpu" | "wasm", job: number): Promise<Model> {
  const key = `${name}:${ep}`;
  if (!sessions.has(key)) {
    const p = fetchModel(`${base}/${name}.onnx`, (loaded, total) => {
      incoming.set(name, [loaded, total]);
      const all = [...incoming.values()], sum = (i: 0 | 1) => all.reduce((n, x) => n + x[i], 0);
      say({ type: "download", job, loaded: sum(0), total: all.every((x) => x[1]) ? sum(1) : 0 });
    })
      .then((bytes) => ort.InferenceSession.create(bytes, { executionProviders: [ep], graphOptimizationLevel: "all" }))
      .then(wrap);
    p.catch(() => sessions.delete(key));
    sessions.set(key, p);
  }
  return sessions.get(key)!;
}

async function split(m: Extract<ToWorker, { type: "split" }>) {
  const { job, modelBase } = m;
  const started = performance.now();
  stop?.abort();
  stop = new AbortController();
  const { signal } = stop;
  current = job;
  try {
    device ??= pickDevice();
    let dev = await device;
    say({ type: "device", job, device: dev });
    say({ type: "stage", job, text: "Loading the splitter" });
    const structure = load(modelBase, "structure1", "wasm", job), chords = load(modelBase, "chords", "wasm", job);
    for (const p of [structure, chords]) p.catch(() => {}); // awaited below; a failure is reported there
    let demucs: Model;
    try {
      demucs = await load(modelBase, "htdemucs_fp16", dev.kind === "gpu" ? "webgpu" : "wasm", job);
    } catch (e) {
      if (dev.kind !== "gpu") throw e;
      dev = { kind: "cpu", threads: ort.env.wasm.numThreads ?? 1 };
      device = Promise.resolve(dev);
      say({ type: "device", job, device: dev });
      demucs = await load(modelBase, "htdemucs_fp16", "wasm", job);
    }
    await Promise.all([structure, chords]);
    incoming.clear();
    const n = m.left.length;
    const mono = Object.fromEntries(STEMS.map((s) => [s, new Float32Array(n)])) as Record<Stem, Float32Array>;
    say({ type: "stage", job, text: "Splitting" });
    let last = performance.now(), avg = 0;
    for await (const b of separate([m.left, m.right], demucs, { signal })) {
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
    const result = await analyse(mono, { structure: await structure, chords: await chords }, (text) => say({ type: "stage", job, text }));
    if (job === current) say({ type: "result", job, ...result, seconds: (performance.now() - started) / 1000 });
  } catch (e) {
    if (signal.aborted) return;
    const text = e instanceof Error ? e.message : String(e);
    say({ type: "failed", job, message: /memory|alloc|OOM/i.test(text) ? "This device ran out of memory. Close other tabs or try a shorter song." : text });
  }
}

/** Everything after the split, for layers that came back from the cloud. */
async function listen({ job, stems, modelBase }: Extract<ToWorker, { type: "analyse" }>) {
  const started = performance.now();
  current = job;
  try {
    const [structure, chords] = await Promise.all([load(modelBase, "structure1", "wasm", job), load(modelBase, "chords", "wasm", job)]);
    incoming.clear();
    say({ type: "relief", job, relief: makeRelief(structureInput(stems).data), upTo: 0 });
    const result = await analyse(stems, { structure, chords }, (text) => say({ type: "stage", job, text }));
    if (job === current) say({ type: "result", job, ...result, seconds: (performance.now() - started) / 1000 });
  } catch (e) {
    say({ type: "failed", job, message: (e as Error).message });
  }
}

async function dna({ job, stems, modelBase }: Extract<ToWorker, { type: "dna" }>) {
  try {
    const clap = await load(modelBase, "clap_q8", "wasm", job);
    incoming.clear();
    const d = await fingerprint(stems, clap, 3, (done, of) => say({ type: "dna", job, raw: null, done, of })), raw = new Float32Array(4 * DNA_SIZE);
    STEMS.forEach((s, k) => d[s] && raw.set(d[s], k * DNA_SIZE));
    say({ type: "dna", job, raw, done: 1, of: 1 }, [raw.buffer]);
  } catch (e) {
    say({ type: "dna", job, raw: null, done: 0, of: 0, message: (e as Error).message });
  }
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  if (e.data.type === "split") void split(e.data);
  else if (e.data.type === "dna") void dna(e.data);
  else if (e.data.type === "analyse") void listen(e.data);
  else {
    stop?.abort();
    current = 0;
  }
};
