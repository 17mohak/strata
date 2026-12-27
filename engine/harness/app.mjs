/**
 * End to end in a clean Chrome: node harness/app.mjs <song file> [--url=http://localhost:3001] [--query=gpu=off] [--shot=file.jpg]
 * A new address this computer does not know yet: --resolve="name 1.2.3.4"
 * Opens the app as a first-time visitor, drops the song in, waits for the crack, reopens it from the crate, and reports timings.
 */
import puppeteer from "puppeteer-core";

const args = process.argv.slice(2), opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const file = args.find((a) => !a.startsWith("--")), url = `${opt("url", "http://localhost:3001")}/?fps&${opt("query", "")}`, limit = +opt("limit", 600) * 1000;
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 900000, defaultViewport: { width: 1536, height: 730 },
  args: ["--enable-unsafe-webgpu", "--use-angle=d3d11", "--autoplay-policy=no-user-gesture-required", ...(opt("nogl") ? ["--disable-3d-apis"] : []), ...(opt("resolve") ? [`--host-resolver-rules=MAP ${opt("resolve")}`] : [])],
});
let failed = false;
const say = (...x) => console.log(((performance.now() - t0) / 1000).toFixed(1).padStart(6), ...x);
let t0 = performance.now();
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => ((failed = true), say("PAGE ERROR", e.message)));
  page.on("console", (m) => ["error", "warn"].includes(m.type()) && say(`console ${m.type()}:`, m.text().slice(0, 300)));
  page.on("workercreated", (w) => w.on?.("console", (m) => say("worker:", m.text().slice(0, 300))));
  await page.goto(url);
  const until = (what, f, ...a) => page.waitForFunction(f, { timeout: limit, polling: 100 }, ...a).then(() => say(what));
  await until("demo on the deck", () => window.strata?.deck.get().phase === "solid" && window.strata.deck.get().analysis);
  await until("demo sound ready", () => !window.strata.deck.get().work);
  if (file) {
    t0 = performance.now();
    await (await page.$("input[type=file]")).uploadFile(file);
    let last = "";
    const watch = setInterval(async () => {
      const s = await page.evaluate(() => {
        const d = window.strata.deck.get();
        return [d.phase, d.work?.text.replace(/\d+ of/, ".. of"), d.work?.device?.kind, d.notice, d.ask?.text].filter(Boolean).join(" / ");
      }).catch(() => "");
      if (s && s !== last) say((last = s));
    }, 250);
    await page.waitForFunction((n) => window.strata.deck.get().phase === "open" && window.strata.deck.get().song.source === "file", { timeout: limit, polling: 200 });
    const r = await page.evaluate(() => {
      const { analysis: a, song } = window.strata.deck.get();
      return { title: song.title, seconds: Math.round(song.duration), bpm: a.grid.bpm, key: a.key.camelot, sections: a.sections.length, drops: a.events.filter((e) => e.kind === "drop").length, fps: Math.round(window.stage?.fps ?? 0) };
    });
    say("split and open:", JSON.stringify(r));
    clearInterval(watch);
    await page.waitForFunction(async (id) => {
      const db = await new Promise((ok) => ((r) => (r.onsuccess = () => ok(r.result)))(indexedDB.open("strata", 1)));
      return new Promise((ok) => ((r) => (r.onsuccess = () => ok(r.result.some((s) => s.audio))))(db.transaction("songs").objectStore("songs").getAll()));
    }, { timeout: 60000, polling: 500 });
    say("saved in the crate, sound and all");
    if (opt("shot")) await page.screenshot({ path: opt("shot"), type: "jpeg", quality: 90 });
    await page.reload();
    await page.waitForFunction(() => window.strata?.deck.get().analysis);
    const again = performance.now();
    await page.evaluate(() => {
      window.strata.deck.set({ drawer: true, tab: "crate" });
      setTimeout(() => document.querySelectorAll(".crate li button")[1].click(), 800);
    });
    await page.waitForFunction(() => window.strata.deck.get().song?.source === "file" && window.strata.deck.get().phase === "solid" && !window.strata.deck.get().work, { timeout: 30000 });
    say("reopened from the crate in", ((performance.now() - again) / 1000 - 0.8).toFixed(1), "s");
  } else if (opt("shot")) await page.screenshot({ path: opt("shot"), type: "jpeg", quality: 90 });
} catch (e) {
  failed = true;
  say("FAILED", e.message.slice(0, 200));
}
await browser.close();
process.exit(failed ? 1 : 0);
