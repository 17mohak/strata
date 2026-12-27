import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeShare, encodeShare } from "../shareLink.ts";
import type { SharedSong } from "../shareLink.ts";
import { AWKWARD, join, makeSong } from "./support.ts";
import type { Shape } from "./support.ts";

function shared(shape: Shape = {}, title = "Song"): SharedSong {
  const { analysis: { relief, ...analysis }, artist } = makeSong(shape);
  assert.ok(relief);
  return { title, artist, analysis };
}

async function squeeze(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const packed = Buffer.from(await new Response(stream).arrayBuffer());
  return `1.${packed.toString("base64url")}`;
}
const pack = (value: unknown): Promise<string> => squeeze(new TextEncoder().encode(JSON.stringify(value)));

async function inflate(link: string): Promise<unknown[]> {
  const stream = new Blob([Buffer.from(link.slice(2), "base64url")]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return await new Response(stream).json() as unknown[];
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 0.0005 + 1e-9;

test("an analysis comes back within a millisecond", async () => {
  for (const shape of [{}, { beatsPerBar: 3 as const, pickup: 2 }, { drift: (i: number) => 1 + 0.02 * Math.sin(i / 30) }, { bars: 1 }]) {
    const song = shared(shape, AWKWARD + " 夜 🔥");
    const back = await decodeShare(`#${await encodeShare(song)}`);
    assert.ok(back);
    assert.equal(back.title, song.title);
    const { analysis: a } = song, { analysis: b } = back;
    assert.ok(!("relief" in b));
    assert.equal(b.grid.beats.length, a.grid.beats.length);
    assert.ok(a.grid.beats.every((t, i) => near(t, b.grid.beats[i])));
    assert.deepEqual(b.grid.downbeats, a.grid.downbeats);
    assert.deepEqual(b.key, a.key);
    assert.deepEqual(b.style, a.style);
    assert.deepEqual(b.sections.map((s) => [s.label, s.bar]), a.sections.map((s) => [s.label, s.bar]));
    assert.deepEqual(b.events.map((e) => ({ ...e, time: 0 })), a.events.map((e) => ({ ...e, time: 0 })));
    assert.ok(a.events.every((e, i) => near(e.time, b.events[i].time)));
    assert.ok(a.chords.every((c, i) => near(c.start, b.chords[i].start) && near(c.end, b.chords[i].end) && c.label === b.chords[i].label));
  }
});

test("a four-minute song stays under 8 KB", async (t) => {
  let seed = 1;
  const random = (): number => (seed = seed * 16807 % 2147483647) / 2147483647;
  // Harder than a real song: beats jittered at random by several milliseconds, two chords a bar, nothing repeats.
  const busy = shared({ bpm: 128, bars: 128, drift: () => 1 + (random() - 0.5) * 0.03 });
  const { beats } = busy.analysis.grid;
  const roots = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"], kinds = ["", "m", "7", "m7", "maj7", "sus4"];
  busy.analysis.chords = Array.from({ length: 255 }, (_, i) => ({
    start: beats[i * 2], end: beats[i * 2 + 2], confidence: random(),
    label: roots[Math.floor(random() * 12)] + kinds[Math.floor(random() * 6)],
  }));
  for (const [name, song] of [["steady", shared({ bars: 128 })], ["busy", busy]] as const) {
    const { grid, chords, duration } = song.analysis;
    const { length } = await encodeShare(song);
    t.diagnostic(`${name}: ${length} characters for ${Math.round(duration)} s, ${grid.beats.length} beats, ${chords.length} chords`);
    assert.ok(length < 8192);
  }
});

test("a contract breach is an error for the sender, not a dead link", async () => {
  const song = shared();
  song.analysis.grid.beatsPerBar = 7;
  await assert.rejects(encodeShare(song), RangeError);
});

test("garbage gives null", async () => {
  const good = await encodeShare(shared());
  const cases = ["", "#", "1.", "2." + good.slice(2), good.slice(0, -20), "1.****", "1." + "A".repeat(70_000),
    await pack(null), await pack({}), await pack([]), await squeeze(new TextEncoder().encode("[1,")), await squeeze(Uint8Array.of(0xff, 0xfe))];
  for (const link of cases) assert.equal(await decodeShare(link), null, link.slice(0, 40));
  assert.equal(await decodeShare(undefined as unknown as string), null);
});

test("a small link cannot unpack into something huge", async () => {
  const bomb = await squeeze(join([new TextEncoder().encode("["), new Uint8Array(30_000_000).fill(32), new TextEncoder().encode("]")]));
  assert.ok(bomb.length < 64_000, `${bomb.length}`);
  assert.equal(await decodeShare(bomb), null);
});

test("no single altered field gets a bad value through", async () => {
  const base = await inflate(await encodeShare(shared({ bars: 40 })));
  const poison = [null, true, "x", "<img src=x onerror=alert(1)>", -1e12, 1e12, 0.5, [], {}, [[]], "\u0000", { __proto__: null, length: 5 }];
  let tried = 0, refused = 0;
  const sweep = async (node: unknown[]): Promise<void> => {
    // The first entries of each list stand for the rest.
    for (let i = 0; i < Math.min(node.length, 12); i++) {
      const kept = node[i];
      for (const bad of poison) {
        node[i] = bad;
        const result = await decodeShare(await pack(base));
        tried++;
        if (result) assertClean(result); else refused++;
      }
      node[i] = kept;
      if (Array.isArray(kept)) await sweep(kept);
    }
  };
  await sweep(base);
  assert.ok(tried > 1500 && refused > tried * 0.9, `${refused} of ${tried}`);
});

/** What the rest of the app relies on: finite numbers, rising beats, indexes that exist. */
function assertClean({ title, artist, analysis: a }: SharedSong): void {
  const walk = (v: unknown): void => {
    if (typeof v === "number") assert.ok(Number.isFinite(v));
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(a);
  assert.ok(title.length <= 400 && artist.length <= 400);
  assert.ok(a.grid.beats.every((t, i, all) => i === 0 || t > all[i - 1]));
  assert.ok(a.grid.downbeats.every((d) => d in a.grid.beats));
  assert.ok([a.key.name, a.key.runnerUp.name, ...a.chords.map((c) => c.label)].every((s) => !/[<>"&]/.test(s)));
}

test("random damage never throws", async () => {
  const good = await encodeShare(shared({ bars: 24 }));
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let seed = 7;
  const random = (n: number): number => (seed = seed * 16807 % 2147483647) % n;
  for (let i = 0; i < 400; i++) {
    const at = 2 + random(good.length - 2);
    const result = await decodeShare(good.slice(0, at) + letters[random(64)] + good.slice(at + 1));
    if (result) assertClean(result);
  }
});
