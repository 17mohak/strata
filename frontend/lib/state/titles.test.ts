import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { countSong, report, setTitles, startTitles, titles } from "./titles.ts";

const real = { fetch: globalThis.fetch };
function browser({ host = "strata.mohak.codes", gpc = false, robot = false, saved = {} as Record<string, string> } = {}) {
  const sent: { url: string; init: RequestInit }[] = [];
  Object.defineProperty(globalThis, "location", { value: { hostname: host }, configurable: true });
  Object.defineProperty(globalThis, "navigator", { value: { globalPrivacyControl: gpc, webdriver: robot }, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => void (saved[k] = v) }, configurable: true });
  globalThis.fetch = (async (url: string, init: RequestInit) => (sent.push({ url, init }), new Response())) as typeof fetch;
  titles.set({ on: false });
  startTitles();
  return { sent, saved };
}
afterEach(() => void (globalThis.fetch = real.fetch));

test("what is sent holds the tags and nothing else", () => {
  assert.deepEqual(report({ title: " Plain Jane ", artist: "A$AP Ferg" }, true, 86.4, "4A"), { title: "Plain Jane", artist: "A$AP Ferg", worked: true, bpm: 86, camelot: "4A" });
  assert.deepEqual(report({ artist: "Someone" }, true, 120, "1A"), { worked: true });
  assert.deepEqual(report({ title: "x".repeat(500) }, false), { title: "x".repeat(160), artist: "", worked: false });
});
test("counts by default, without cookies or an account", () => {
  const { sent } = browser();
  countSong({ title: "One" }, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.credentials, "omit");
  assert.deepEqual(Object.keys(sent[0].init.headers!), ["Content-Type"]);
});
test("switched off, it stays off on the next visit", () => {
  const { sent, saved } = browser();
  setTitles(false);
  countSong({ title: "One" }, true);
  const next = browser({ saved });
  countSong({ title: "Two" }, true);
  assert.deepEqual([sent.length, next.sent.length, titles.get().on], [0, 0, false]);
});
test("a browser that asks not to share starts switched off, and its owner may still say yes", () => {
  const { sent } = browser({ gpc: true });
  countSong({ title: "One" }, true);
  setTitles(true);
  countSong({ title: "Two" }, true);
  assert.equal(sent.length, 1);
});
test("counts on the public site only, and never a robot", () => {
  for (const b of [browser({ host: "localhost" }), browser({ robot: true })]) {
    countSong({ title: "One" }, true);
    assert.equal(b.sent.length, 0);
  }
});
