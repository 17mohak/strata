/**
 * Turn separated stems (<id>.<stem>.s16) into cached analysis features, using the shipping engine code.
 *   node node/features.mts <stems dir> <features dir> [--watch] [--delete]
 * --watch keeps going while another process is still writing stems; --delete frees the disk as it goes.
 */
import fs from "node:fs";
import path from "node:path";
import { chordInput, mixDown, structureInput } from "../../frontend/lib/engine/features.ts";
import { STEMS, type Stem } from "../../frontend/lib/engine/types.ts";

const args = process.argv.slice(2), [src, out] = args.filter((a) => !a.startsWith("--"));
fs.mkdirSync(out, { recursive: true });
const f16 = (a: ArrayLike<number>) => Buffer.from(new (globalThis as any).Float16Array(a).buffer);
let idle = 0, n = 0;
while (true) {
  // vocals are written last, and a file still being written is younger than two seconds
  const ready = fs.readdirSync(src).filter((f) => f.endsWith(".vocals.s16") && Date.now() - fs.statSync(path.join(src, f)).mtimeMs > 2000)
    .map((f) => f.replace(".vocals.s16", "")).filter((id) => !fs.existsSync(path.join(out, `${id}.spec.f16`)));
  for (const id of ready) {
    const m = Object.fromEntries(STEMS.map((s) => {
      const b = fs.readFileSync(path.join(src, `${id}.${s}.s16`)), pcm = new Int16Array(b.buffer, b.byteOffset, b.length / 2);
      const x = new Float32Array(pcm.length / 2);
      for (let i = 0; i < x.length; i++) x[i] = (pcm[2 * i] + pcm[2 * i + 1]) / 65534;
      return [s, x];
    })) as Record<Stem, Float32Array>;
    const spec = structureInput(m), at = (e: string) => path.join(out, `${id}.${e}`);
    fs.writeFileSync(at("cqt.f16"), f16(chordInput(mixDown(m, [...STEMS])).data));
    fs.writeFileSync(at("cqh.f16"), f16(chordInput(mixDown(m, ["bass", "other", "vocals"])).data));
    fs.writeFileSync(at("json"), JSON.stringify({ duration: m.drums.length / 44100, frames: spec.frames }));
    fs.writeFileSync(at("spec.f16"), f16(spec.data));
    if (args.includes("--delete")) for (const s of STEMS) fs.truncateSync(path.join(src, `${id}.${s}.s16`));
    n++;
  }
  if (ready.length) idle = 0;
  else if (!args.includes("--watch") || ++idle > 60) break;
  await new Promise((r) => setTimeout(r, 5000));
}
console.log("features for", n, "songs");
