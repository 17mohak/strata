import assert from "node:assert/strict";
import { test } from "node:test";
import { inApp } from "./google.ts";
import { asStored } from "./sound.ts";
import { fromPcm, toPcm } from "../audio/protocol.ts";

test("browsers inside other apps, where Google refuses to sign anyone in", () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)", android = "Mozilla/5.0 (Linux; Android 16; Pixel 10";
  for (const agent of [`${iphone} Mobile/15E148 Instagram 412.0.0`, `${iphone} Mobile/15E148 [LinkedInApp]/9.31`, `${iphone} Mobile/15E148`, `${android}; wv) AppleWebKit/537.36 Version/4.0 Chrome/143.0 Mobile Safari/537.36`]) assert.equal(inApp(agent), true, agent);
  assert.equal(inApp(`${iphone} Mobile/15E148`, true), false, "opened from the home screen");
  for (const agent of [`${iphone} Version/26.2 Mobile/15E148 Safari/604.1`, `${iphone} CriOS/143.0 Mobile/15E148 Safari/604.1`, `${android}) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36`,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15"]) assert.equal(inApp(agent), false, agent);
});

test("a song that travels through a parcel comes back as loud as it was", () => {
  // The deck stores a layer with room above it, the parcel carries those numbers as they are, and decoding turns them into -1..1.
  const heard = Float32Array.of(0, 0.5, -0.5, 1.2, -1.4), kept = toPcm(heard), arrived = Float32Array.from(kept, (v) => v / 32768);
  assert.deepEqual(asStored(arrived), kept);
  fromPcm(asStored(arrived)).forEach((v, i) => assert.ok(Math.abs(v - heard[i]) < 1e-3));
  assert.deepEqual(asStored(Float32Array.of(2, -2)), Int16Array.of(32767, -32768));
});
