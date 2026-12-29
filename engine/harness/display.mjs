/**
 * The main screen, used in every state: node harness/with-app.mjs harness/display.mjs   (in engine)
 * Splits from a stopped and from a playing song, stops half way, lays a second song on top, pulls the song and the map, looks at it with reduced motion.
 */
import fs from "node:fs";
import puppeteer from "puppeteer-core";
let failed = false;
const check = (what, ok, more = "") => (ok || (failed = true), console.log(ok ? "ok  " : "FAIL", what, more)), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, protocolTimeout: 90000, args: ["--use-angle=d3d11", "--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
fs.mkdirSync("work/screen", { recursive: true });
async function open(calm = false) {
  const p = await browser.newPage();
  p.on("pageerror", (e) => check("no page error", false, e.message));
  await p.setViewport({ width: 1536, height: 760 });
  if (calm) await p.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await p.goto("http://localhost:3001/?fps");
  await p.waitForFunction(() => window.strata?.deck.get().analysis && !window.strata.deck.get().work, { timeout: 60000 });
  return p;
}
const press = (p) => p.evaluate(() => document.querySelector(".key-split").click()), state = (p, f) => p.evaluate((f) => new Function("d", "c", "s", `return ${f}`)(window.strata.deck.get(), window.strata.controls, window.stage), f);
const shot = (p, n) => p.screenshot({ path: `work/screen/${n}.jpg`, type: "jpeg", quality: 90 });
/** When each tube takes its layer, in seconds of the song. */
const watch = (p) => p.evaluate(() => { window.seen = {}; const f = () => { window.stage.own.forEach((v, i) => v && (window.seen[i] ??= window.strata.controls.position)); if (Object.keys(window.seen).length < 4) requestAnimationFrame(f); }; f(); });
try {
  const p = await open();
  await wait(2500); // a page that has just loaded is still busy
  await shot(p, "whole");
  await watch(p); await press(p); await wait(4200);
  const enter = await state(p, "c.enter"), seen = await p.evaluate(() => window.seen), off = [3, 2, 1, 0].map((li, n) => seen[li] - enter[n]);
  check("from a stopped song every tube lights as its layer is heard", off.every((x) => x > -0.03 && x < 0.08), off.map((x) => Math.round(x * 1000) + " ms").join(", "));
  await shot(p, "open");
  await press(p); await wait(700); check("CLOSE locks the tubes again", await state(p, "!s.open && s.met && s.own.every((x) => !x)"));
  await watch(p); await press(p); await wait(4500);
  const beats = await state(p, "d.analysis.grid.beats"), late = Object.values(await p.evaluate(() => window.seen)).map((t) => Math.min(...beats.map((b) => Math.abs(b - t))));
  check("while it plays every tube lights on a beat", late.length === 4 && late.every((x) => x < 0.05), late.map((x) => Math.round(x * 1000) + " ms").join(", "));
  await press(p); await wait(500); await p.evaluate(() => window.strata.deck.get().playing && window.strata.controls.toggle()); await wait(300);
  await press(p); await wait(750); await p.evaluate(() => window.strata.deck.get().playing && window.strata.controls.toggle()); await wait(3000);
  check("stopped half way, all four are lit", await state(p, "s.own.every((x) => x)"));

  const g = await p.evaluate(() => { const b = document.querySelector(".glass-inner").getBoundingClientRect(), a = window.stage.a; return { x: b.left, y: b.top, w: b.width, h: b.height, m: a.m, aw: a.aw, my: a.map.y + a.map.h / 2 }; });
  await p.mouse.click(g.x + g.m + g.aw * 0.5, g.y + g.my); await wait(250);
  check("the map goes where it is pressed", Math.abs((await state(p, "c.position / d.total")) - 0.5) < 0.01);
  const before = await state(p, "c.position"); await p.mouse.move(g.x + g.w * 0.6, g.y + g.h * 0.5); await p.mouse.down(); await p.mouse.move(g.x + g.w * 0.35, g.y + g.h * 0.5, { steps: 8 }); await p.mouse.up(); await wait(250);
  const pulled = (await state(p, "c.position")) - before, want = (await state(p, "s.reach")) * 0.25;
  check("the song is pulled along like tape", Math.abs(pulled - want) < 0.1, `${pulled.toFixed(2)} of ${want.toFixed(2)} s`);
  await p.evaluate(() => window.strata.controls.mute("drums")); await wait(700); await shot(p, "muted"); await p.evaluate(() => window.strata.controls.mute("drums"));
  await p.evaluate(() => window.strata.controls.loopHere(4)); await wait(300); await shot(p, "loop"); await p.evaluate(() => window.strata.controls.setLoop(null));

  await p.evaluate(() => window.strata.deck.set({ drawer: true, tab: "stack" })); await wait(700);
  await p.evaluate(() => [...document.querySelectorAll(".stackpick .crate button")].find((b) => b.innerText.includes("New Mercedes")).click());
  await p.waitForFunction(() => document.querySelector(".stack") && !/Matching|Fetching/.test(document.querySelector(".tray").innerText), { timeout: 60000 });
  // the first clash
  await p.evaluate(() => { window.strata.deck.set({ drawer: false }); const b = [...document.querySelectorAll(".clashes button")][0]; b?.click(); if (!window.strata.deck.get().playing) window.strata.controls.toggle(); }); await wait(3500);
  await shot(p, "two"); check("two songs share the tubes", await state(p, "s.pair > 0.95"));
  check("the picture is quick", (await state(p, "s.cost")) < 8, (await state(p, "s.cost")).toFixed(1) + " ms a frame");
  await p.close();

  const q = await open(true); await press(q); await wait(300); await shot(q, "calm");
  check("reduced motion: no knock, no flash, no dimming, all layers at once", await state(q, "s.jolt < 0.01 && s.heat < 0.01 && s.flare.every((x) => x < 0.01) && document.querySelector('.dark').style.opacity < 0.01"));
  await wait(3000); check("and it ends with four lit tubes", await state(q, "s.own.every((x) => x)"));
} catch (e) { check("ran to the end", false, e.stack.slice(0, 400)); }
await browser.close(); process.exit(failed ? 1 : 0);
