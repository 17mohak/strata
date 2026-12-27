/** Model files: downloaded once, kept in the browser, and opened by whichever build of the runtime a worker uses. */
import type { InferenceSession, Tensor } from "onnxruntime-web";
import type { Model } from "../engine/types.ts";

/** Goes up when a model file changes, so nobody keeps an old one. */
const CACHE = "strata-models-2";
void self.caches?.keys().then((all) => all.filter((k) => k.startsWith("strata-models-") && k !== CACHE).forEach((k) => void caches.delete(k))).catch(() => {});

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

/**
 * Can this worker start helper threads? Where a browser or a policy blocks them, the runtime waits for them for ever, so ask
 * once with a file that only says hello.
 */
const helpers = (): Promise<boolean> =>
  new Promise((ok) => {
    try {
      const w = new Worker("/ort/hello.mjs", { type: "module" });
      const done = (yes: boolean) => {
        w.terminate();
        ok(yes);
      };
      w.onmessage = () => done(true);
      w.onerror = () => done(false);
      setTimeout(() => done(false), 4000);
    } catch {
      ok(false);
    }
  });

interface Runtime {
  env: { wasm: { numThreads?: number } };
  InferenceSession: { create(bytes: Uint8Array, options: InferenceSession.SessionOptions): Promise<InferenceSession> };
  Tensor: new (type: "float32", data: Float32Array, dims: readonly number[]) => Tensor;
}

export function shelf(ort: Runtime, onDownload: (loaded: number, total: number) => void) {
  // One thing at a time. The WebGPU build can be suspended in one call only: a second call that arrives meanwhile, even for
  // another model, hangs both for good.
  let line: Promise<unknown> = Promise.resolve();
  const inLine = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = line.then(work, work);
    line = mine.catch(() => {});
    return mine;
  };
  let checked: Promise<void> | null = null;
  const check = () => (checked ??= (ort.env.wasm.numThreads ?? 1) > 1 ? helpers().then((yes) => void (yes || (ort.env.wasm.numThreads = 1))) : Promise.resolve());
  const wrap = (session: InferenceSession): Model => ({
    async run(inputs) {
      const feeds = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, new ort.Tensor("float32", v.data, v.dims)]));
      const out = await inLine(() => session.run(feeds));
      return Object.fromEntries(Object.entries(out).map(([k, t]) => [k, t.data as Float32Array]));
    },
  });
  const open = new Map<string, Promise<Model>>(), incoming = new Map<string, [number, number]>();
  return function load(base: string, file: string, ep: "webgpu" | "wasm"): Promise<Model> {
    const key = `${file}:${ep}`;
    if (!open.has(key)) {
      const p = fetchModel(`${base}/${file}`, (loaded, total) => {
        incoming.set(file, [loaded, total]);
        const all = [...incoming.values()], sum = (i: 0 | 1) => all.reduce((n, x) => n + x[i], 0);
        onDownload(sum(0), all.every((x) => x[1]) ? sum(1) : 0);
      })
        // memory patterns only help when every input has the same length; here they cost up to ten seconds of preparation
        .then((bytes) => inLine(async () => (await check(), ort.InferenceSession.create(bytes, { executionProviders: [ep], graphOptimizationLevel: "all", enableMemPattern: false }))))
        .then(wrap);
      p.catch(() => open.delete(key));
      open.set(key, p);
    }
    return open.get(key)!;
  };
}
