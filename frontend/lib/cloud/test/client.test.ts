import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { CloudError, CloudSplitter, MAX_BYTES } from "../client.ts";
import type { SplitProgress } from "../client.ts";
import type { Pause } from "../request.ts";
import { cut, cutHalfWay, gone, json, never, ScriptedServer } from "./server.ts";

const song = new Blob(["a song"], { type: "audio/mpeg" });
let server: ScriptedServer;
let pauses: number[];
let cloud: CloudSplitter;
/** Notes each pause and skips it. Every test has its own list, because a clean-up request can outlive its test. */
const skipped = (list: number[]): Pause => async (seconds, signal) => {
  signal?.throwIfAborted();
  list.push(seconds);
};

beforeEach(async () => {
  server = await new ScriptedServer().start();
  pauses = [];
  cloud = new CloudSplitter({ url: `${server.url}/`, pause: skipped(pauses) });
});
afterEach(() => server.stop());

const fails = (code: string, text?: RegExp) => (error: unknown) => {
  assert.ok(error instanceof CloudError, String(error));
  assert.equal(error.code, code);
  if (text) assert.match(error.message, text);
  return true;
};

test("states and their texts", async () => {
  assert.deepEqual(await cloud.state(), { state: "ready", waitSeconds: 0, text: "Cloud splitting ready." });

  server.script["GET /"] = [json(200, { state: "out-of-credit", until: "2027-01-01" })];
  assert.deepEqual(await cloud.state(), {
    state: "out-of-credit", until: "2027-01-01",
    text: "Cloud splitting is used up until 1 January. Splitting in the browser still works.",
  });

  const offline = { state: "offline", text: "Cloud splitting does not answer. Splitting in the browser still works." };
  for (const answer of [json(200, { state: "unavailable" }), json(200, { state: "out-of-credit", until: "soon" }), json(200, null), json(500, {}), json(403, { error: "origin" }), cut]) {
    server.script["GET /"] = [answer];
    assert.deepEqual(await cloud.state(), offline);
  }
  server.stop();
  assert.deepEqual(await cloud.state(), offline);

  for (const url of [undefined, "", "not an address"]) {
    assert.equal((await new CloudSplitter({ url }).state()).state, "not-configured");
    await assert.rejects(new CloudSplitter({ url }).split(song), fails("not-configured", /Splitting in the browser still works\.$/));
  }
});

test("a song goes up and four stems come down", async () => {
  const seen: SplitProgress[] = [];
  const { stems, gain } = await cloud.split(song, { onProgress: (p) => seen.push(p) });
  assert.equal(gain, 0.5);
  for (const [stem, blob] of Object.entries(stems)) assert.equal(await blob.text(), `${stem}.flac`);
  assert.deepEqual(seen, [
    { step: "upload", done: 0 }, { step: "upload", done: 1 }, { step: "waiting" }, { step: "splitting" },
    { step: "download", done: 0 }, { step: "download", done: 0.25 }, { step: "download", done: 0.5 }, { step: "download", done: 0.75 },
    { step: "download", done: 1 },
  ]);
  await server.until("DELETE job");
  const [, post] = server.log;
  assert.deepEqual([post!.body.toString(), post!.type], ["a song", "application/octet-stream"]);
  assert.match(post!.path, /^\/jobs\/[0-9a-f]{32}$/);
  assert.ok(server.log.slice(1).every((r) => r.path.startsWith(post!.path)), "one job, one ID");
  assert.equal(server.log.at(-1)!.method, "DELETE", "deleted after the last stem, not before");
});

test("a passing failure is tried again, more slowly each time, with the same ID", async () => {
  server.script["POST job"] = [json(500, {}), cut, json(202, {})];
  server.script["GET job"] = [gone, gone, json(200, { state: "done", gain: 1 })];
  await cloud.split(song);
  const posts = server.log.filter((r) => r.method === "POST");
  assert.equal(posts.length, 3);
  assert.equal(new Set(posts.map((r) => r.path)).size, 1);
  assert.ok(pauses[0]! >= 0.5 && pauses[0]! <= 1 && pauses[1]! >= 1 && pauses[1]! <= 2, String(pauses));
});

test("a song that arrived is not sent twice when only the answer was lost", async () => {
  server.script["POST job"] = [cut];
  await cloud.split(song);
  assert.equal(server.count("POST job"), 1);
});

test("an upload that keeps failing ends as offline", async () => {
  server.script["POST job"] = [cut];
  server.script["GET job"] = [gone];
  await assert.rejects(cloud.split(song), fails("offline"));
  assert.equal(server.count("POST job"), 3);
});

test("a refusal is final and says why", async () => {
  const refusals = [
    [json(422, { error: "not-audio" }), "not-audio", /^File is not readable audio\.$/],
    [json(422, { error: "too-long" }), "too-long", /^Song over 10 minutes\.$/],
    [json(413, { error: "too-large" }), "too-large", /^File over 60 MB\.$/],
    [json(402, { error: "out-of-credit", until: "2027-02-01" }), "out-of-credit", /used up until 1 February\. Splitting in the browser still works\.$/],
    [json(429, { error: "too-many" }, { "Retry-After": "1741" }), "rate-limited", /^Upload limit reached\. Next upload in 30 min\.$/],
    [json(404, "nothing here"), "failed", /^Cloud splitting failed\./],
  ] as const;
  for (const [i, [answer, code, text]] of refusals.entries()) {
    server.script["POST job"] = [answer];
    await assert.rejects(cloud.split(song), fails(code, text));
    assert.equal(server.count("POST job"), i + 1, `${code} must not be tried again`);
  }
});

test("a short Retry-After is obeyed", async () => {
  server.script["POST job"] = [json(429, {}, { "Retry-After": "17" }), json(202, {})];
  server.script["GET job"] = [gone, json(200, { state: "done", gain: 1 })];
  await cloud.split(song);
  assert.equal(pauses[0], 17);
});

test("nothing is uploaded when the answer is known to be no", async () => {
  await assert.rejects(cloud.split({ size: MAX_BYTES + 1 } as Blob), fails("too-large"));
  assert.equal(server.log.length, 0);
  server.script["GET /"] = [json(200, { state: "ready", wait: 61 })];
  await assert.rejects(cloud.split(song), fails("rate-limited", /in 2 min\.$/));
  server.script["GET /"] = [json(200, { state: "out-of-credit", until: "2027-01-01" })];
  await assert.rejects(cloud.split(song), fails("out-of-credit"));
  assert.equal(server.count("POST job"), 0);
});

test("lost connections while waiting and downloading do not lose the job", async () => {
  server.script["GET job"] = [cut, json(503, { error: "unavailable" }), json(200, { state: "splitting" }), cut, json(200, { state: "done", gain: 1 })];
  server.script["GET stem"] = [cutHalfWay, json(502, {}), json(200, "whole")];
  const { stems } = await cloud.split(song);
  for (const blob of Object.values(stems)) assert.equal(await blob.text(), '"whole"');
  assert.equal(server.count("POST job"), 1);
});

test("a failed, vanished or malformed job ends as failed", async () => {
  for (const answer of [json(200, { state: "failed" }), gone, json(200, { state: "done" }), json(200, [])]) {
    server.script["GET job"] = [answer];
    await assert.rejects(cloud.split(song), fails("failed"));
  }
});

test("cancelling at any step stops at once and clears the server", async () => {
  for (const step of ["GET /", "POST job", "GET job", "GET stem"]) {
    const control = new AbortController();
    const before = server.log.length;
    const intact = server.script[step]!;
    server.script[step] = [never];
    server.onRequest = (kind) => { if (kind === step) control.abort(); };
    await assert.rejects(cloud.split(song, { signal: control.signal }), fails("cancelled", /^Cancelled\.$/));
    if (step !== "GET /") while (server.log.at(-1)!.method !== "DELETE") await new Promise((r) => setTimeout(r, 2));
    assert.equal(server.log.slice(before).filter((r) => r.method !== "DELETE").at(-1)!.path.length > 1, step !== "GET /");
    server.script[step] = intact;
  }
  const early = AbortSignal.abort();
  const before = server.log.length;
  await assert.rejects(cloud.split(song, { signal: early }), fails("cancelled"));
  assert.equal(server.log.length, before);
});
