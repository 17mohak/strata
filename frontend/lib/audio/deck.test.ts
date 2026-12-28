import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToDeck } from "./protocol.ts";

const RATE = 44100, N = RATE * 12;
type Processor = { port: { onmessage: (e: { data: ToDeck }) => void }; process: (i: never[], o: Float32Array[][]) => boolean };
let Made!: new () => Processor;
Object.assign(globalThis, { sampleRate: RATE, AudioWorkletProcessor: class { port = { onmessage: null, postMessage() {} }; }, registerProcessor: (_: string, c: typeof Made) => (Made = c) });
await import("./deck.worklet.ts");

/** Four layers, each a tone of its own, on a deck that stands still. */
function deck() {
  const d = new Made(), tell = (data: ToDeck) => d.port.onmessage({ data });
  tell({ type: "load", frames: N });
  for (let k = 0; k < 4; k++) {
    const x = Int16Array.from({ length: N }, (_, i) => 3000 * Math.sin((2 * Math.PI * (300 + 400 * k) * i) / RATE));
    tell({ type: "audio", slot: k, at: 0, left: x, right: x.slice() });
    tell({ type: "gain", slot: k, value: 1, ms: 5 });
  }
  tell({ type: "master", value: 1 });
  const play = (seconds: number) => {
    const n = Math.floor((seconds * RATE) / 128), out = new Float32Array(n * 128), r = new Float32Array(128);
    for (let i = 0; i < n; i++) d.process([], [[out.subarray(i * 128, (i + 1) * 128), r]]);
    return out;
  };
  play(0.5);
  return { tell, play };
}
/** strength of layer k's tone in a stretch of sound */
const tone = (x: Float32Array, k: number) => {
  let a = 0, b = 0;
  const w = (2 * Math.PI * (300 + 400 * k)) / RATE;
  for (let i = 0; i < x.length; i++) {
    a += x[i] * Math.cos(w * i);
    b += x[i] * Math.sin(w * i);
  }
  return (2 * Math.hypot(a, b)) / x.length;
};
const at = (x: Float32Array, from: number, to: number) => x.subarray(Math.round(from * RATE), Math.round(to * RATE));
const split = (d: ReturnType<typeof deck>) => d.tell({ type: "split", from: 4 * RATE, to: 5 * RATE, brake: 0.4 * RATE, thud: 0, enter: [0, 1, 2, 3].map((k) => ({ slot: k, at: (5 + k * 0.5) * RATE, value: 1 })) });

test("after a split the layers come in one by one, and the song plays on", () => {
  const d = deck();
  split(d);
  const x = d.play(5), full = tone(at(x, 4, 4.4), 0);
  assert.ok(full > 0.1);
  for (let k = 0; k < 4; k++) {
    const enters = 0.4 + k * 0.5;
    if (k) assert.ok(tone(at(x, enters - 0.35, enters - 0.02), k) < full * 0.03, `layer ${k} is silent before its beat`);
    assert.ok(Math.abs(tone(at(x, enters + 0.03, enters + 0.4), k) - full) < full * 0.05, `layer ${k} is fully there after it`);
    assert.ok(Math.abs(tone(at(x, 4, 4.9), k) - full) < full * 0.02, `layer ${k} stays`);
  }
});
test("nothing in it clicks", () => {
  const d = deck();
  split(d);
  const x = d.play(4);
  let jump = 0;
  for (let i = 1; i < x.length; i++) jump = Math.max(jump, Math.abs(x[i] - x[i - 1]));
  // four tones at full strength move this much from one sample to the next by themselves
  const own = [0, 1, 2, 3].reduce((n, k) => n + (3000 / 32768) * 1.5 * ((2 * Math.PI * (300 + 400 * k)) / RATE), 0);
  assert.ok(jump < own * 1.25, `${jump} against ${own}`);
});
test("a jump during the build brings every layer in", () => {
  const d = deck();
  split(d);
  d.play(0.6);
  d.tell({ type: "seek", frame: 2 * RATE });
  const x = d.play(1);
  for (let k = 0; k < 4; k++) assert.ok(tone(at(x, 0.2, 0.9), k) > 0.1);
});
test("pause during the wind-down stops it", () => {
  const d = deck();
  split(d);
  d.play(0.1);
  d.tell({ type: "play", on: false });
  assert.ok(at(d.play(1), 0.4, 0.9).every((v) => Math.abs(v) < 1e-4));
});
