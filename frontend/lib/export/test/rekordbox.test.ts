import assert from "node:assert/strict";
import { test } from "node:test";
import type { Grid } from "../../engine/types.ts";
import { barTime } from "../grid.ts";
import { memoryCues, rekordboxXml, tempoNodes } from "../rekordbox.ts";
import type { ExportSong } from "../types.ts";
import { AWKWARD, child, find, makeGrid, makeSong, parseXml } from "./support.ts";
import type { Shape, XmlNode } from "./support.ts";

const read = (...songs: ExportSong[]): XmlNode => parseXml(rekordboxXml(songs));
const number = (node: XmlNode, name: string): number => Number(node.attributes[name]);

/** Every downbeat before `end` that a reader would draw from the TEMPO nodes, counting on from each node to the next. */
function downbeatsFrom(track: XmlNode, beatsPerBar: number, end: number): number[] {
  const nodes = find(track, "TEMPO");
  return nodes.flatMap((node, i) => {
    const start = number(node, "Inizio"), period = 60 / number(node, "Bpm");
    const stop = (nodes[i + 1] ? number(nodes[i + 1], "Inizio") : end) - period / 2;
    const out: number[] = [];
    for (let k = 0; start + k * period < stop; k++) {
      if ((number(node, "Battito") - 1 + k) % beatsPerBar === 0) out.push(start + k * period);
    }
    return out;
  });
}

function assertDownbeats(grid: Grid, song: ExportSong, within: number): void {
  const last = grid.beats[grid.beats.length - 1];
  const drawn = downbeatsFrom(find(read(song), "TRACK")[0], grid.beatsPerBar, last + 60 / grid.bpm);
  const wanted = grid.downbeats.map((d) => grid.beats[d]);
  assert.equal(drawn.length, wanted.length, "number of downbeats");
  wanted.forEach((t, i) => assert.ok(Math.abs(drawn[i] - t) <= within, `bar ${i + 1}: ${drawn[i]} for ${t}`));
}

test("titles survive XML", () => {
  for (const title of [AWKWARD, "夜に駆ける", "🔥 fire 🎛️", "tab\there\nnew line", "bell\u0007 and half \ud83d pair"]) {
    const track = find(read(makeSong({}, { title, artist: title })), "TRACK")[0];
    assert.equal(track.attributes.Name, title.toWellFormed().replace("\u0007", ""));
  }
});

test("Location is a percent-encoded file URL", () => {
  const location = (filePath?: string): string => find(read(makeSong({}, { filePath })), "TRACK")[0].attributes.Location;
  assert.equal(location("C:/Music/song.wav"), "file://localhost/C:/Music/song.wav");
  assert.equal(location("C:\\My Music\\AC#DC & 100%.wav"), "file://localhost/C:/My%20Music/AC%23DC%20%26%20100%25.wav");
  assert.equal(location("D:/音楽/夜.wav"), "file://localhost/D:/%E9%9F%B3%E6%A5%BD/%E5%A4%9C.wav");
  assert.equal(location("/Users/dj/a b.wav"), "file://localhost/Users/dj/a%20b.wav");
  assert.equal(location(undefined), "file://localhost/song.wav");
  for (const path of ["C:/a b/#&%/ü/日本.wav", "C:/what?/it's (1)+.wav"]) {
    assert.equal(decodeURIComponent(location(path).slice("file://localhost/".length)), path);
  }
});

test("a steady grid is one TEMPO node when hundredths of a BPM can hold its tempo", () => {
  const shapes: Shape[] = [{}, { beatsPerBar: 3, bpm: 171.3 }, { pickup: 3, firstBeat: 0.012 }, { pickup: 1, beatsPerBar: 3 }, { bpm: 87.65, firstBeat: 1.9 }];
  for (const shape of shapes) {
    const song = makeSong(shape);
    assert.equal(find(read(song), "TEMPO").length, 1);
    assertDownbeats(song.analysis.grid, song, 0.001);
  }
});

test("a steady grid between hundredths starts again before the rounding shows", () => {
  for (const shape of [{ bpm: 83.4567, bars: 60 }, { bpm: 127.995 }, { bpm: 171.335, beatsPerBar: 3, pickup: 2 }] satisfies Shape[]) {
    const song = makeSong(shape);
    const nodes = find(read(song), "TEMPO");
    assert.ok(nodes.length > 1 && nodes.length < 12, `${nodes.length} nodes`);
    for (const node of nodes) assert.match(node.attributes.Bpm, /^\d+\.\d\d$/);
    assertDownbeats(song.analysis.grid, song, 0.0035);        // 3 ms, and Inizio is written in whole milliseconds
  }
});

test("scatter of a millisecond or two does not break up a steady grid", () => {
  const song = makeSong();
  song.analysis.grid.beats = song.analysis.grid.beats.map((t, i) => t + 0.002 * Math.sin(i * 7.3));
  assert.equal(find(read(song), "TEMPO").length, 1);
});

test("Battito counts the pickup, Metro follows the bar", () => {
  const [node] = find(read(makeSong({ pickup: 1, beatsPerBar: 3 })), "TEMPO");
  assert.equal(node.attributes.Battito, "3");
  assert.equal(node.attributes.Metro, "3/4");
  assert.equal(find(read(makeSong()), "TEMPO")[0].attributes.Battito, "1");
});

test("a grid that starts before zero moves on by whole beats", () => {
  const song = makeSong({ firstBeat: -0.02 });
  const [node] = find(read(song), "TEMPO");
  assert.equal(node.attributes.Inizio, (60 / 128 - 0.02).toFixed(3));
  assert.equal(node.attributes.Battito, "2");
});

test("a drifting grid gets as many nodes as the drift needs", () => {
  const drifting: Shape[] = [
    { drift: (i) => 1 + 0.03 * Math.sin(i / 40) },
    { drift: (i) => (i < 200 ? 1 : 1.04), pickup: 2 },
    { drift: (i) => 1 + 0.02 * Math.sin(i / 25), beatsPerBar: 3, firstBeat: 2.5 },
  ];
  for (const shape of drifting) {
    const song = makeSong(shape);
    const count = find(read(song), "TEMPO").length;
    assert.ok(count > 1 && count < song.analysis.grid.beats.length / 4, `${count} nodes`);
    assertDownbeats(song.analysis.grid, song, 0.0075);
  }
  assert.equal(tempoNodes(makeGrid({ drift: (i) => (i < 200 ? 1 : 1.04) })).length, 2);
});

test("a short bar restarts the count", () => {
  const grid = makeGrid({ bars: 16 });
  // Bar 9 loses two beats, so every later downbeat comes two beats early.
  grid.downbeats = grid.downbeats.map((d, bar) => (bar > 8 ? d - 2 : d));
  const song = makeSong({ bars: 16 });
  song.analysis.grid = grid;
  assert.equal(find(read(song), "TEMPO").length, 2);
  assertDownbeats({ ...grid, downbeats: [...grid.downbeats, 62] }, song, 0.002);
});

test("degenerate grids still give a node", () => {
  const grid = makeGrid({ bars: 1 });
  assert.deepEqual(tempoNodes({ ...grid, beats: [], downbeats: [] }), [{ time: 0, bpm: 128, beatInBar: 1 }]);
  assert.equal(tempoNodes({ ...grid, beats: [0.5], downbeats: [0] })[0].time, 0.5);
  assert.equal(tempoNodes({ ...grid, beats: [0.5, 1], downbeats: [] }).length, 1);
});

test("hot cues hold drops then vocal entries, memory cues hold sections", () => {
  const song = makeSong();
  const marks = find(read(song), "POSITION_MARK");
  const hot = marks.filter((m) => m.attributes.Num !== "-1");
  assert.deepEqual(hot.map((m) => [m.attributes.Num, m.attributes.Name]), [
    ["0", "DROP 1 · BAR 33"], ["1", "DROP 2 · BAR 89"], ["2", "VOCAL 1 · BAR 9"], ["3", "VOCAL 2 · BAR 67"],
  ]);
  const memory = marks.filter((m) => m.attributes.Num === "-1");
  assert.deepEqual(memory.map((m) => m.attributes.Name), [
    "INTRO · BAR 1", "VERSE 1 · BAR 9", "BUILD 1 · BAR 25", "DROP 1 · BAR 33", "BREAKDOWN · BAR 49",
    "VERSE 2 · BAR 65", "BUILD 2 · BAR 81", "DROP 2 · BAR 89", "OUTRO · BAR 113",
  ]);
  for (const m of marks) {
    const bar = Number(/BAR (\d+)$/.exec(m.attributes.Name)?.[1]) - 1;
    assert.ok(Math.abs(number(m, "Start") - barTime(song.analysis.grid, bar)) <= 0.0005);
    assert.equal(m.attributes.Type, "0");
  }
});

test("at most eight hot cues, drops kept before vocal entries", () => {
  const song = makeSong();
  const [vocal, drop] = song.analysis.events;
  song.analysis.events = Array.from({ length: 12 }, (_, i) => ({ ...(i % 2 ? drop : vocal), index: (i >> 1) + 1, bar: i, time: i }));
  const hot = find(read(song), "POSITION_MARK").filter((m) => m.attributes.Num !== "-1").map((m) => m.attributes.Name);
  assert.deepEqual(hot, ["DROP 1 · BAR 2", "DROP 2 · BAR 4", "DROP 3 · BAR 6", "DROP 4 · BAR 8", "DROP 5 · BAR 10",
    "DROP 6 · BAR 12", "VOCAL 1 · BAR 1", "VOCAL 2 · BAR 3"]);
});

test("at most ten memory cues, chosen by use", () => {
  const song = makeSong();
  const labels = ["intro", "verse", "build", "drop", "breakdown", "verse", "build", "drop", "breakdown", "verse", "bridge", "build", "drop", "outro"] as const;
  song.analysis.sections = labels.map((label, i) => ({ start: 0, end: 0, bar: i * 8, label, confidence: 1 }));
  const [vocal, drop] = song.analysis.events;
  song.analysis.events = [{ ...vocal, bar: 8, time: 1, index: 1 }, { ...drop, bar: 24, time: 2, index: 1 }, { ...drop, bar: 56, time: 3, index: 2 }];
  const memory = find(read(song), "POSITION_MARK").filter((m) => m.attributes.Num === "-1").map((m) => m.attributes.Name);
  // Left out: verse 1, drop 1 and drop 2, which have hot cues, and the outro as the last of the least useful.
  assert.deepEqual(memory, ["INTRO · BAR 1", "BUILD 1 · BAR 17", "BREAKDOWN 1 · BAR 33", "VERSE 2 · BAR 41", "BUILD 2 · BAR 49",
    "BREAKDOWN 2 · BAR 65", "VERSE 3 · BAR 73", "BRIDGE · BAR 81", "BUILD 3 · BAR 89", "DROP · BAR 97"]);
});

test("vocal entries without a hot cue slot become memory cues", () => {
  const song = makeSong();
  const [vocal] = song.analysis.events;
  song.analysis.events = Array.from({ length: 10 }, (_, i) => ({ ...vocal, index: i + 1, bar: 3 + i * 10, time: i }));
  const memory = memoryCues(song.analysis);
  assert.equal(memory.length, 10);
  assert.deepEqual(memory.filter((c) => c.kind === "vocal").map((c) => c.head), ["VOCAL 9", "VOCAL 10"]);
});

test("the first section cue waits for bar 1", () => {
  const song = makeSong({ firstBeat: 1.098 });
  song.analysis.sections[0].start = 0;
  const first = find(read(song), "POSITION_MARK").find((m) => m.attributes.Name.startsWith("INTRO"));
  assert.equal(first?.attributes.Start, "1.098");
});

test("a drop section never contradicts its drop event", () => {
  const song = makeSong();
  song.analysis.events = song.analysis.events.filter((e) => e.kind !== "drop" || e.index === 2);
  const names = find(read(song), "POSITION_MARK").map((m) => m.attributes.Name).filter((n) => n.startsWith("DROP"));
  assert.deepEqual(names, ["DROP 2 · BAR 89", "DROP · BAR 33", "DROP 2 · BAR 89"]);
});

test("collection and playlist refer to the same tracks", () => {
  const root = read(makeSong(), makeSong({ beatsPerBar: 3 }), makeSong({ bpm: 90 }));
  const tracks = child(root, "COLLECTION").children;
  assert.equal(child(root, "COLLECTION").attributes.Entries, "3");
  const [playlist] = find(child(root, "PLAYLISTS"), "NODE").filter((n) => n.attributes.Type === "1");
  assert.equal(playlist.attributes.Entries, "3");
  assert.deepEqual(playlist.children.map((t) => t.attributes.Key), tracks.map((t) => t.attributes.TrackID));
});
