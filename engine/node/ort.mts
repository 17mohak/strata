/** onnxruntime-node behind the engine's Model interface. DirectML runs on the owner's Radeon. */
import * as ort from "onnxruntime-node";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Model } from "../../frontend/lib/engine/types.ts";

const MODELS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "work", "models");

export async function loadModel(name: string, provider: "dml" | "cpu" | "webgpu" = "cpu", threads = 6): Promise<Model & { release(): Promise<void> }> {
  const session = await ort.InferenceSession.create(path.join(MODELS, `${name}.onnx`), {
    // STRATA_GPU=low-power picks the integrated GPU when a discrete one is throttled
    executionProviders: [provider === "webgpu" ? ({ name: "webgpu", powerPreference: process.env.STRATA_GPU ?? "high-performance" } as never) : provider],
    graphOptimizationLevel: "all",
    intraOpNumThreads: threads,
    logSeverityLevel: 3,
  });
  return {
    async run(inputs) {
      const feeds: Record<string, ort.Tensor> = {};
      for (const [k, v] of Object.entries(inputs)) feeds[k] = new ort.Tensor("float32", v.data, v.dims);
      const out = await session.run(feeds);
      return Object.fromEntries(Object.entries(out).map(([k, t]) => [k, t.data as Float32Array]));
    },
    release: () => session.release(),
  };
}
