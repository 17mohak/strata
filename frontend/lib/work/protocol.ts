import type { Analysis, Relief, Stem } from "../engine/types.ts";
import type { BarLevels } from "../engine/events.ts";

export type ToWorker =
  | { type: "split"; job: number; left: Float32Array; right: Float32Array; modelBase: string }
  /** mono layers, for the fingerprint that finds matches */
  | { type: "dna"; job: number; stems: Record<Stem, Float32Array>; modelBase: string }
  /** layers split elsewhere, still to be listened to */
  | { type: "analyse"; job: number; stems: Record<Stem, Float32Array>; modelBase: string }
  | { type: "cancel" };

export type Device = { kind: "gpu"; name: string } | { kind: "cpu"; threads: number };

export type FromWorker =
  | { type: "device"; job: number; device: Device }
  | { type: "download"; job: number; loaded: number; total: number }
  | { type: "stage"; job: number; text: string }
  | { type: "block"; job: number; at: number; pcm: Record<Stem, [Int16Array, Int16Array]>; done: number; total: number; perWindow: number }
  | { type: "relief"; job: number; relief: Relief; upTo: number }
  | { type: "result"; job: number; analysis: Analysis; levels: BarLevels; seconds: number }
  /** four 512-number embeddings, zeros where a layer is missing */
  | { type: "dna"; job: number; raw: Float32Array | null; done: number; of: number; message?: string }
  | { type: "failed"; job: number; message: string };
