/** Load what prepare.mts and activations.mts cached for a song. */
import fs from "node:fs";
import path from "node:path";
import type { StructureOutput } from "../../frontend/lib/engine/sections.ts";

const F16 = (globalThis as any).Float16Array;
export const readF16 = (f: string): Float32Array => {
  const b = fs.readFileSync(f);
  return Float32Array.from(new F16(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)));
};
export const ids = (dir: string, model = "structure8") =>
  fs.readdirSync(dir).filter((f) => f.endsWith(`.${model}.f16`)).map((f) => f.replace(`.${model}.f16`, ""));

export function activations(dir: string, id: string, model = "structure8"): StructureOutput {
  const a = readF16(path.join(dir, `${id}.${model}.f16`)), T = (a.length - 2) / 24;
  return {
    beat: a.subarray(0, T), downbeat: a.subarray(T, 2 * T), section: a.subarray(2 * T, 3 * T),
    pop: a.subarray(3 * T, 13 * T), edm: a.subarray(13 * T, 24 * T), style: a.subarray(24 * T),
  };
}
export const meta = (dir: string, id: string): { duration: number } => JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), "utf8"));
export const spec = (dir: string, id: string) => readF16(path.join(dir, `${id}.spec.f16`));
