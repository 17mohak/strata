/**
 * The mashup, played the way a person would. Build the app as account.mjs says, then: node harness/with-app.mjs harness/mash.mjs   (in engine; "pair", "mine" or "clip" at the end runs that part)
 * pair: the demo pair on a computer, with swap, solo, a jump and off. mine: two songs that are only in the account, on a phone, both ways round.
 * clip: the video from the demo pair, saved as work/mash/clip.mp4. CHROME names another browser, CHROME_ARGS adds switches.
 */
import fs from "node:fs";
import puppeteer from "puppeteer-core";
let failed = false;
const t0 = performance.now(), say = (...x) => console.log(((performance.now() - t0) / 1000).toFixed(1).padStart(6), ...x), check = (what, ok, more = "") => (ok || (failed = true), say(ok ? "ok  " : "FAIL", what, more));
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, s = 30) => { for (const end = Date.now() + s * 1000; Date.now() < end; await wait(100)) if (await f()) return true; return false; };
const url = `http://localhost:${process.env.PORT ?? 3001}`, VOICE = "097037", BEAT = "144631", A = "aaaa0000aaaa0000aaaa0000aaaa0000", B = "bbbb0000bbbb0000bbbb0000bbbb0000";
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: process.env.CHROME ? "shell" : true, protocolTimeout: 120000, args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio", ...(process.env.CHROME_ARGS?.split(" ") ?? ["--use-angle=d3d11"])] });
fs.mkdirSync("work/mash", { recursive: true });
const loaded = (p) => p.waitForFunction(() => window.strata?.deck.get().analysis && !window.strata.deck.get().work, { timeout: 60000 });
async function open(address, phone) {
  const p = await (await browser.createBrowserContext()).newPage();
  p.on("pageerror", (e) => check("page error", false, e.message));
  await p.setViewport(phone ? { width: 390, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { width: 1300, height: 760 });
  await p.goto(url + address); await loaded(p);
  return p;
}
const press = (p, sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].filter((e) => !e.closest("[inert]") && !e.disabled).find((e) => !text || e.innerText.trim().startsWith(text)); if (!e) throw new Error(`no ${sel} ${text ?? ""}`); e.click(); }, sel, text);
const state = (p) => p.evaluate(() => { const { mash, stack, deck, controls } = window.strata, m = mash.get(), s = stack.get(), d = deck.get(); return { stage: m.stage, voice: d.song?.id, beat: s.guest?.id, semitones: s.semitones, drop: s.drop, at: controls.position, playing: d.playing, phase: d.phase, notice: d.notice, work: s.work?.progress ?? null }; });
const stage = (p, x, s = 90) => p.waitForFunction((x) => window.strata.mash.get().stage === x, { timeout: s * 1000, polling: 20 }, x);
/** the loudest each layer gets within a second: drums, bass, other, vocals of the first song, then of the second */
const levels = (p) => p.evaluate(async () => { const m = Array(8).fill(0); for (let i = 0; i < 25; i++) { for (let k = 0; k < 8; k++) { const l = window.strata.controls.player.level(k < 4 ? k : k + 1); m[k] = Math.max(m[k], l.l, l.r); } await new Promise((r) => setTimeout(r, 40)); } return m; });
const heard = (l) => l.map((x) => (x > 0.004 ? "x" : x < 1e-4 ? "-" : "?")).join("");
/** Press MASH, or whatever leads there, and listen on both sides of the drop. */
async function through(p, name, how, voice, beat) {
  const begun = performance.now();
  await how();
  await p.evaluate(() => { const { mash, controls } = window.strata, out = (window.steps = []); let was = ""; const id = setInterval(() => { const { stage } = mash.get(); if (stage !== was) out.push([(was = stage), controls.position]); if (stage === "on") clearInterval(id); }, 5); });
  await stage(p, "clash"); const waited = (performance.now() - begun) / 1000, before = await state(p);
  check(`${name}: the two are on the deck`, before.voice === voice && before.beat === beat, `after ${waited.toFixed(1)} s, key ${before.semitones}`);
  await wait(500); const both = heard(await levels(p)); check(`${name}: both sound before the drop`, both[3] === "x" && (both[4] === "x" || both[5] === "x" || both[6] === "x") && /x/.test(both.slice(0, 3)), both);
  await stage(p, "on"); const s = await state(p); await wait(300); const after = await levels(p), h = heard(after);
  check(`${name}: then one voice over the other song's beat`, h.slice(0, 4) === "---x" && h[7] === "-" && /x/.test(h.slice(4, 7)), h);
  const [, at] = (await p.evaluate(() => window.steps)).find(([x]) => x === "on"); check(`${name}: the picture turns at the drop`, Math.abs(at - s.drop) < 0.12, `${((at - s.drop) * 1000).toFixed(0)} ms`);
}

async function pair() {
  const p = await open("/?fps");
  await press(p, ".handle"); await press(p, ".tray nav button", "MASH"); await p.waitForSelector(".mashkey:not(:disabled)");
  await through(p, "demo pair", () => press(p, ".mashkey"), VOICE, BEAT);
  await press(p, ".strip:nth-of-type(1) .key-s"); await wait(150); check("a solo of the voice silences the beat", heard(await levels(p)) === "---x----"); await press(p, ".strip:nth-of-type(1) .key-s");
  await through(p, "swapped", () => press(p, ".mashbar button", "SWAP"), BEAT, VOICE);
  await p.evaluate(() => window.strata.controls.seek(20)); await wait(500); const j = await state(p); check("a jump keeps the mashup", j.stage === "on" && j.at > 20 && j.at < 22 && j.playing);
  await press(p, ".mashbar button", "OFF"); await wait(300); const e = await state(p); check("OFF leaves the song by itself", e.stage === "off" && !e.beat && e.phase === "solid" && !e.playing);
  await p.close();
}

async function mine() {
  const { files, own, server } = await import("./far.mjs");
  const pc = await open("/?token_hash=x&type=email&fps");
  for (const [demo, id, title] of [[VOICE, A, "My singer"], [BEAT, B, "My beat"]]) { await pc.evaluate((d) => window.strata.controls.openDemo(d), demo); await own(pc, id, title); }
  check("a computer stores two songs in the account", await until(() => files.size === 2, 100), [...files.values()].map((f) => `${(f.length / 1e6).toFixed(1)} MB`).join(", ")); await pc.close();
  const p = await open("/?token_hash=x&type=email&fps", true);
  await press(p, ".dock button", "MASH");
  await until(() => p.evaluate(() => window.strata.mash.get().songs.some((s) => !s.demo)), 20);
  for (const [n, title] of [[0, "My singer"], [1, "My beat"]]) { await p.evaluate((n) => document.querySelectorAll(".slot-song")[n].click(), n); await wait(150); await press(p, ".stackpick button", title); await wait(150); }
  await p.waitForSelector(".mashkey:not(:disabled)");
  await through(p, "from the account", () => press(p, ".mashkey"), A, B);
  check("the rest of the beat arrives", await until(async () => (await state(p)).work === null, 90));
  const kept = () => p.evaluate(() => new Promise((ok) => ((r) => (r.onsuccess = () => ((q) => (q.onsuccess = () => ok(q.result.filter((s) => s.audio).length)))(r.result.transaction("songs").objectStore("songs").getAll())))(indexedDB.open("strata", 1))));
  check("both are kept on the phone", await until(async () => (await kept()) === 2, 30));
  files.clear(); // from here on the phone has to do without the account
  await through(p, "swapped", () => press(p, ".mashbar button", "SWAP"), B, A);
  await p.close(); server.close();
}

async function clip() {
  const p = await open("/?fps", true);
  await press(p, ".dock button", "MASH"); await p.waitForSelector(".mashkey:not(:disabled)"); await press(p, ".mashkey"); await stage(p, "on");
  const begun = performance.now(); await press(p, ".mashbar button", "SAVE VIDEO");
  const done = await until(() => p.evaluate(() => !window.strata.mash.get().clip || !!window.strata.mash.get().clip.file), 100), f = await p.evaluate(async () => { const f = window.strata.mash.get().clip?.file; if (!f) return null; window.bytes = new Uint8Array(await f.arrayBuffer()); return [f.name, f.type, f.size]; });
  check("the clip is made", done && !!f, f ? `${f[0]}, ${(f[2] / 1e6).toFixed(1)} MB after ${((performance.now() - begun) / 1000).toFixed(0)} s` : (await state(p)).notice);
  if (!f) return;
  const parts = []; for (let at = 0; at < f[2]; at += 3e6) parts.push(Buffer.from(await p.evaluate((at) => { let s = ""; const b = window.bytes.subarray(at, at + 3e6); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); }, at), "base64"));
  fs.writeFileSync("work/mash/clip.mp4", Buffer.concat(parts)); await p.close();
}
const part = process.argv[2] ?? "all", run = (f) => f.catch((e) => check("ran to the end", false, e.stack.slice(0, 400)));
if (part === "all" || part === "pair") await run(pair());
if (part === "all" || part === "mine") await run(mine());
if (part === "all" || part === "clip") await run(clip());
await browser.close(); process.exit(failed ? 1 : 0);
