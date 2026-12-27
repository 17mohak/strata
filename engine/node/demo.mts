/**
 * Prepare a demo folder from separated stems, with the same analysis code visitors run.
 *   node node/demo.mts <stems dir> <id> <out dir>          expects <id>.<stem>.s16
 * Then: .venv/Scripts/python.exe datasets/pack_demo.py <stems dir> <id> <out dir>   (writes the .ogg stems)
 */
import fs from "node:fs";
import path from "node:path";
import { analyse } from "../../frontend/lib/engine/analyse.ts";
import { STEMS, type Stem } from "../../frontend/lib/engine/types.ts";
import { loadModel } from "./ort.mts";

const [src, id, out] = process.argv.slice(2);
const stems = Object.fromEntries(STEMS.map((s) => {
  const b = fs.readFileSync(path.join(src, `${id}.${s}.s16`)), pcm = new Int16Array(b.buffer, b.byteOffset, b.length / 2);
  const x = new Float32Array(pcm.length / 2);
  for (let i = 0; i < x.length; i++) x[i] = (pcm[2 * i] + pcm[2 * i + 1]) / 65534;
  return [s, x];
})) as Record<Stem, Float32Array>;
const { analysis: a, levels: l } = await analyse(stems, { structure: await loadModel("structure1"), chords: await loadModel("chords") });

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const each = <T,>(o: Record<string, T>, f: (v: T) => string) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
const unit = (x: Float32Array) => b64(Uint8Array.from(x, (v) => Math.round(Math.min(1, v) * 255)));
// spectral units, not full scale: a loud bar is about +50
const db = (x: Float32Array) => b64(Uint8Array.from(x, (v) => Math.max(0, Math.min(255, Math.round((v + 60) * 2)))));
const ms = (v: number) => Math.round(v * 1e4) / 1e4;
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "analysis.json"), JSON.stringify({
  analysis: { ...a, grid: { ...a.grid, beats: a.grid.beats.map(ms) }, relief: { ...a.relief, level: each(a.relief.level, unit), bandLevel: each(a.relief.bandLevel, b64) } },
  levels: { bars: l.bars, db: each(l.db, db), mix: db(l.mix), on: each(l.on, b64) },
}));
console.log(id, `${a.duration.toFixed(0)} s, ${a.grid.bpm} BPM, ${a.key.name} ${a.key.camelot} (${a.key.confidence.toFixed(2)}), ${a.sections.length} sections, drops at bars`, a.events.filter((e) => e.kind === "drop").map((e) => e.bar + 1).join(" "),
  "| vocals at", a.events.filter((e) => e.kind === "vocal-in").map((e) => e.bar + 1).join(" "));
