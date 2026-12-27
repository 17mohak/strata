/** Does the device fit? node harness/sizes.mjs: looks for controls that overlap, leave their plate, or get too small, at common window sizes. */
import fs from "node:fs";
import puppeteer from "puppeteer-core";
const url = process.argv.find((a) => a.startsWith("--url="))?.slice(6) ?? "http://localhost:3001";
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"] });
fs.mkdirSync("work/sizes", { recursive: true });
let bad = 0;
const p = await browser.newPage();
for (const [w, h] of [[1280, 600], [1280, 720], [1366, 650], [1440, 789], [1536, 730], [1600, 860], [1728, 990], [1920, 950], [1920, 1080], [2560, 1080], [2560, 1300], [1024, 768], [820, 1180], [844, 390], [390, 844], [360, 640]]) {
  await p.setViewport({ width: w, height: h, isMobile: Math.min(w, h) < 500, hasTouch: Math.min(w, h) < 500 });
  await p.goto(`${url}/?fps`);
  await p.waitForFunction(() => window.strata?.deck.get().analysis, { timeout: 60000 });
  await p.evaluate(() => window.strata.controls.crack());
  await new Promise((r) => setTimeout(r, 3600));
  const found = await p.evaluate(() => {
    const out = [], box = (e) => e.getBoundingClientRect(), name = (e) => (e.getAttribute("aria-label") || e.innerText || e.className).toString().replace(/\s+/g, " ").slice(0, 24);
    const all = [...document.querySelectorAll(".key, .fader, .toggle, .slide, .knob, .banks button, .strip h2, .flatkey, .lcd")].filter((e) => box(e).width);
    for (const e of all) {
      const b = box(e), plate = e.closest(".plate") ?? e.closest(".chassis"), q = box(plate);
      if (b.left < q.left - 1 || b.right > q.right + 1 || b.top < q.top - 2 || b.bottom > q.bottom + 2) out.push(`${name(e)} leaves its plate`);
      for (const f of all) if (f !== e && !e.contains(f) && !f.contains(e) && all.indexOf(f) > all.indexOf(e)) {
        const c = box(f), x = Math.min(b.right, c.right) - Math.max(b.left, c.left), y = Math.min(b.bottom, c.bottom) - Math.max(b.top, c.top);
        if (x > 1.5 && y > 1.5) out.push(`${name(e)} over ${name(f)}`);
      }
    }
    if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight) out.push("page scrolls");
    const h2 = document.querySelector(".strip h2, .solos b"), small = document.querySelector(".key-s, .solos .key");
    return { out, label: h2 ? getComputedStyle(h2).fontSize : "", key: small ? Math.round(box(small).width) + "x" + Math.round(box(small).height) : "" };
  });
  bad += found.out.length;
  console.log(`${w}x${h}`.padEnd(10), `labels ${found.label}, small keys ${found.key}`, found.out.length ? "PROBLEMS: " + found.out.slice(0, 4).join("; ") : "fits");
  await p.screenshot({ path: `work/sizes/${w}x${h}.jpg`, type: "jpeg", quality: 80 });
}
await browser.close();
process.exit(bad ? 1 : 0);
