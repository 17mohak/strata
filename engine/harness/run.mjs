/**
 * node harness/run.mjs <audio dir> <features dir> [--stems] [--gpu=low|high] [--limit=n]
 * Serves the engine to headless Chrome, feeds it songs, stores the features. Resumable.
 */
import { build } from "esbuild";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import puppeteer from "puppeteer-core";

const args = process.argv.slice(2), opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const [audio, out] = args.filter((a) => !a.startsWith("--"));
const stems = args.includes("--stems");
fs.mkdirSync(out, { recursive: true });
const js = (await build({ entryPoints: ["harness/page.ts"], bundle: true, format: "esm", write: false, target: "es2022" })).outputFiles[0].contents;
const roots = { "/ort/": "node_modules/onnxruntime-web/dist/", "/models/": "work/models/", "/audio/": audio + "/" };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url);
  const h = { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" };
  if (u.startsWith("/put/")) {
    const f = path.join(out, path.basename(u)), w = fs.createWriteStream(f + ".part");
    q.pipe(w).on("finish", () => (fs.renameSync(f + ".part", f), r.end("ok")));
    return;
  }
  if (u === "/") return r.writeHead(200, { ...h, "content-type": "text/html" }).end("<script type=module src=/page.js></script>");
  if (u === "/page.js") return r.writeHead(200, { ...h, "content-type": "text/javascript" }).end(js);
  const k = Object.keys(roots).find((k) => u.startsWith(k)), f = k && path.join(roots[k], u.slice(k.length));
  if (!f || !fs.existsSync(f)) return r.writeHead(404, h).end();
  const type = { ".mjs": "text/javascript", ".wasm": "application/wasm" }[path.extname(f)] ?? "application/octet-stream";
  r.writeHead(200, { ...h, "content-type": type, "content-length": fs.statSync(f).size });
  fs.createReadStream(f).pipe(r);
}).listen(0);
const port = server.address().port;
const pref = opt("gpu", "low") === "low" ? "force-low-power" : "force-high-performance";
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 900000,
  args: ["--enable-unsafe-webgpu", `--use-webgpu-power-preference=${pref}`],
});
let page, used = 0;
async function fresh() {
  await page?.close();
  page = await browser.newPage();
  page.on("pageerror", (e) => console.log("page error", e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction("window.ready");
  used = 0;
}
await fresh();
console.log("GPU:", await page.evaluate("adapter()"));
const todo = fs.readdirSync(audio).filter((f) => /\.(wav|mp3|flac)$/i.test(f) && !fs.existsSync(path.join(out, f.replace(/\.[^.]+$/, "") + ".spec.f16"))).slice(0, +opt("limit", 1e9));
let sec = 0, split = 0, n = 0;
for (const f of todo) {
  const id = f.replace(/\.[^.]+$/, "");
  try {
    const r = await Promise.race([page.evaluate((u, i, s) => window.song(u, i, s), `/audio/${encodeURIComponent(f)}`, id, stems), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 400000))]);
    sec += r.sec; split += r.split; n++;
    if (n <= 3 || n % 10 === 0) console.log(`${n}/${todo.length} ${id}: ${r.sec.toFixed(0)} s of audio split in ${r.split.toFixed(1)} s; running average ${(sec / split).toFixed(2)}x real time`);
  } catch (e) {
    console.log(id, "FAILED", e.message.slice(0, 200));
    used = 99;
  }
  if (++used >= 12) await fresh(); // decoded songs are large; start from a clean heap now and then
}
console.log(`finished ${n} songs, ${(sec / split).toFixed(2)}x real time`);
await browser.close();
server.close();
