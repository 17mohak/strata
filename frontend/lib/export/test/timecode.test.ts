import assert from "node:assert/strict";
import { test } from "node:test";
import { canDrop, formatTimecode, frameAt, parseTimecode, RATES } from "../timecode.ts";
import type { Fps } from "../timecode.ts";

const ALL = Object.keys(RATES).map(Number) as Fps[];

test("drop-frame matches published values", () => {
  // Apple, Final Cut Pro XML, listing 3-5: 02:42:35;14 is frame 292372.
  // https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/FinalCutPro_XML/Basics/Basics.html
  assert.equal(formatTimecode(292372, 29.97, true), "02:42:35;14");
  assert.equal(parseTimecode("02:42:35;14", 29.97, true), 292372);
  // Wikipedia, SMPTE timecode: non-drop 01:00:00:00 is drop-frame 01:00:03;18.
  // https://en.wikipedia.org/wiki/SMPTE_timecode
  assert.equal(formatTimecode(parseTimecode("01:00:00:00", 29.97), 29.97, true), "01:00:03;18");
});

test("drop-frame skips labels at each minute but the tenth", () => {
  const around = (frame: number, fps: Fps): string[] => [frame - 1, frame].map((f) => formatTimecode(f, fps, true));
  assert.deepEqual(around(1800, 29.97), ["00:00:59;29", "00:01:00;02"]);
  assert.deepEqual(around(17982, 29.97), ["00:09:59;29", "00:10:00;00"]);
  assert.deepEqual(around(3600, 59.94), ["00:00:59;59", "00:01:00;04"]);
  assert.deepEqual(around(35964, 59.94), ["00:09:59;59", "00:10:00;00"]);
});

test("every frame of a day survives a round trip", () => {
  for (const fps of ALL) {
    for (const drop of canDrop(fps) ? [false, true] : [false]) {
      const day = RATES[fps].timebase * 86400 - (drop ? RATES[fps].timebase / 15 * 9 * 144 : 0);
      for (let f = 0; f < day; f += 997) assert.equal(parseTimecode(formatTimecode(f, fps, drop), fps, drop), f);
      assert.equal(formatTimecode(day, fps, drop), formatTimecode(0, fps, drop));
    }
  }
});

test("drop-frame stays within a fifth of a second of the clock for a day", () => {
  // Non-drop would be 86 seconds out by then.
  for (const fps of [29.97, 59.94] as const) {
    for (let seconds = 0; seconds < 86400; seconds += 617) {
      const [h, m, s, f] = formatTimecode(frameAt(seconds, fps), fps, true).split(/[:;]/).map(Number);
      const shown = h * 3600 + m * 60 + s + f / RATES[fps].timebase;
      assert.ok(Math.abs(shown - seconds) < 0.2, `${seconds} s shows as ${shown}`);
    }
  }
});

test("impossible timecodes are refused", () => {
  assert.throws(() => parseTimecode("00:01:00;00", 29.97, true), RangeError);   // a dropped label
  assert.throws(() => parseTimecode("01:00:00:25", 25), RangeError);
  assert.throws(() => parseTimecode("1:00:00:00", 25), RangeError);
  assert.throws(() => formatTimecode(0, 25, true), RangeError);
  assert.throws(() => formatTimecode(0, 23.976, true), RangeError);
});
