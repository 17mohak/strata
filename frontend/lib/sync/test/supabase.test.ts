import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createSupabase } from "../supabase.ts";
import { SyncError } from "../types.ts";
import type { SyncErrorCode, SyncRecord } from "../types.ts";
import { Memory } from "./support.ts";

/** These tests hold the adapter to the documents it was written from. They cannot show that Supabase agrees. */
const ADA = { id: "ada-id", email: "ada@strata.example" };
const session = (n: number): object => ({ access_token: `access${n}`, refresh_token: `refresh${n}`, expires_in: 3600, token_type: "bearer", user: { ...ADA, role: "authenticated" } });
const at = "0m0000000-0000-device00";
const record: SyncRecord = { collection: "cues", id: "1", born: at, deleted: null, fields: { title: { value: "half \ud83d pair \0", at } } };

interface Call { method: string; path: string; body: unknown; apikey: string | null; token: string | null }
let calls: Call[], answers: [status: number, body?: unknown][], now: number, storage: Memory;

const supabase = () => createSupabase({
  url: "https://project.supabase.co/", key: "sb_publishable_x", session: storage, now: () => now,
  fetch: async (url, init) => {
    const headers = new Headers(init?.headers);
    calls.push({
      method: init?.method ?? "GET", path: String(url).replace("https://project.supabase.co", ""), apikey: headers.get("apikey"),
      token: headers.get("Authorization"), body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const answer = answers.shift();
    if (!answer) throw new TypeError("fetch failed");
    return new Response(answer[1] === undefined ? null : JSON.stringify(answer[1]), { status: answer[0] });
  },
});
const code = (wanted: SyncErrorCode, message?: RegExp) => (e: unknown): boolean =>
  e instanceof SyncError && e.code === wanted && (!message || message.test(e.message));

beforeEach(() => { [calls, answers, now, storage] = [[], [], 1e12, new Memory()]; });

async function signedIn(): Promise<ReturnType<typeof supabase>> {
  const client = supabase();
  answers = [[200, session(1)]];
  await client.auth.completeLink("https://strata.example/?token_hash=abc&type=email");
  calls = [];
  return client;
}

test("signing in by link", async () => {
  const { auth } = supabase();
  answers = [[200, {}], [200, session(1)]];
  await auth.sendLink(" ada@strata.example ");
  assert.equal(await auth.completeLink("https://strata.example/?song=1"), null);
  assert.equal(await auth.completeLink(""), null);
  assert.equal(await auth.currentUser(), null);
  assert.deepEqual(await auth.completeLink("https://strata.example/?token_hash=abc&type=email"), ADA);
  assert.deepEqual(calls, [
    { method: "POST", path: "/auth/v1/otp", body: { email: "ada@strata.example", create_user: true }, apikey: "sb_publishable_x", token: null },
    { method: "POST", path: "/auth/v1/verify", body: { type: "email", token_hash: "abc" }, apikey: "sb_publishable_x", token: null },
  ]);
  assert.deepEqual(await supabase().auth.currentUser(), ADA, "a new page is still signed in, without a request");
  assert.equal(auth.isStandIn, false);
});

test("problems with the link", async () => {
  const { auth } = supabase();
  answers = [[429, { error_code: "over_email_send_rate_limit" }], [400, { error_code: "validation_failed" }], [403, { error_code: "otp_expired" }], [502, "x"]];
  await assert.rejects(auth.sendLink("a@b.c"), code("too-many-emails"));
  await assert.rejects(auth.sendLink("nobody"), code("refused", /Not an email address/));
  await assert.rejects(auth.completeLink("https://x.example/?token_hash=old"), code("link-invalid"));
  await assert.rejects(auth.completeLink("https://x.example/?token_hash=abc"), code("offline"));
  await assert.rejects(auth.sendLink("a@b.c"), code("offline"));
});

test("pulling and pushing", async () => {
  const { store } = await signedIn();
  const row = { body: JSON.stringify(record), seq: 8 };
  answers = [[200, [row, { body: "not json", seq: 9 }]], [200, Array.from({ length: 100 }, (_, i) => ({ ...row, seq: i + 1 }))], [200, []], [200, [{ seq: 10 }, { seq: null }]]];
  assert.deepEqual(await store.pull(ADA, 7), { changes: [{ record, version: 8 }, { record: null, version: 9 }], cursor: 9, more: false });
  const full = await store.pull(ADA, 0);
  assert.deepEqual([full.cursor, full.more], [100, true]);
  assert.deepEqual(await store.pull(ADA, 100), { changes: [], cursor: 100, more: false });
  assert.deepEqual(await store.push(ADA, [{ record, version: 8 }, { record, version: 0 }]), [10, null]);
  assert.equal(calls[0].path, "/rest/v1/strata_records?select=body,seq&seq=gt.7&order=seq.asc&limit=100");
  const change = { collection: "cues", id: "1", body: JSON.stringify(record) };
  assert.deepEqual(calls[3], {
    method: "POST", path: "/rest/v1/rpc/strata_push", apikey: "sb_publishable_x", token: "Bearer access1",
    body: { changes: [{ ...change, base: 8 }, { ...change, base: 0 }] },
  });
});

test("a session is renewed before it ends, once for all who wait", async () => {
  const { store } = await signedIn();
  now += 3600_000 - 30_000;
  answers = [[200, session(2)], [200, []], [200, []], [200, []]];
  await Promise.all([store.pull(ADA, 0), store.pull(ADA, 0), store.pull(ADA, 0)]);
  assert.deepEqual(calls.map((c) => [c.path.split("?")[0], c.token]), [
    ["/auth/v1/token", null], ...Array.from({ length: 3 }, () => ["/rest/v1/strata_records", "Bearer access2"]),
  ]);
  assert.deepEqual(calls[0].body, { refresh_token: "refresh1" });
  assert.match(calls[0].path, /grant_type=refresh_token$/);
});

test("a token that the server turns down is renewed once", async () => {
  const { store } = await signedIn();
  answers = [[401, { code: "PGRST303" }], [200, session(2)], [200, []]];
  await store.pull(ADA, 0);
  assert.equal(calls[2].token, "Bearer access2");
  answers = [[401], [200, session(3)], [401]];
  await assert.rejects(store.pull(ADA, 0), code("signed-out"));
});

test("a session that cannot be renewed is over, a server that is down is not", async () => {
  const { auth, store } = await signedIn();
  now += 7200_000;
  await assert.rejects(store.pull(ADA, 0), code("offline"));
  answers = [[500, {}]];
  await assert.rejects(store.pull(ADA, 0), code("offline"));
  answers = [[429, {}]];
  await assert.rejects(store.pull(ADA, 0), code("offline"));
  assert.deepEqual(await auth.currentUser(), ADA);
  answers = [[400, { error_code: "refresh_token_not_found" }]];
  await assert.rejects(store.pull(ADA, 0), code("signed-out"));
  assert.equal(await auth.currentUser(), null);
});

test("records never travel on another user's session", async () => {
  const { store } = await signedIn();
  await assert.rejects(store.push({ id: "bob-id", email: "" }, [{ record, version: 0 }]), code("signed-out"));
  assert.deepEqual(calls, []);
});

test("a refusal by the database is passed on", async () => {
  const { store } = await signedIn();
  answers = [[400, { code: "23514", message: "violates check constraint" }]];
  await assert.rejects(store.push(ADA, [{ record, version: 0 }]), code("refused", /23514/));
  answers = [[200, []]];
  await assert.rejects(store.push(ADA, [{ record, version: 0 }]), code("offline"));
});

test("signing out works offline, deleting the account does not pretend to", async () => {
  const first = await signedIn();
  await assert.rejects(first.auth.deleteAccount(), code("offline"));
  assert.deepEqual(await first.auth.currentUser(), ADA);
  await first.auth.signOut();
  assert.equal(await first.auth.currentUser(), null);
  assert.equal(calls.at(-1)!.path, "/auth/v1/logout?scope=local");
  await assert.rejects(first.auth.deleteAccount(), code("signed-out"));

  const second = await signedIn();
  answers = [[204]];
  await second.auth.deleteAccount();
  assert.deepEqual(calls.map((c) => [c.method, c.path, c.token]), [["POST", "/rest/v1/rpc/strata_delete_account", "Bearer access1"]]);
  assert.equal(await second.auth.currentUser(), null);
});
