/// <reference lib="webworker" />
/** Listens to finished layers: beats, sections, chords, key, and the fingerprint for matches. Opens its models while the split still runs. */
import * as ort from "onnxruntime-web/wasm";
import { analyse } from "../engine/analyse.ts";
import { DNA_SIZE, fingerprint } from "../engine/dna.ts";
import { structureInput } from "../engine/features.ts";
import { makeRelief } from "../engine/relief.ts";
import { STEMS } from "../engine/types.ts";
import { shelf } from "./models.ts";
import type { FromWorker, ToListener } from "./protocol.ts";

declare const self: DedicatedWorkerGlobalScope;
const say = (m: FromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);

ort.env.wasm.wasmPaths = "/ort/";
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, Math.max(1, navigator.hardwareConcurrency >> 1)) : 1;
ort.env.logLevel = "error";

let current = 0;
const load = shelf(ort, (loaded, total) => say({ type: "download", job: current, from: "listen", loaded, total }));
const pair = (base: string) => Promise.all([load(base, "structure1.ort", "wasm"), load(base, "chords.ort", "wasm")]);

async function listen({ job, stems, modelBase, relief }: Extract<ToListener, { type: "analyse" }>) {
  current = job;
  try {
    if (relief) say({ type: "relief", job, relief: makeRelief(structureInput(stems).data), upTo: 0 });
    const [structure, chords] = await pair(modelBase);
    const result = await analyse(stems, { structure, chords }, (text) => job === current && say({ type: "stage", job, text }));
    if (job === current) say({ type: "result", job, ...result });
  } catch (e) {
    if (job === current) say({ type: "failed", job, message: (e as Error).message });
  }
}

async function dna({ job, stems, modelBase }: Extract<ToListener, { type: "dna" }>) {
  current = job;
  try {
    const clap = await load(modelBase, "clap_q8.ort", "wasm");
    const d = await fingerprint(stems, clap, 3, (done, of) => say({ type: "dna", job, raw: null, done, of })), raw = new Float32Array(4 * DNA_SIZE);
    STEMS.forEach((s, k) => d[s] && raw.set(d[s], k * DNA_SIZE));
    say({ type: "dna", job, raw, done: 1, of: 1 }, [raw.buffer]);
  } catch (e) {
    say({ type: "dna", job, raw: null, done: 0, of: 0, message: (e as Error).message });
  }
}

self.onmessage = (e: MessageEvent<ToListener>) => {
  const m = e.data;
  if (m.type === "ready") {
    current = m.job;
    void pair(m.modelBase).catch(() => {}); // a failure is reported when the models are needed
  } else if (m.type === "analyse") void listen(m);
  else if (m.type === "dna") void dna(m);
  else current = 0;
};
