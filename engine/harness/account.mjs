/**
 * One account on two devices, against a stand-in for Supabase on port 4010 (far.mjs). Build the app for it first:
 *   NEXT_PUBLIC_SUPABASE_URL=http://localhost:4010 NEXT_PUBLIC_SUPABASE_KEY=test npm run build      (in frontend)
 *   node harness/with-app.mjs harness/account.mjs                                                   (in engine)
 * Device one keeps a song, device two signs in and plays it. Compares the sound layer by layer: how far it moved and what the codec added.
 */
import puppeteer from "puppeteer-core";
import { files, log, own, room, server } from "./far.mjs";

let failed = false;
const t0 = performance.now(), say = (...x) => console.log(((performance.now() - t0) / 1000).toFixed(1).padStart(6), ...x), check = (what, ok, more = "") => (ok || (failed = true), say(ok ? "ok  " : "FAIL", what, more));
const ID = "0123456789abcdef0123456789abcdef", url = "http://localhost:3001";
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 120000, defaultViewport: { width: 1536, height: 730 }, args: ["--use-angle=d3d11", "--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
async function device(name) {
  const page = await (await browser.createBrowserContext()).newPage();
  page.on("pageerror", (e) => check(`${name}: page error`, false, e.message));
  page.on("console", (m) => m.type() === "error" && say(name, "console:", m.text().slice(0, 200)));
  await page.goto(`${url}/?token_hash=x&type=email&fps`);
  await page.waitForFunction(() => window.strata?.deck.get().analysis && !window.strata.deck.get().work, { timeout: 60000 });
  return page;
}
const layers = (page) => page.evaluate(async () => {
  const c = window.strata.controls, n = Math.round(window.strata.deck.get().song.duration * 44100), from = Math.floor(n * 0.4), out = [];
  for (let k = 0; k < 4; k++) out.push(Array.from((await c.player.readPcm(k, from, from + 44100 * 4))[0]));
  return out;
});
const crate = (page) => page.evaluate(() => new Promise((ok) => ((r) => (r.onsuccess = () => ((q) => (q.onsuccess = () => ok(q.result.map((s) => ({ id: s.id, audio: s.audio, bands: s.analysis.relief.bands, visitor: !!s.visitor })))))(r.result.transaction("songs").objectStore("songs").getAll())))(indexedDB.open("strata", 1))));
const until = async (f, s = 60) => { for (const end = Date.now() + s * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await f()) return true; return false; };
try {
  const one = await device("one");
  await own(one, ID);
  const sent = performance.now();
  check("device one sends the song by itself", await until(() => files.size === 1, 90), `${((performance.now() - sent) / 1000).toFixed(1)} s`);
  const a = await layers(one), relief = (await crate(one))[0].bands;

  const two = await device("two");
  check("device two lists it without sound", await until(async () => (await crate(two)).some((s) => s.id === ID && !s.audio && s.visitor)));
  await two.evaluate(() => window.strata.deck.set({ drawer: true, tab: "crate" }));
  check("the crate says where it is", await until(() => two.evaluate(() => /In your account/.test(document.querySelector(".crate").textContent)), 10));
  const got = performance.now();
  await two.evaluate((id) => window.strata.controls.openCrate(id), ID);
  check("it opens on device two", await two.evaluate((id) => window.strata.deck.get().song?.id === id && window.strata.deck.get().phase === "solid", ID), `${((performance.now() - got) / 1000).toFixed(1)} s, notice: ${await two.evaluate(() => window.strata.deck.get().notice)}`);
  const b = await layers(two);
  a.forEach((x, k) => {
    const n = 44100, off = 44100; let best = [0, -2];
    for (let lag = -3000; lag <= 3000; lag++) {
      let xy = 0, xx = 0, yy = 0;
      for (let i = 0; i < n; i += 3) { const p = x[off + i], q = b[k][off + i + lag]; xy += p * q; xx += p * p; yy += q * q; }
      const c = xy / Math.sqrt(xx * yy || 1);
      if (c > best[1]) best = [lag, c];
    }
    const loud = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    check(`layer ${k}: in time and alike`, loud < 50 || (Math.abs(best[0]) <= 44 && best[1] > 0.98), `moved ${best[0]} frames (${(best[0] / 44.1).toFixed(2)} ms), alike ${best[1].toFixed(4)}`);
  });
  check("it is kept on device two, with its picture", await until(async () => (await crate(two)).some((s) => s.audio && s.bands === relief), 60));
  const button = async (page, text) => { await page.evaluate(() => window.strata.deck.set({ drawer: true, tab: "account" })); await new Promise((r) => setTimeout(r, 400)); await page.evaluate((t) => [...document.querySelectorAll(".account button")].find((x) => x.textContent === t).click(), text); };
  await button(two, "SIGN OUT");
  check("signing out takes it off device two", await until(async () => (await crate(two)).length === 0, 20));
  check("and leaves it on device one and in the account", (await crate(one)).length === 1 && files.size === 1);

  const three = await device("three");
  await until(async () => (await crate(three)).length === 1);
  await one.evaluate((id) => window.strata.controls.forget(id), ID);
  check("removing the song removes its sound from the account", await until(() => files.size === 0, 30));
  check("and the song from the other device", await until(async () => {
    await three.evaluate(() => window.dispatchEvent(new Event("focus"))); // someone comes back to that tab
    await new Promise((r) => setTimeout(r, 1000));
    return (await crate(three)).length === 0;
  }, 30));
  room.bytes = 0;
  await button(three, "DELETE"); await new Promise((r) => setTimeout(r, 200)); await button(three, "YES, DELETE IT");
  check("deleting the account", await until(() => log.some((l) => l.startsWith("account deleted with 0")), 20), log.join("; "));
} catch (e) { check("ran to the end", false, e.stack.slice(0, 400)); }
await browser.close(); server.close(); process.exit(failed ? 1 : 0);
