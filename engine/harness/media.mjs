/**
 * Every picture in the README, taken from the running app with the demo songs: node harness/with-app.mjs harness/media.mjs [split fill phone fight needle mixes about]
 * "fill" puts a demo's four layers back together, drops that file on the deck and films it being split, twelve times as fast. It needs the models.
 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import puppeteer from "puppeteer-core";
const ff = "work/ffbin/ffmpeg.exe", out = "../docs/media", url = "http://localhost:3001", want = process.argv.slice(2), wants = (n) => !want.length || want.includes(n), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 300000, args: ["--enable-unsafe-webgpu", "--use-angle=d3d11", "--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const go = (p, f, ...a) => p.evaluate(f, ...a), press = (p) => go(p, () => document.querySelector(".key-split").click());
async function open(view = { width: 1440, height: 757 }) {
  const p = await browser.newPage();
  p.on("pageerror", (e) => console.log("PAGE", e.message));
  await p.setViewport(view);
  await p.goto(`${url}/?fps`);
  await p.waitForFunction(() => window.strata?.deck.get().analysis && !window.strata.deck.get().work, { timeout: 60000 });
  await p.addStyleTag({ content: ".fps{display:none!important}" });
  await wait(2000);
  return p;
}
const shot = async (p, name) => (await p.screenshot({ path: `work/${name}.png` }), execFileSync(ff, ["-y", "-v", "error", "-i", `work/${name}.png`, "-vf", "scale=1000:-2:flags=lanczos", "-q:v", "3", `${out}/${name}.jpg`]), console.log(name));
/** Film what `run` does. `speed` says how fast each moment is shown. */
async function clip(name, p, run, width, quality, every = 3, speed = () => 1) {
  const c = await p.createCDPSession(), at = [], dir = `work/film/${name}`;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  c.on("Page.screencastFrame", ({ data, metadata, sessionId }) => { fs.writeFileSync(`${dir}/${at.length}.jpg`, Buffer.from(data, "base64")); at.push(metadata.timestamp); c.send("Page.screencastFrameAck", { sessionId }).catch(() => {}); });
  await c.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: every });
  await run(p);
  await c.send("Page.stopScreencast");
  await p.close();
  fs.writeFileSync(`${dir}/l.txt`, at.map((t, i) => `file '${i}.jpg'\nduration ${Math.max(0.001, ((at[i + 1] ?? t + 0.04) - t) / speed(t)).toFixed(4)}`).join("\n"));
  execFileSync(ff, ["-y", "-v", "error", "-f", "concat", "-i", `${dir}/l.txt`, "-vf", `fps=20,scale=${width}:-2:flags=lanczos`, "-c:v", "libwebp_anim", "-q:v", String(quality), "-compression_level", "5", "-loop", "0", "-threads", "4", `${out}/${name}.webp`]);
  console.log(name, at.length, "frames", Math.round(fs.statSync(`${out}/${name}.webp`).size / 1024) + " KB");
}
const drop = (p, before) => go(p, (s) => window.strata.controls.seek(window.strata.deck.get().analysis.events.find((e) => e.kind === "drop").time - s), before);

if (wants("split")) await clip("split", await open(), async (p) => { await wait(900); await press(p); await wait(6500); await go(p, () => window.strata.controls.solo("vocals")); await wait(1600); await go(p, () => window.strata.controls.solo("vocals")); await wait(900); }, 1000, 58);
if (wants("phone")) await clip("phone", await open({ width: 393, height: 705, deviceScaleFactor: 1, isMobile: true, hasTouch: true }), async (p) => { await press(p); await wait(3600); await drop(p, 3.5); await wait(4600); await go(p, () => document.querySelector(".grow").click()); await wait(3200); await go(p, () => document.querySelector(".grow").click()); await wait(600); }, 393, 64);
if (wants("fill")) {
  const demo = "../frontend/public/demos/" + JSON.parse(fs.readFileSync("../frontend/public/demos/demos.json", "utf8")).find((d) => d.title === "New Mercedes").id, song = "work/New Mercedes.mp3";
  execFileSync(ff, ["-y", "-v", "error", ...["drums", "bass", "other", "vocals"].flatMap((s) => ["-i", `${demo}/${s}.ogg`]), "-filter_complex", "amix=4:normalize=0", "-b:a", "192k", "-metadata", "title=New Mercedes", "-metadata", "artist=Luce Lutu", song]);
  let opened = 1e12;
  await clip("fill", await open(), async (p) => {
    await (await p.$("input[type=file]")).uploadFile(song);
    await p.waitForFunction(() => window.stage.done > 0.02, { timeout: 120000 });
    await go(p, () => window.strata.controls.toggle());
    await p.waitForFunction(() => window.strata.deck.get().phase === "cracking", { timeout: 200000, polling: 50 });
    opened = Date.now() / 1000;
    await wait(4500);
  }, 700, 55, 4, (t) => (t < opened - 1.5 ? 12 : 1));
}
if (wants("about")) { // for app/about
  const p = await open({ width: 1440, height: 740 });
  await press(p); await wait(4500); await drop(p, 0.4); await wait(5000);
  await p.screenshot({ path: "../frontend/public/about-deck.jpg", type: "jpeg", quality: 88 });
  await p.close();
}
if (["fight", "needle", "mixes"].some(wants)) {
  const p = await open();
  await press(p); await wait(4500);
  await go(p, () => window.strata.deck.set({ view: "section" })); await drop(p, 0.4); await wait(1500);
  if (wants("needle")) await shot(p, "needle");
  await go(p, () => { window.strata.deck.set({ view: "deck", drawer: true, tab: "match" }); }); await wait(4500);
  if (wants("mixes")) await shot(p, "mixes");
  await go(p, () => window.strata.deck.set({ tab: "stack" })); await wait(800);
  await go(p, () => [...document.querySelectorAll(".stackpick .crate button")].find((b) => b.innerText.includes("New Mercedes")).click());
  await p.waitForFunction(() => document.querySelector(".stack") && !/Matching|Fetching/.test(document.querySelector(".tray").innerText), { timeout: 90000 });
  await go(p, () => { window.strata.deck.set({ drawer: false }); [...document.querySelectorAll(".clashes button")][0]?.click(); if (!window.strata.deck.get().playing) window.strata.controls.toggle(); });
  // wait until both songs are loud in a tube that clashes
  await p.waitForFunction(() => { const s = window.stage, a = s.a; let red = 0; for (let i = 0; i < s.glow.length; i++) if (s.glow[i] > 0.9 && s.tint[i] === "#ff3b30") red++; return red > a.bank * 1.6; }, { timeout: 30000, polling: 60 }).catch(() => console.log("no big clash seen"));
  if (wants("fight")) await shot(p, "fight");
}
await browser.close();
