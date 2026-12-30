import assert from "node:assert/strict";
import { test } from "node:test";
import { GUEST, type FromDeck, type ToDeck } from "./protocol.ts";

const RATE = 44100, N = RATE * 12;
type Processor = { port: { onmessage: (e: { data: ToDeck }) => void }; process: (i: never[], o: Float32Array[][]) => boolean };
const said: FromDeck[] = [];
let Made!: new () => Processor;
Object.assign(globalThis, { sampleRate: RATE, AudioWorkletProcessor: class { port = { onmessage: null, postMessage: (m: FromDeck) => void said.push(m) }; }, registerProcessor: (_: string, c: typeof Made) => (Made = c) });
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
test("levels change by themselves when the music reaches them", () => {
  const d = deck();
  d.tell({ type: "seek", frame: 2 * RATE });
  d.tell({ type: "play", on: true });
  d.tell({ type: "due", enter: [{ slot: 0, at: 3 * RATE, value: 0 }, { slot: 1, at: 4 * RATE, value: 0 }] });
  const x = d.play(3), full = tone(at(x, 0.2, 0.9), 0);
  assert.ok(full > 0.1);
  assert.ok(tone(at(x, 1.1, 1.9), 0) < full * 0.02);
  assert.ok(Math.abs(tone(at(x, 1.1, 1.9), 1) - full) < full * 0.02, "the other one is not due yet");
  assert.ok(tone(at(x, 2.1, 2.9), 1) < full * 0.02);
  // the change itself: the last peak of the tone in full, then nothing within a few thousandths of a second
  assert.ok(Math.abs(tone(at(x, 0.95, 0.99), 0) - full) < full * 0.05);
  assert.ok(tone(at(x, 1.03, 1.07), 0) < full * 0.05);
});
test("a jump settles the levels that were due", () => {
  const d = deck();
  d.tell({ type: "seek", frame: 2 * RATE });
  d.tell({ type: "play", on: true });
  d.tell({ type: "due", enter: [{ slot: 0, at: 8 * RATE, value: 0 }] });
  d.play(0.5);
  d.tell({ type: "seek", frame: 4 * RATE });
  assert.ok(tone(at(d.play(1), 0.2, 0.9), 0) < 0.003);
});
test("a second song that begins later is read back in its place", () => {
  const d = deck(), x = Int16Array.from({ length: 1000 }, (_, i) => i + 1);
  d.tell({ type: "audio", slot: GUEST, at: 5000, left: x, right: x.slice(), room: [5000, 1000] });
  d.tell({ type: "read", id: 7, slot: GUEST, from: 4900, to: 5100 });
  const got = said.findLast((m) => m.type === "audio")!;
  assert.deepEqual([got.id, got.left.length, got.left[99], got.left[100], got.left[199]], [7, 200, 0, 1, 100]);
});
test("a second song in shared memory is heard as it is filled, wherever the one before it began", () => {
  const d = deck(), fill = (from: number, frames: number) => {
    const x = new Int16Array(new SharedArrayBuffer(2 * frames));
    d.tell({ type: "clear", slots: [GUEST] });
    d.tell({ type: "audio", slot: GUEST, at: from, left: x, right: x, room: [from, frames] });
    return x;
  };
  const read = (from: number, to: number) => {
    d.tell({ type: "read", id: 1, slot: GUEST, from, to });
    return [...said.findLast((m) => m.type === "audio")!.left];
  };
  fill(5000, 100).fill(7);
  assert.deepEqual(read(4999, 5002), [0, 7, 7]);
  const x = fill(0, N);
  assert.deepEqual(read(0, 3), [0, 0, 0]);
  x.set([1, 2, 3]);
  assert.deepEqual(read(0, 3), [1, 2, 3]);
});

/** A deck with a hum of the first song, and a second one whose every sample says where in it we are. */
function pair(room: [number, number]) {
  const d = new Made(), tell = (data: ToDeck) => d.port.onmessage({ data }), ramp = Int16Array.from({ length: room[1] }, (_, i) => i / 32), hum = Int16Array.from({ length: N }, (_, i) => 3000 * Math.sin((2 * Math.PI * 100 * i) / RATE));
  tell({ type: "load", frames: N });
  tell({ type: "audio", slot: 0, at: 0, left: hum, right: hum.slice() });
  tell({ type: "audio", slot: GUEST, at: room[0], left: ramp, right: ramp.slice(), room });
  tell({ type: "master", value: 1 });
  const play = (blocks: number) => {
    const out = new Float32Array(blocks * 128), r = new Float32Array(128);
    for (let i = 0; i < blocks; i++) d.process([], [[out.subarray(i * 128, (i + 1) * 128), r]]);
    return out;
  };
  return { tell, play };
}
/** the limiter gives everything back one block later */
const LATE = 128, UNIT = 1.5 / 32768;

test("the second song moves on the clock at the very frame, and from before the first one's start", () => {
  const { tell, play } = pair([-RATE, 8 * RATE]);
  tell({ type: "gain", slot: GUEST, value: 1, ms: 1 });
  play(60);
  tell({ type: "play", on: true });
  tell({ type: "seek", frame: 2 * RATE });
  tell({ type: "shift", frames: RATE / 2, at: 2 * RATE + 5000 });
  const x = play(80), where = (i: number) => Math.round((x[i + LATE] / UNIT) * 32);
  for (const i of [600, 3000, 4990]) assert.ok(Math.abs(where(i) - (3 * RATE + i)) < 64, `at ${i}: ${where(i)}`);
  for (const i of [5000 + 256, 7000, 9000]) assert.ok(Math.abs(where(i) - (3 * RATE + i - RATE / 2)) < 64, `at ${i}: ${where(i)}`);
});
test("the first song does not notice", () => {
  const sound = (moved: boolean) => {
    const { tell, play } = pair([0, 8 * RATE]);
    tell({ type: "gain", slot: 0, value: 1, ms: 1 });
    tell({ type: "play", on: true });
    play(100);
    if (moved) tell({ type: "shift", frames: 12345, at: null });
    return play(40);
  };
  const a = sound(false), b = sound(true);
  assert.ok(a.some((v) => Math.abs(v) > 0.05));
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6));
});
test("a move that waits is made when a jump goes past its place", () => {
  const { tell, play } = pair([0, 8 * RATE]);
  tell({ type: "gain", slot: GUEST, value: 1, ms: 1 });
  play(60);
  tell({ type: "play", on: true });
  tell({ type: "shift", frames: 1000, at: 3 * RATE });
  tell({ type: "seek", frame: 4 * RATE });
  const x = play(20);
  assert.ok(Math.abs((x[1000 + LATE] / UNIT) * 32 - 4 * RATE) < 64);
});
