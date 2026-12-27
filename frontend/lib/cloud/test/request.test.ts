import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { backoff, pause, retry, Retryable, upload } from "../request.ts";

/** Only what `upload` touches, driven by hand. */
class FakeXHR {
  static last: FakeXHR;
  readonly upload: { onprogress?: (e: object) => void } = {};
  readonly sent: unknown[] = [];
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  status = 0;
  responseText = "";
  headers: Record<string, string> = {};
  constructor() { FakeXHR.last = this; }
  open(...args: unknown[]) { this.sent.push(...args); }
  setRequestHeader(...args: unknown[]) { this.sent.push(...args); }
  getResponseHeader(name: string) { return this.headers[name] ?? null; }
  send(body: unknown) { this.sent.push(body); }
  abort() { this.onabort!(); }
}
afterEach(() => { delete (globalThis as Record<string, unknown>).XMLHttpRequest; });

const start = (signal?: AbortSignal) => {
  Object.assign(globalThis, { XMLHttpRequest: FakeXHR });
  const progress: number[] = [];
  const answer = upload("https://cloud.example/jobs/1", new Blob(["song"]), (done) => progress.push(done), signal);
  return { progress, answer, xhr: FakeXHR.last };
};

test("a browser upload reports progress and returns the answer", async () => {
  const { progress, answer, xhr } = start();
  assert.deepEqual(xhr.sent.slice(0, 4), ["POST", "https://cloud.example/jobs/1", "Content-Type", "application/octet-stream"]);
  xhr.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 4 });
  xhr.upload.onprogress!({ lengthComputable: false, loaded: 2, total: 0 });
  Object.assign(xhr, { status: 429, responseText: '{"error":"too-many"}', headers: { "Retry-After": "9" } });
  xhr.onload!();
  const response = await answer;
  assert.deepEqual(progress, [0.25, 0]);
  assert.deepEqual([response.status, response.headers.get("Retry-After"), await response.json()], [429, "9", { error: "too-many" }]);
});

test("a browser upload that breaks or is cancelled rejects", async () => {
  const broken = start();
  broken.xhr.onerror!();
  await assert.rejects(broken.answer, TypeError);
  const control = new AbortController();
  const cancelled = start(control.signal);
  control.abort();
  await assert.rejects(cancelled.answer, { name: "AbortError" });
  await assert.rejects(start(AbortSignal.abort()).answer, { name: "AbortError" });
});

test("pauses end early when cancelled", async () => {
  await pause(0.001);
  const control = new AbortController();
  const long = pause(3600, control.signal);
  control.abort();
  await assert.rejects(long, { name: "AbortError" });
  await assert.rejects(pause(3600, control.signal), { name: "AbortError" });
});

test("backoff doubles, is capped and is spread", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 20].map((n) => backoff(n, 0)), [1, 2, 4, 8, 16, 30, 30]);
  assert.equal(backoff(2, 1), 2);
});

test("only a passing failure is tried again", async () => {
  let calls = 0;
  const waits: number[] = [];
  const wait = async (seconds: number) => void waits.push(seconds);
  assert.equal(await retry(4, async (n) => { calls++; if (n < 2) throw new Retryable("busy", 40); return n; }, wait), 2);
  assert.deepEqual([calls, waits], [3, [40, 40]]);
  await assert.rejects(retry(4, async () => { calls++; throw new RangeError("no"); }, wait), RangeError);
  assert.equal(calls, 4);
  await assert.rejects(retry(2, async () => { calls++; throw new Retryable("busy"); }, wait), Retryable);
  assert.equal(calls, 6);
});
