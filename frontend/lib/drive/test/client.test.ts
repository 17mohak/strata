import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createDrive, DriveError, kindOf, safeFile, safeName, type DriveCode } from "../client.ts";
import { FakeDrive } from "./world.ts";

/** These tests hold the client to Google's documents. They cannot show that Google agrees. */
let world: FakeDrive, waits: number[], key: string, renewed: (string | undefined)[];
beforeEach(() => { [world, waits, key, renewed] = [new FakeDrive(), [], "t1", []]; });
const drive = () => createDrive({
  fetch: world.fetch, wait: async (s) => void waits.push(s),
  token: async (stale) => {
    renewed.push(stale);
    if (stale) key = "t2";
    return key;
  },
});
const code = (wanted: DriveCode) => (e: unknown) => e instanceof DriveError && e.code === wanted;
const SONG = "a".repeat(32), bytes = (n: number) => new Blob([Uint8Array.from({ length: n }, (_, i) => i * 7)]);
const about = (folder: string, role: "split" | "original" = "split") => ({ name: `x.${role}`, folder, song: SONG, role, kind: "application/octet-stream" });

async function folder() {
  const d = drive(), f = await d.makeFolder(await d.makeRoot(), SONG, "Ada: a/b");
  world.calls = [];
  return f;
}

test("both files of a song, found again by their tags", async () => {
  const d = drive(), root = await d.makeRoot(), f = await d.makeFolder(root, SONG, "Ada - One/Two?");
  const split = await d.upload(bytes(1000), { ...about(f), name: "One.strata" }), original = await d.upload(bytes(300), { ...about(f, "original"), name: "One.mp3" });
  assert.deepEqual(world.names(), ["Strata", "Strata/Ada - One Two", "Strata/Ada - One Two/One.mp3", "Strata/Ada - One Two/One.strata"]);
  for (const t of world.things.values()) t.name = "renamed";
  assert.deepEqual(await d.look(), { root, songs: { [SONG]: { folder: f, split, original } } });
  assert.deepEqual([split.size, original.size], [1000, 300]);
  assert.deepEqual(new Uint8Array(await (await d.fetchFile(split.file)).arrayBuffer()), new Uint8Array(await bytes(1000).arrayBuffer()));
  await d.bin(split.file);
  await d.bin(split.file);
  await d.bin("never there");
  assert.deepEqual((await d.look()).songs[SONG], { folder: f, original });
  assert.equal(world.things.get(split.file)!.trashed, true, "in the bin, not deleted");
});

test("a list of several pages, and two copies", async () => {
  const d = drive(), f = await folder();
  const first = await d.upload(bytes(10), about(f));
  await d.upload(bytes(10), about(f));
  await d.makeRoot();
  world.pageSize = 2;
  const { root, songs } = await d.look();
  assert.equal(songs[SONG].split!.file, first.file, "the older one counts on every device");
  assert.equal(root, [...world.things.keys()][0]);
});

test("a folder in the bin takes its song along", async () => {
  const d = drive(), f = await folder();
  await d.upload(bytes(10), about(f));
  await d.bin(f);
  assert.deepEqual((await d.look()).songs, {});
});

test("an upload that breaks goes on where it stopped", async () => {
  const f = await folder();
  world.trouble = [null, "half"];
  const held = await drive().upload(bytes(1000), about(f));
  assert.deepEqual(world.calls, ["POST begin", "PUT session", "PUT session bytes */1000", "PUT session bytes 500-999/1000"]);
  assert.equal(world.things.get(held.file)!.body!.length, 1000);
});

test("a finished upload whose answer got lost is not sent twice", async () => {
  const f = await folder();
  world.trouble = [null, "lost", "offline", null];
  const held = await drive().upload(bytes(1000), about(f));
  assert.deepEqual(world.calls, ["POST begin", "PUT session", "PUT session bytes */1000", "PUT session bytes */1000"]);
  assert.equal([...world.things.values()].filter((t) => t.body).length, 1);
  assert.ok(world.things.has(held.file));
});

test("an upload that expired starts over, and one that never works gives up", async () => {
  const f = await folder();
  world.trouble = [null, "expired"];
  await drive().upload(bytes(10), about(f));
  assert.deepEqual(world.calls, ["POST begin", "PUT session", "POST begin", "PUT session"]);
  world.trouble = [null, ...Array<"offline">(20).fill("offline")];
  await assert.rejects(drive().upload(bytes(10), about(f)), code("offline"));
});

test("a browser that hides where to send the file", async () => {
  const f = await folder();
  world.hideLocation = true;
  assert.ok((await drive().upload(bytes(10), about(f))).file);
});

test("a file that arrives damaged is not kept", async () => {
  const f = await folder();
  world.trouble = [null, "damaged"];
  await assert.rejects(drive().upload(bytes(10), about(f)), code("refused"));
  assert.deepEqual((await drive().look()).songs[SONG], { folder: f });
});

test("a full Drive", async () => {
  const f = await folder();
  world.room = 5;
  await assert.rejects(drive().upload(bytes(10), about(f)), code("full"));
  world.trouble = [null, [403, "storageQuotaExceeded"]];
  world.room = 100;
  await assert.rejects(drive().upload(bytes(10), about(f)), code("full"));
});

test("an expired token is renewed once", async () => {
  const d = drive();
  world.tokens = new Set(["t2"]);
  assert.deepEqual(await d.look(), { root: null, songs: {} });
  assert.deepEqual(renewed, [undefined, "t1"]);
  world.tokens.clear();
  await assert.rejects(d.look(), code("signed-out"));
});

test("busy, broken and refused", async () => {
  const d = drive();
  world.trouble = [[429, "x"], [403, "userRateLimitExceeded"], [503, "backendError"]];
  await d.look();
  assert.deepEqual(waits, [1, 2, 4]);
  world.trouble = Array<"offline">(4).fill("offline");
  await assert.rejects(d.look(), code("offline"));
  world.trouble = [[403, "accessNotConfigured"]];
  await assert.rejects(d.look(), code("refused"));
  await assert.rejects(d.fetchFile("nothing"), code("missing"));
  await assert.rejects(d.fetchFile("nothing", AbortSignal.abort()), { name: "AbortError" });
});

test("names and kinds", () => {
  assert.equal(safeName(' AC/DC: "Back"\n in. '), "AC DC Back in");
  assert.equal(safeName("..."), "Song");
  assert.equal(safeName("\u00e9".repeat(300)).length, 120);
  assert.equal(safeFile(`${"a".repeat(200)}.flac`), `${"a".repeat(120)}.flac`);
  assert.equal(safeFile("What?.mp3"), "What.mp3");
  assert.equal(safeFile("no ending"), "no ending");
  assert.deepEqual(["a.MP3", "b.wav", "c", "d.xyz"].map(kindOf), ["audio/mpeg", "audio/wav", "application/octet-stream", "application/octet-stream"]);
});
