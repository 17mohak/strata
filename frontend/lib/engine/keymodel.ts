import type { KeyModel } from "./harmony.ts";

/** Placeholder until engine/train/key.py writes the trained weights: classic Krumhansl profiles, no chord term. */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const centred = (p: number[]) => {
  const m = p.reduce((a, b) => a + b, 0) / 12, s = Math.sqrt(p.reduce((a, b) => a + (b - m) ** 2, 0));
  return p.map((v) => (10 * (v - m)) / s);
};
const pad = (p: number[]) => [...centred(p), ...Array(180).fill(0)];
export const KEY_MODEL: KeyModel = { major: pad(MAJOR), minor: pad(MINOR), bias: [0, 0] };
