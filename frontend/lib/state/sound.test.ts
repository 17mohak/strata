import assert from "node:assert/strict";
import { test } from "node:test";
import { STEMS } from "../engine/types.ts";
import { pack } from "./parcel.ts";
import { play } from "./sound.ts";

const FRAMES = 4410;
const every = <T>(f: () => T) => Object.fromEntries(STEMS.map((s) => [s, f()])) as Record<(typeof STEMS)[number], T>;
const parcel = () => pack({ frames: FRAMES, relief: { rate: 5, columns: 1, bands: 1, level: every(() => new Float32Array(1)), bandLevel: every(() => new Uint8Array(1)) }, layers: every(() => new Uint8Array(2000)) }).arrayBuffer();
/** A browser whose decoder gives these samples for every layer, a few more than were stored. */
const browser = (value: (layer: number) => number) => {
  let layer = 0;
  return { sampleRate: 44100, decodeAudioData: async () => { const x = new Float32Array(FRAMES + 7).fill(value(layer++)); return { numberOfChannels: 2, getChannelData: () => x }; } } as unknown as BaseAudioContext;
};
const open = async (ctx: BaseAudioContext) => {
  const got: [string, number, number][] = [];
  await play(await parcel(), ctx, { progress() {}, start() {}, layer: (s, [l]) => got.push([s, l.length, l[9]]) }, new AbortController().signal);
  return got;
};

test("four layers arrive at their length and as loud as they were stored", async () => {
  assert.deepEqual(await open(browser(() => 0.25)), STEMS.map((s) => [s, FRAMES, 8192]));
});
test("a song without a voice has one silent layer, and that is fine", async () => {
  assert.deepEqual((await open(browser((k) => (k === 3 ? 0 : 0.25)))).map(([, , v]) => v), [8192, 8192, 8192, 0]);
});
test("a song that a browser turns into silence is said to have failed", async () => {
  await assert.rejects(open(browser(() => 0)), /silence/);
});
