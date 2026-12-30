import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, test } from "node:test";
import { seal, unseal } from "../seal.ts";
import { back, claim, DRIVE, leave, start, token, type Claim, type Google } from "../server.ts";

/** A browser and a Google that behave as their documents say. They cannot show that the real Google agrees. */
const SITE = "https://strata.example", ID = "client-id", SECRET = "client-secret";
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let jar: Map<string, string>, asked: { url: string; body: Record<string, string> }[], now: number, answers: ([number, object] | null)[];
const google: Google = {
  id: ID, secret: SECRET, now: () => now,
  fetch: (async (url: string, init: RequestInit) => {
    asked.push({ url, body: Object.fromEntries(new URLSearchParams(String(init.body))) });
    const a = answers.shift();
    if (!a) throw new TypeError("fetch failed");
    return Response.json(a[1], { status: a[0] });
  }) as typeof fetch,
};
beforeEach(() => { [jar, asked, now, answers] = [new Map(), [], Date.now(), []]; });

type Route = (r: Request, g: Google) => Promise<Response>;
/** One request by the browser: its cookies go along and what it is told to keep is kept. */
async function visit(route: Route, path: string, { method = "GET", body, site = "same-origin", origin = SITE as string | null }: { method?: string; body?: object; site?: string | null; origin?: string | null } = {}) {
  const headers = new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") });
  if (site) headers.set("sec-fetch-site", site);
  if (origin && method === "POST") headers.set("origin", origin);
  const r = await route(new Request(SITE + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }), google);
  for (const c of r.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!;
    assert.match(c, /; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=(Strict|Lax)$/, "no page script may read it");
    if (/Max-Age=0;/.test(c)) jar.delete(name);
    else jar.set(name, value);
  }
  assert.equal(r.headers.get("cache-control"), "no-store");
  return r;
}
const post = (route: Route, path: string, more: Parameters<typeof visit>[2] = {}) => visit(route, path, { method: "POST", ...more });

/** What Google would send back for the question it was just asked. */
const tokens = (question: URL, { scope = `openid email ${DRIVE}`, ...claims }: Record<string, unknown> = {}): [number, object] => [200, {
  access_token: "access", refresh_token: "refresh", expires_in: 3599, scope, token_type: "Bearer",
  id_token: `${b64({ alg: "RS256" })}.${b64({ iss: "https://accounts.google.com", aud: ID, sub: "1234", email: "ada@strata.example", exp: now / 1000 + 3600, nonce: question.searchParams.get("nonce"), ...claims })}.sig`,
}];
async function there(why = "signin") {
  const r = await visit(start, `/google/start?for=${why}`);
  assert.equal(r.status, 302);
  return new URL(r.headers.get("location")!);
}
const home = (q: URL, extra = "code=abc") => visit(back, `/google/return?state=${q.searchParams.get("state")}&${extra}`, { site: "cross-site" });
const how = (r: Response) => new URL(r.headers.get("location")!).searchParams.get("google");

test("there and back with Drive allowed", async () => {
  const q = await there();
  assert.equal(q.origin + q.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  const { state, nonce, ...rest } = Object.fromEntries(q.searchParams);
  assert.deepEqual(rest, { client_id: ID, redirect_uri: `${SITE}/google/return`, response_type: "code", scope: "openid email https://www.googleapis.com/auth/drive.file", access_type: "offline", prompt: "consent" });
  assert.ok(state.length > 40 && nonce.length === 64);
  assert.ok(![...jar.values()].join().includes(state), "the cookie is sealed");

  answers = [tokens(q)];
  const r = await home(q);
  assert.equal(r.headers.get("location"), `${SITE}/?google=done`, "nothing secret in the address");
  assert.deepEqual(asked, [{ url: "https://oauth2.googleapis.com/token", body: { code: "abc", client_id: ID, client_secret: SECRET, redirect_uri: `${SITE}/google/return`, grant_type: "authorization_code" } }]);
  assert.deepEqual([...jar.keys()].sort(), ["__Host-strata-claim", "__Host-strata-drive"]);
  assert.ok([...jar.values()].every((v) => v.length < 3800), "browsers refuse cookies over 4096 bytes");

  const c = await (await post(claim, "/google/claim")).json() as Claim;
  assert.deepEqual([c.reason, c.access, c.sub, c.email, c.drive], ["signin", "access", "1234", "ada@strata.example", true]);
  assert.equal(sha(c.nonce), nonce, "Supabase hashes the nonce and compares it with the one in the ID token");
  assert.ok(!JSON.stringify(c).includes("refresh"), "the page never gets the key itself");
  assert.equal((await post(claim, "/google/claim")).status, 404, "only once");
});

test("Drive unticked: signed in all the same, and the last person's key is gone", async () => {
  answers = [tokens(await there())];
  jar.set("__Host-strata-drive", "someone else's");
  const q = await there();
  answers = [tokens(q, { scope: "openid email" })];
  assert.equal(how(await home(q)), "done");
  assert.ok(!jar.has("__Host-strata-drive"));
  assert.equal((await (await post(claim, "/google/claim")).json() as Claim).drive, false);
  assert.equal((await post(token, "/google/token")).status, 404);
});

test("the trip remembers why it was made", async () => {
  const q = await there("drive");
  answers = [tokens(q)];
  await home(q);
  assert.equal((await (await post(claim, "/google/claim")).json() as Claim).reason, "drive");
});

test("a trip that did not start here, took too long or was refused", async () => {
  const q = await there();
  assert.equal(how(await visit(back, "/google/return?state=made-up&code=abc")), "again");
  assert.equal(jar.size, 0);
  assert.equal(how(await home(q)), "again", "a second try with the same trip finds no cookie");
  const late = await there();
  now += 16 * 60_000;
  assert.equal(how(await home(late)), "again");
  assert.equal(how(await home(await there(), "error=access_denied")), "no");
  assert.equal(how(await home(await there(), "error=server_error")), "again");
  assert.deepEqual(asked, [], "Google was never asked for tokens");
});

test("answers from Google that do not fit", async (t) => {
  t.mock.method(console, "error", () => {});
  for (const wrong of [{ aud: "another app" }, { iss: "https://evil.example" }, { nonce: "another trip" }, { exp: now / 1000 - 1 }, { sub: undefined }, { email: undefined }]) {
    const q = await there();
    answers = [tokens(q, wrong)];
    assert.equal(how(await home(q)), "again", JSON.stringify(wrong));
    assert.equal(jar.size, 0);
  }
  for (const bad of [null, [400, { error: "invalid_grant" }], [200, { id_token: "x" }]] as typeof answers) {
    const q = await there();
    answers = [bad];
    assert.equal(how(await home(q)), "again");
  }
});

async function connected() {
  const q = await there();
  answers = [tokens(q)];
  await home(q);
  await post(claim, "/google/claim");
  asked = [];
}

test("a fresh token without asking the person", async () => {
  await connected();
  answers = [[200, { access_token: "fresh", expires_in: 3599, scope: DRIVE }]];
  const r = await post(token, "/google/token");
  assert.deepEqual(await r.json(), { access: "fresh", seconds: 3599, sub: "1234", email: "ada@strata.example" });
  assert.deepEqual(asked, [{ url: "https://oauth2.googleapis.com/token", body: { client_id: ID, client_secret: SECRET, refresh_token: "refresh", grant_type: "refresh_token" } }]);
});

test("a key that Google changed is kept, one that was withdrawn is dropped, and a bad moment changes nothing", async (t) => {
  t.mock.method(console, "error", () => {});
  await connected();
  answers = [[200, { access_token: "a", expires_in: 1, refresh_token: "newer" }], [200, { access_token: "b", expires_in: 1 }], null, [500, {}], [400, { error: "invalid_grant" }]];
  await post(token, "/google/token");
  await post(token, "/google/token");
  assert.equal(asked[1].body.refresh_token, "newer");
  assert.equal((await post(token, "/google/token")).status, 502);
  assert.equal((await post(token, "/google/token")).status, 502);
  assert.ok(jar.has("__Host-strata-drive"));
  assert.equal((await post(token, "/google/token")).status, 410);
  assert.ok(!jar.has("__Host-strata-drive"));
});

test("leaving: the cookie goes, and Google is only told when asked to", async () => {
  await connected();
  assert.deepEqual(await (await post(leave, "/google/leave", { body: {} })).json(), { revoked: false });
  assert.deepEqual([jar.size, asked.length], [0, 0]);
  await connected();
  answers = [[200, {}]];
  assert.deepEqual(await (await post(leave, "/google/leave", { body: { revoke: true } })).json(), { revoked: true });
  assert.deepEqual(asked, [{ url: "https://oauth2.googleapis.com/revoke", body: { token: "refresh" } }]);
  await connected();
  answers = [null];
  assert.deepEqual(await (await post(leave, "/google/leave", { body: { revoke: true } })).json(), { revoked: false });
  assert.equal(jar.size, 0, "gone from here even when Google does not answer");
});

test("other sites get nothing", async () => {
  await connected();
  const before = new Map(jar);
  for (const route of [claim, token, leave]) for (const more of [{ site: "cross-site" }, { site: "same-site" }, { site: null, origin: "https://evil.example" }, { site: null, origin: null }]) {
    assert.equal((await post(route, "/google/x", more)).status, 403);
  }
  assert.deepEqual([jar, asked], [before, []]);
  answers = [[200, { access_token: "a", expires_in: 1 }]];
  assert.equal((await post(token, "/google/token", { site: null })).status, 200, "an older browser that only sends its origin");
});

test("seals", async () => {
  const s = await seal({ a: "\u00e9\u{1f600}" }, "one", SECRET);
  assert.match(s, /^[\w-]+$/);
  assert.deepEqual(await unseal(s, "one", SECRET), { a: "\u00e9\u{1f600}" });
  assert.equal(await unseal(s, "two", SECRET), null);
  assert.equal(await unseal(s, "one", "another secret"), null);
  assert.equal(await unseal((s[0] === "A" ? "B" : "A") + s.slice(1), "one", SECRET), null);
  assert.equal(await unseal("%%%", "one", SECRET), null);
  assert.equal(await unseal(undefined, "one", SECRET), null);
});
