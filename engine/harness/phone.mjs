/**
 * The phone deck, used with fingers, at phone sizes. Build the app as account.mjs says, then: node harness/with-app.mjs harness/phone.mjs   (in engine; "use", "second" or "look" at the end runs that part)
 * A computer stores a song; the phone asks for an email, signs in with the code, plays the song and uses every panel and tray.
 */
import fs from "node:fs";
import puppeteer from "puppeteer-core";
import { files, log, own, server } from "./far.mjs";
let failed = false;
const t0 = performance.now(), say = (...x) => console.log(((performance.now() - t0) / 1000).toFixed(1).padStart(6), ...x), check = (what, ok, more = "") => (ok || (failed = true), say(ok ? "ok  " : "FAIL", what, more));
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, s = 30) => { for (const end = Date.now() + s * 1000; Date.now() < end; await wait(150)) if (await f()) return true; return false; };
const url = "http://localhost:3001", ID = "0123456789abcdef0123456789abcdef", UA = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 90000, args: ["--use-angle=d3d11", "--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
fs.mkdirSync("work/phone", { recursive: true });
const loaded = (p) => p.waitForFunction(() => window.strata?.deck.get().analysis && !window.strata.deck.get().work, { timeout: 60000 });
async function phone(w, h) {
  const p = await (await browser.createBrowserContext()).newPage();
  p.on("pageerror", (e) => check("page error", false, e.message));
  await p.setUserAgent(UA);
  await p.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  return p;
}
/** What is cut off, too small for a finger, or lying on something else. */
const faults = (p) => p.evaluate(() => {
  const out = [], box = (e) => e.getBoundingClientRect(), seen = (e) => box(e).width && !e.closest("[inert]") && getComputedStyle(e).visibility !== "hidden";
  const open = document.querySelector(".sheet.open"), keys = [...document.querySelectorAll("button, .fader, .track, input, select")].filter((e) => {
    if (!seen(e) || !open || open.contains(e)) return seen(e);
    const b = box(e), top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); // an open tray lies over some of them
    return e.contains(top);
  });
  for (const e of keys) {
    const b = box(e), name = (e.getAttribute("aria-label") || e.innerText || e.className).toString().replace(/\s+/g, " ").slice(0, 24);
    if (b.left < 0 || b.right > innerWidth + 0.5 || (!e.closest(".scroll") && (b.top < 0 || b.bottom > innerHeight + 0.5))) out.push(`${name} is cut off`);
    if (Math.min(b.width, b.height) < 27) out.push(`${name} is ${Math.round(b.width)}x${Math.round(b.height)}`);
    for (const f of keys) if (keys.indexOf(f) > keys.indexOf(e) && !e.contains(f) && !f.contains(e) && !e.closest(".scroll") && !f.closest(".scroll")) {
      const c = box(f); if (Math.min(b.right, c.right) - Math.max(b.left, c.left) > 1.5 && Math.min(b.bottom, c.bottom) - Math.max(b.top, c.top) > 1.5) out.push(`${name} touches ${(f.getAttribute("aria-label") || f.innerText).slice(0, 20)}`);
    }
  }
  const s = document.querySelector(".sheet.open .scroll"); if (s && s.scrollWidth > s.clientWidth + 1) out.push("the tray scrolls sideways");
  if (document.documentElement.scrollWidth > innerWidth) out.push("the page scrolls sideways");
  return [...new Set(out)];
});
const state = (p, f) => p.evaluate((f) => new Function("d", "c", `return ${f}`)(window.strata.deck.get(), window.strata.controls), f);
const at = (p, sel, text) => p.evaluate((sel, text) => { const e = [...document.querySelectorAll(sel)].filter((e) => !e.closest("[inert]")).find((e) => !text || e.innerText.trim().startsWith(text)); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2, b.left, b.top, b.width, b.height]; }, sel, text);
const tap = async (p, sel, text) => { const b = await at(p, sel, text); if (!b) return check(`find ${sel} ${text ?? ""}`, false); await p.touchscreen.tap(b[0], b[1]); await wait(120); };
const shot = (p, name) => p.screenshot({ path: `work/phone/${name}.png` });

/** Every panel and tray at one size. */
async function look(w, h) {
  const p = await phone(w, h), all = [];
  await p.goto(`${url}/?fps`); await loaded(p);
  await p.evaluate(() => window.strata.controls.crack()); await wait(3300);
  for (const x of ["MIXER", "PADS", "JOG"]) { await tap(p, ".panels button", x); await wait(200); (await faults(p)).forEach((f) => all.push(`${x}: ${f}`)); await shot(p, `${w}x${h}-${x}`); }
  for (const x of ["SONGS", "MASH", "MATCH", "STACK", "TUNE", "SHARE"]) { await tap(p, ".dock button", x); await wait(x === "MATCH" || x === "MASH" ? 1200 : 550); (await faults(p)).forEach((f) => all.push(`${x}: ${f}`)); await shot(p, `${w}x${h}-${x}`); }
  await tap(p, ".leaf h2 button"); await wait(450); await tap(p, ".head .sync:not(.view)"); await wait(500); (await faults(p)).forEach((f) => all.push(`SIGN IN: ${f}`)); await shot(p, `${w}x${h}-SIGNIN`);
  check(`${w}x${h} fits`, !all.length, all.slice(0, 8).join("; "));
  await p.close();
}
async function use() {
  const pc = await (await browser.createBrowserContext()).newPage();
  await pc.setViewport({ width: 1536, height: 730 });
  await pc.goto(`${url}/?token_hash=x&type=email&fps`); await loaded(pc); await own(pc, ID);
  check("a computer stores a song", await until(() => files.size === 1, 80));
  const p = await phone(390, 760);
  await p.goto(`${url}/?fps`); await loaded(p);
  await tap(p, ".dock button", "SONGS"); await wait(450); await tap(p, ".crate .add", "Sign in"); await wait(300);
  await tap(p, "input[type=email]"); await p.keyboard.type("a@example.com"); await tap(p, ".account .go", "SEND");
  check("asks for the email", await until(() => log.includes("email to a@example.com"), 5));
  await until(() => at(p, ".code")); await shot(p, "code");
  await p.reload(); await loaded(p); await tap(p, ".head .sync:not(.view)"); await wait(500);
  check("still waits for the code after the page was thrown away", !!(await at(p, ".code")));
  const enter = async (c) => { await p.evaluate(() => document.querySelector(".code").select()); await p.keyboard.type(c); await tap(p, ".account .go", "SIGN IN"); await wait(700); };
  await tap(p, ".code"); await enter("999999");
  check("a wrong code says so", /wrong/.test((await state(p, "d.notice")) ?? ""), await state(p, "d.notice"));
  await enter("123456");
  check("the right code opens the songs", await until(async () => /Mine/.test(await p.evaluate(() => document.querySelector(".leaf .crate")?.innerText ?? "")), 15)); await shot(p, "songs");
  const cut = await faults(p); check("everything still fits when signed in", !cut.length, cut.join("; "));
  await tap(p, ".crate button", "Mine");
  check("the song arrives and is ready", await until(() => state(p, `d.song?.id === "${ID}" && d.phase === "solid" && !d.work`), 40));
  await tap(p, ".play .key-split"); await wait(3200);
  check("SPLIT splits it and it plays", await state(p, `d.phase === "open" && d.playing`));
  const [fx, , , fy, , fh] = await at(p, ".strip:nth-child(4) .fader");
  await p.touchscreen.touchStart(fx, fy + 2); await p.touchscreen.touchMove(fx, fy + fh / 2); await p.touchscreen.touchMove(fx, fy + fh * 0.75); await p.touchscreen.touchEnd();
  const level = await state(p, "d.strips.drums.level"); check("a thumb moves a fader", level > 0.15 && level < 0.35, level.toFixed(2));
  await tap(p, ".strip:nth-child(1) .key", "S"); check("solo", await until(() => state(p, "d.strips.vocals.solo"), 2)); await tap(p, ".strip:nth-child(1) .key", "S");
  let lost = 0;
  for (let k = 0; k < 12; k++) {
    await p.touchscreen.touchStart(fx, fy + fh * 0.5); await p.touchscreen.touchMove(fx, fy + fh * (0.3 + 0.04 * k)); await p.touchscreen.touchEnd();
    await tap(p, ".strip:nth-child(1) .key", "S");
    if (!(await until(() => state(p, `d.strips.vocals.solo === ${k % 2 === 0}`), 2))) { lost++; break; }
  }
  check("no tap is lost right after a fader", !lost);
  await tap(p, ".panels button", "PADS"); await tap(p, ".pads .banks button", "LOOPS"); await tap(p, ".key-pad", "4"); check("a loop", (await state(p, "d.loop?.bars")) === 4); await tap(p, ".key-pad", "4");
  const [, ty, tl, , tw] = await at(p, ".track"); await p.touchscreen.tap(tl + tw * 0.5, ty); await wait(200);
  const where = await state(p, "c.position / d.total"); check("the track goes where it is touched", Math.abs(where - 0.5) < 0.02, where.toFixed(3));
  await tap(p, ".panels button", "JOG"); await wait(300); const [jx, jy, , , jw] = await at(p, ".jog canvas"), r = jw * 0.3; await tap(p, ".play .key-tr:last-child"); await wait(300); const before = await state(p, "c.position");
  await p.touchscreen.touchStart(jx, jy - r); for (let k = 1; k <= 24; k++) { await p.touchscreen.touchMove(jx + r * Math.sin(k / 8), jy - r * Math.cos(k / 8)); await wait(16); } await p.touchscreen.touchEnd(); await wait(900);
  const moved = (await state(p, "c.position")) - before; check("the jog wheel turns the song", moved > 0.2 && moved < 4, `${moved.toFixed(2)} s`);
  const cdp = await p.createCDPSession(), [sx, sy] = await at(p, ".glass-inner"), two = (type, d) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: sx - d, y: sy, id: 0 }, { x: sx + d, y: sy, id: 1 }] });
  await tap(p, ".play .key-tr:last-child"); await wait(200); // stand still
  if (await state(p, "d.playing")) await tap(p, ".play .key-tr:last-child");
  await p.evaluate(() => window.strata.controls.seek(60)); await wait(300);
  const [, , gx, gy, gw, gh] = await at(p, ".glass-inner"), reach = await p.evaluate(() => window.stage.reach);
  await p.touchscreen.touchStart(gx + gw * 0.8, sy); for (let k = 1; k <= 10; k++) { await p.touchscreen.touchMove(gx + gw * (0.8 - 0.05 * k), sy); await wait(16); } await p.touchscreen.touchEnd(); await wait(250);
  const pulled = (await state(p, "c.position")) - 60; check("a finger pulls the song along", Math.abs(pulled - reach * 0.5) < 0.15, `${pulled.toFixed(2)} of ${(reach * 0.5).toFixed(2)} s`);
  await p.touchscreen.tap(sx, gy + gh * 0.6); await wait(500); const [, , , , , tall] = await at(p, ".glass-inner"); check("a tap makes the picture bigger", tall > gh * 1.5, `${Math.round(gh)} to ${Math.round(tall)} px`); (await faults(p)).forEach((f) => check("big", false, f)); await shot(p, "big");
  await p.touchscreen.tap(sx, gy + gh * 0.6); await wait(500); check("and another brings the mixer back", !!(await at(p, ".jog")));
  await tap(p, ".head .view"); await wait(900); check("SECTION", (await state(p, "d.view")) === "section"); await shot(p, "section");
  const span = () => p.evaluate(() => window.stage.close.span), far = await span(); await two("touchStart", 30); for (let d = 35; d <= 75; d += 10) await two("touchMove", d); await two("touchEnd"); const near = await span(); check("a pinch zooms the close-up in", near < far * 0.75, `${far.toFixed(2)} to ${near.toFixed(2)} s`);
  await tap(p, ".head .sync:not(.view)"); await wait(450); await shot(p, "account"); await tap(p, ".account .go", "SIGN OUT");
  check("signing out leaves nothing on the phone", await until(() => p.evaluate(() => new Promise((ok) => ((r) => (r.onsuccess = () => ((q) => (q.onsuccess = () => ok(q.result === 0)))(r.result.transaction("songs").objectStore("songs").count())))(indexedDB.open("strata", 1)))), 15));
}
async function second() {
  // Opus that this browser refuses to unpack by itself goes through its codec instead.
  const q = await phone(390, 760);
  await q.evaluateOnNewDocument(() => { const real = BaseAudioContext.prototype.decodeAudioData; window.realDecode = real; BaseAudioContext.prototype.decodeAudioData = () => Promise.reject(new DOMException("no", "EncodingError")); });
  q.on("console", (m) => m.type() !== "log" && say("console:", m.text().slice(0, 200)));
  await q.goto(`${url}/?fps`); await wait(6000); say("notice:", await state(q, "d.notice")); await loaded(q);
  const same = await q.evaluate(async () => {
    const id = window.strata.deck.get().song.id, c = window.strata.controls.player, b = await window.realDecode.call(c.ctx, await (await fetch(`/demos/${id}/drums.ogg`)).arrayBuffer()), from = 44100 * 40, n = 44100 * 3, x = b.getChannelData(0).subarray(from, from + n);
    const names = ["drums", "bass", "other", "vocals"]; let best = [0, -1, ""];
    for (const [k, name] of names.entries()) { const y = (await c.readPcm(k, from, from + n))[0]; for (let lag = -400; lag <= 400; lag++) { let xy = 0, xx = 0, yy = 0; for (let i = 400; i < n - 400; i += 7) { xy += x[i] * y[i + lag]; xx += x[i] ** 2; yy += y[i + lag] ** 2; } const v = xy / Math.sqrt(xx * yy || 1); if (v > best[1]) best = [lag, v, name]; } }
    return best;
  });
  check("the second way of decoding gives the same sound", same[2] === "drums" && Math.abs(same[0]) < 45 && same[1] > 0.98, `moved ${same[0]} frames, alike ${same[1].toFixed(4)}`);
}
const part = process.argv[2] ?? "all", run = (f) => f.catch((e) => check("ran to the end", false, e.stack.slice(0, 300)));
if (part === "all" || part === "use") await run(use());
if (part === "all" || part === "second") await run(second());
if (part === "all" || part === "look") for (const [w, h] of [[390, 664], [412, 780], [360, 560], [844, 340], [768, 954]]) await run(look(w, h));
await browser.close(); server.close(); process.exit(failed ? 1 : 0);
