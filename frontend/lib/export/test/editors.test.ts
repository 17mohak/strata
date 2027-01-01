import assert from "node:assert/strict";
import { test } from "node:test";
import { fcp7Xml } from "../fcpxml7.ts";
import { resolveEdl } from "../resolveEdl.ts";
import { parseTimecode, RATES } from "../timecode.ts";
import type { Fps } from "../timecode.ts";
import { AWKWARD, child, find, makeSong, parseXml } from "./support.ts";

const ALL = Object.keys(RATES).map(Number) as Fps[];
const EXACT: Record<Fps, number> = {
  23.976: 24000 / 1001, 24: 24, 25: 25, 29.97: 30000 / 1001, 30: 30, 50: 50, 59.94: 60000 / 1001, 60: 60,
};

test("Final Cut XML is well formed and names the rate as Apple's table does", () => {
  for (const fps of ALL) {
    const root = parseXml(fcp7Xml(makeSong({}, { title: AWKWARD, artist: "夜 🔥", fileName: "a&b.wav" }), { fps }));
    const sequence = child(root, "sequence");
    assert.equal(root.attributes.version, "5");
    assert.equal(child(sequence, "name").text, `夜 🔥 - ${AWKWARD}`);
    for (const rate of find(root, "rate")) {
      assert.equal(child(rate, "timebase").text, String(Math.round(EXACT[fps])));
      assert.equal(child(rate, "ntsc").text, Number.isInteger(EXACT[fps]) ? "FALSE" : "TRUE");
    }
  }
});

test("markers sit within half a frame of their time at every rate, in an hour-long set too", () => {
  const song = makeSong({ bpm: 125.37, bars: 1900, firstBeat: 0.31 });
  const { sections, grid } = song.analysis;
  song.analysis.sections = Array.from({ length: 118 }, (_, i) => ({ ...sections[0], bar: i * 16, start: grid.beats[i * 64] }));
  song.analysis.events = [];
  for (const fps of ALL) {
    const markers = find(parseXml(fcp7Xml(song, { fps })), "marker");
    assert.equal(markers.length, 118);
    markers.forEach((m, i) => {
      const seconds = Number(child(m, "in").text) / EXACT[fps];
      assert.ok(Math.abs(seconds - song.analysis.sections[i].start) <= 0.5 / EXACT[fps] + 1e-9);
      assert.equal(child(m, "name").text.split(" · ")[1], `BAR ${i * 16 + 1}`);
    });
  }
});

test("the clip is linked stereo and lies inside the file", () => {
  const song = makeSong({}, { filePath: "C:/Music/a b#.wav" });
  const root = parseXml(fcp7Xml(song, { fps: 29.97 }));
  const clips = find(root, "clipitem");
  assert.deepEqual(clips.map((c) => child(child(c, "sourcetrack"), "trackindex").text), ["1", "2"]);
  for (const clip of clips) {
    assert.deepEqual(find(clip, "linkclipref").map((l) => l.text), ["clipitem-1", "clipitem-2"]);
    assert.ok(Number(child(clip, "out").text) / EXACT[29.97] <= song.analysis.duration);
  }
  assert.equal(find(root, "pathurl")[0].text, "file://localhost/C:/Music/a%20b%23.wav");
  assert.equal(find(parseXml(fcp7Xml(makeSong({}, { filePath: undefined }), { fps: 25 })), "pathurl").length, 0);
});

test("cues on one frame become one marker", () => {
  const names = find(parseXml(fcp7Xml(makeSong(), { fps: 25 })), "marker").map((m) => child(m, "name").text);
  assert.deepEqual(names.slice(0, 4), ["INTRO · BAR 1", "VOCAL 1 · VERSE 1 · BAR 9", "BUILD 1 · BAR 25", "DROP 1 · MAIN 1 · BAR 33"]);
  assert.equal(new Set(names).size, names.length);
});

test("Resolve EDL has the header, event and comment lines of the published sample", () => {
  const lines = resolveEdl(makeSong({ firstBeat: 0 }, { title: AWKWARD }), { fps: 25 }).split("\n");
  assert.deepEqual(lines.slice(0, 6), [
    'TITLE: Artist - AC/DC & "Friends" <live>',
    "FCM: NON-DROP FRAME",
    "",
    "001  001      V     C        01:00:00:00 01:00:00:01 01:00:00:00 01:00:00:01",
    " |C:ResolveColorBlue |M:INTRO - BAR 1 |D:1",
    "",
  ]);
  // Bar 33 at 128 BPM is 60 s in.
  const drop = lines.indexOf(" |C:ResolveColorCyan |M:DROP 1 - MAIN 1 - BAR 33 |D:1");
  assert.match(lines[drop - 1], /^004 .* 01:01:00:00 01:01:00:01 01:01:00:00 01:01:00:01$/);
});

test("EDL times decode to the marker time at every rate and start", () => {
  const song = makeSong({ bpm: 91.7 });
  const times = song.analysis.sections.map((s) => s.start);
  for (const fps of ALL) {
    for (const startTimecode of ["01:00:00:00", "00:00:00:00", "10:59:50:10"]) {
      const edl = resolveEdl(song, { fps, startTimecode });
      const drop = edl.includes("FCM: DROP FRAME");
      assert.equal(drop, fps === 29.97 || fps === 59.94);
      const origin = parseTimecode(startTimecode, fps, drop);
      const seconds = [...edl.matchAll(/ C {8}(\S+)/g)].map((m) => (parseTimecode(m[1], fps, drop) - origin) / EXACT[fps]);
      for (const t of times) assert.ok(seconds.some((s) => Math.abs(s - t) <= 0.5 / EXACT[fps] + 1e-9), `${t} at ${fps}`);
    }
  }
});

test("the EDL is plain ASCII whatever the title", () => {
  for (const title of ["夜に駆ける", "Beyoncé | 🔥", "\u0000"]) {
    const edl = resolveEdl(makeSong({}, { title, artist: "" }), { fps: 24 });
    assert.match(edl, /^[\n\x20-\x7e]+$/);
    assert.match(edl, /^TITLE: \S/);
  }
});

test("dropFrame can be switched off where it applies and not on where it does not", () => {
  assert.match(resolveEdl(makeSong(), { fps: 29.97, dropFrame: false }), /FCM: NON-DROP FRAME/);
  assert.throws(() => resolveEdl(makeSong(), { fps: 25, dropFrame: true }), RangeError);
});
