/** The things a person does last: account, crate, shared link, the recorded clip. node harness/last.mjs [--url=...] */
import fs from "node:fs";
import puppeteer from "puppeteer-core";
const url = process.argv.find((a) => a.startsWith("--url="))?.slice(6) ?? "http://localhost:3001";
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 200000, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio", "--autoplay-policy=no-user-gesture-required"] });
let bad = 0;
const check = (what, ok, more = "") => (console.log(ok ? "ok  " : "FAIL", what, more), (bad += !ok));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await browser.newPage();
p.on("pageerror", (e) => check("no page errors", false, e.message));
await p.setViewport({ width: 1536, height: 730 });
const ready = () => p.waitForFunction(() => window.strata?.deck.get().analysis && !window.strata.deck.get().work, { timeout: 60000 });
const tray = (t) => p.evaluate((t) => window.strata.deck.set({ drawer: true, tab: t }), t).then(() => wait(700));
const press = (sel, text) => p.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].find((x) => x.innerText.trim().startsWith(text)); b?.click(); return !!b; }, sel, text);
const read = (sel) => p.evaluate((sel) => document.querySelector(sel)?.innerText ?? "", sel);
try {
  await p.goto(`${url}/?fps`);
  await ready();
  // --- account, on the stand-in
  await tray("account");
  check("the stand-in says that it is one", /STAND-IN/.test(await read(".account")));
  await p.type(".account input", "test@example.com");
  await press(".account .go", "SEND");
  await wait(800);
  await p.goto((await p.evaluate(() => document.querySelector(".account a").href)) + "&fps"); // the switch that lets this script look inside
  await ready();
  await tray("account");
  check("signed in through the link", (await read(".account .big")) === "test@example.com", await p.url());
  // a song in the crate, as a split would leave it, without its sound
  await p.evaluate(async () => {
    const { deck } = window.strata, { analysis, levels } = deck.get();
    const db = await new Promise((ok) => { const r = indexedDB.open("strata", 1); r.onsuccess = () => ok(r.result); });
    await new Promise((ok) => { const t = db.transaction("songs", "readwrite"); t.objectStore("songs").put({ id: "x1", title: "Only a listing", artist: "Nobody", fileName: "x.mp3", added: 1, analysis, levels, corrections: {}, cue: 0, audio: false }); t.oncomplete = ok; });
  });
  await tray("crate");
  await wait(500);
  check("the crate lists it", /Only a listing/.test(await read(".crate")));
  await tray("account");
  await press(".account .go", "SIGN OUT");
  await wait(1500);
  check("signed out", /SIGN IN/.test(await read(".account legend")));
  await tray("crate");
  await wait(600);
  check("entries without sound leave with the account", !/Only a listing/.test(await read(".crate")));
  await tray("account");
  await p.evaluate(() => { const i = document.querySelector(".account input"); i.focus(); i.select(); });
  await p.type(".account input", "test@example.com");
  await press(".account .go", "SEND");
  await wait(800);
  await p.goto((await p.evaluate(() => document.querySelector(".account a").href)) + "&fps"); // the switch that lets this script look inside
  await ready();
  await tray("account");
  await press(".account .go", "DELETE");
  await wait(300);
  check("deleting asks first", await press(".account .go", "YES"));
  await wait(1500);
  check("account deleted", /SIGN IN/.test(await read(".account legend")));
  // --- a shared link to a song that is not a demo
  await tray("export");
  await p.evaluate(() => { navigator.clipboard.writeText = async (x) => void (window.link = x); });
  await press(".exports button", "COPY LINK");
  await p.waitForFunction(() => window.link, { timeout: 8000 });
  const link = (await p.evaluate(() => window.link)).replace(/\?demo=\w+/, "?fps");
  const q = await browser.newPage();
  await q.setViewport({ width: 1536, height: 730 });
  await q.goto(link);
  await q.waitForFunction(() => window.strata?.deck.get().song?.source === "link", { timeout: 20000 });
  const l = await q.evaluate(() => { const d = window.strata.deck.get(); window.strata.controls.toggle(); return [d.song.title, d.analysis.sections.length, d.analysis.grid.bpm, window.strata.deck.get().notice, d.view]; });
  check("a shared link opens the analysis and says there is no sound", l[1] > 3 && /not the sound/.test(l[3]), JSON.stringify(l));
  await q.close();
  // --- the clip
  await p.evaluate(() => { const mk = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => ((window.last = b), mk(b)); HTMLAnchorElement.prototype.click = function () { window.saved = { name: this.download, blob: window.last }; }; });
  await press(".exports button", "RECORD");
  await p.waitForFunction(() => window.saved || /record/.test(window.strata.deck.get().notice ?? ""), { timeout: 100000 });
  const v = await p.evaluate(async () => { if (!window.saved) return { notice: window.strata.deck.get().notice }; const u = new Uint8Array(await window.saved.blob.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return { name: window.saved.name, b64: btoa(s) }; });
  check("the split was recorded", !!v.b64, v.notice ?? v.name);
  if (v.b64) fs.writeFileSync(`work/split-raw.${v.name.split(".").at(-1)}`, Buffer.from(v.b64, "base64"));
} catch (e) {
  check("ran to the end", false, e.message.slice(0, 160));
}
await browser.close();
process.exit(bad ? 1 : 0);
