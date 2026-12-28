import assert from "node:assert/strict";
import { test } from "node:test";
import { STEMS, type Relief, type Stem } from "../engine/types.ts";
import { pack, unpack, type Parcel } from "./parcel.ts";

const each = <T,>(f: (k: number) => T) => Object.fromEntries(STEMS.map((s, k) => [s, f(k)])) as Record<Stem, T>;
const song: Parcel = {
  frames: 12345,
  relief: { rate: 43, columns: 3, bands: 2, level: each((k) => Float32Array.of(k, 0.5, 1)), bandLevel: each((k) => Uint8Array.of(k, 1, 2, 3, 4, 5)) } satisfies Relief,
  layers: each((k) => new Uint8Array(100 + k).fill(k + 1)),
};

test("a song comes out of its file as it went in", async () => {
  assert.deepEqual(unpack(await pack(song).arrayBuffer()), song);
});
test("a cut off or foreign file is refused", async () => {
  const whole = await pack(song).arrayBuffer();
  assert.throws(() => unpack(whole.slice(0, -1)), /damaged/);
  assert.throws(() => unpack(new ArrayBuffer(64)), /not a stored song/);
  assert.throws(() => unpack(new ArrayBuffer(2)), /not a stored song/);
});
