/** Pictures and the clip for the README, taken from the running app: node harness/media.mjs [--url=http://localhost:3001] */
import fs from "node:fs";
import puppeteer from "puppeteer-core";

const url = process.argv.find((a) => a.startsWith("--url="))?.slice(6) ?? "http://localhost:3001", out = "../docs/media";
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 300000,
  args: ["--enable-unsafe-webgpu", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function open(w, h, dpr, query = "") {
  const p = await browser.newPage();
  await p.setViewport({ width: w, height: h, deviceScaleFactor: dpr, isMobile: w < 500, hasTouch: w < 500 });
  await p.goto(`${url}/?fps${query}`);
  await p.waitForFunction(() => window.strata?.deck.get().analysis && !window.strata.deck.get().work, { timeout: 60000 });
  await p.addStyleTag({ content: ".fps{display:none!important}" });
  return p;
}
const shot = async (p, name) => (await p.screenshot({ path: `${out}/${name}.jpg`, type: "jpeg", quality: 88 }), console.log(name));

const p = await open(1600, 860, 1.25);
console.log("picture drawn by:", await p.evaluate(() => { const g = document.createElement("canvas").getContext("webgl2"), e = g.getExtension("WEBGL_debug_renderer_info"); return g.getParameter(e.UNMASKED_RENDERER_WEBGL); }));
const go = (f, ...a) => p.evaluate(f, ...a);
await go(() => window.strata.controls.crack());
await wait(4200);
await go(() => {
  const { controls: c, deck: d } = window.strata, e = d.get().analysis.events.find((x) => x.kind === "drop");
  d.set({ why: true });
  c.seek(e.time - 0.3);
  c.toggle();
});
await wait(1500);
await shot(p, "deck");
await go(() => window.strata.deck.set({ fly: true }));
await wait(5000);
await shot(p, "fly");
await go(() => window.strata.deck.set({ fly: false, view: "section" }));
await wait(1800);
await shot(p, "section");
await go(() => {
  if (window.strata.deck.get().playing) window.strata.controls.toggle();
  window.strata.deck.set({ view: "deck", drawer: true, tab: "match" });
});
await wait(4500);
await shot(p, "match");
await go(() => window.strata.deck.set({ tab: "stack" }));
await wait(700);
await go(() => [...document.querySelectorAll(".stackpick .crate button")].find((b) => b.innerText.includes("New Mercedes")).click());
await p.waitForFunction(() => document.querySelector(".stack") && !/Matching|Fetching/.test(document.querySelector(".tray").innerText), { timeout: 90000 });
await wait(3500);
await shot(p, "stack");
await go(() => window.strata.deck.set({ drawer: false }));
await wait(1200);
await shot(p, "collision");
await p.close();

const m = await open(390, 844, 2);
await m.evaluate(() => window.strata.controls.crack());
await wait(4200);
await shot(m, "phone");
await m.close();

const v = await open(1600, 860, 1);
await v.evaluate(() => {
  window.strata.deck.set({ drawer: true, tab: "export" });
  const mk = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => ((window.last = b), mk(b));
  HTMLAnchorElement.prototype.click = function () { window.saved = { name: this.download, blob: window.last }; };
});
await wait(800);
await v.evaluate(() => [...document.querySelectorAll(".exports button")].find((b) => b.innerText.startsWith("RECORD")).click());
await v.waitForFunction(() => window.saved, { timeout: 90000 });
const b64 = await v.evaluate(async () => { const u = new Uint8Array(await window.saved.blob.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); });
const clip = `work/split-raw.${(await v.evaluate(() => window.saved.name)).split(".").at(-1)}`; // docs/media/split.mp4 is this, made smaller with ffmpeg
fs.writeFileSync(clip, Buffer.from(b64, "base64"));
console.log(clip, (fs.statSync(clip).size / 1e6).toFixed(1), "MB");
await browser.close();
