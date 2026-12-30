/**
 * Runs before `dev` and `build`:
 *  - bundles the audio worklet (worklets load by URL, outside the app bundle)
 *  - copies the onnxruntime WASM next to it, so nothing is fetched from a CDN
 *  - copies model files from the engine's work folder if they are there
 *  - puts the demo songs' analyses without their pictures into one small file, for choosing a pair to mash
 */
import { build, context } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (...p) => path.join(root, ...p);

const worklet = {
  entryPoints: [at("lib/audio/deck.worklet.ts")],
  outfile: at("public/worklets/deck.js"),
  bundle: true, format: "esm", target: "es2022", minify: true, logLevel: "warning",
};
// `--watch` keeps it fresh next to `next dev`: Next does not know this file, and an old deck fails silently
if (process.argv.includes("--watch")) await (await context(worklet)).watch();
else await build(worklet);

fs.mkdirSync(at("public/ort"), { recursive: true });
const dist = at("node_modules/onnxruntime-web/dist");
for (const f of fs.readdirSync(dist).filter((f) => /^ort-wasm-simd-threaded\.(asyncify|jsep)?\.?(mjs|wasm)$/.test(f))) {
  const to = at("public/ort", f);
  if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(path.join(dist, f)).size) fs.copyFileSync(path.join(dist, f), to);
}

fs.writeFileSync(at("public/ort/hello.mjs"), "postMessage(1);\n"); // see helpers() in lib/work/models.ts

const demos = JSON.parse(fs.readFileSync(at("public/demos/demos.json"), "utf8")), none = { drums: "", bass: "", other: "", vocals: "" };
fs.writeFileSync(at("public/demos/light.json"), JSON.stringify(Object.fromEntries(demos.map(({ id }) => {
  const { analysis, levels } = JSON.parse(fs.readFileSync(at("public/demos", id, "analysis.json"), "utf8"));
  return [id, { analysis: { ...analysis, relief: { rate: 1, columns: 0, bands: 1, level: none, bandLevel: none } }, levels }];
}))));

const models = path.join(root, "../engine/work/models");
fs.mkdirSync(at("public/models"), { recursive: true });
for (const f of ["htdemucs_fp16.onnx", "structure1.ort", "chords.ort", "clap_q8.ort"]) {
  const from = path.join(models, f), to = at("public/models", f);
  if (fs.existsSync(from) && (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size)) fs.copyFileSync(from, to);
  if (!fs.existsSync(to)) console.warn(`missing model ${f}: run engine/export, or set NEXT_PUBLIC_MODEL_BASE to where the models are hosted`);
}
