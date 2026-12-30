/**
 * Continue with Google, the half that runs on the server, because only a server can keep the client secret. The page goes to
 * Google and comes back here, so Google's screen names strata.mohak.codes and never Supabase. Written from
 *   https://developers.google.com/identity/protocols/oauth2/web-server        the round trip, renewing, withdrawing
 *   https://developers.google.com/identity/openid-connect/openid-connect      the ID token and what to check in it
 * read on 30 December 2026.
 *
 * Nothing is stored here. The key to someone's Drive lives encrypted in a cookie on their own device, one per device, and the
 * page never sees it: it only gets access tokens, which last about an hour.
 */
import { seal, toBytes, toText, unseal } from "./seal.ts";

export interface Google {
  id: string;
  secret: string;
  /** For tests. */
  fetch?: typeof fetch;
  now?: () => number;
}
/** What the person pressed: Continue with Google, or Turn on Drive while signed in. */
export type Reason = "signin" | "drive";
/** What the page collects once after coming back. */
export interface Claim {
  reason: Reason;
  idToken: string;
  /** Supabase checks that it belongs to the ID token. */
  access: string;
  /** Google saw only its hash, so this proves that the ID token was made for this very trip. */
  nonce: string;
  /** Google's number for the account */
  sub: string;
  email: string;
  /** false when Drive was unticked on Google's screen */
  drive: boolean;
}

interface Trip { reason: Reason; state: string; nonce: string; at: number }
interface Key { refresh: string; sub: string; email: string }

export const DRIVE = "https://www.googleapis.com/auth/drive.file";
const ASK = "https://accounts.google.com/o/oauth2/v2/auth", TOKEN = "https://oauth2.googleapis.com/token", REVOKE = "https://oauth2.googleapis.com/revoke";
// "__Host-" makes browsers insist on https, the whole site and this very host.
const TRIP = "__Host-strata-trip", CLAIM = "__Host-strata-claim", KEY = "__Host-strata-drive";
const MINUTE = 60, TRIP_LASTS = 15 * MINUTE, CLAIM_LASTS = 5 * MINUTE, KEY_LASTS = 400 * 24 * 60 * MINUTE; // browsers keep no cookie longer than 400 days
const ANSWER_SECONDS = 20;

// ---- small parts

/** Lax, not Strict, only where the cookie has to come along on the way back from Google. */
const cookie = (name: string, value: string, seconds: number, site: "Strict" | "Lax" = "Strict") =>
  `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=${site}`;
const gone = (name: string) => cookie(name, "", 0);
function cookieOf(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const cut = part.indexOf("=");
    if (cut > 0 && part.slice(0, cut).trim() === name) return part.slice(cut + 1).trim() || undefined;
  }
}
function answer(status: number, body: object | null, cookies: string[], location?: string): Response {
  const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  if (location) headers.set("Location", location);
  if (body) headers.set("Content-Type", "application/json");
  return new Response(body && JSON.stringify(body), { status, headers });
}
const random = () => toText(crypto.getRandomValues(new Uint8Array(32)));
async function hash(s: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}
/** Only this site's own pages may collect tokens or sign out. Browsers set both headers themselves; a page cannot change them. */
function ownPage(request: Request): boolean {
  const from = request.headers.get("sec-fetch-site");
  return from ? from === "same-origin" : request.headers.get("origin") === new URL(request.url).origin;
}
/** Ask Google something. Null when nobody answered. */
async function post(google: Google, url: string, body: Record<string, string>): Promise<{ status: number; data: Record<string, unknown> } | null> {
  try {
    const r = await (google.fetch ?? fetch)(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString(), signal: AbortSignal.timeout(ANSWER_SECONDS * 1000) });
    return { status: r.status, data: await r.json().catch(() => ({})) as Record<string, unknown> };
  } catch {
    return null;
  }
}
const str = (v: unknown) => (typeof v === "string" ? v : "");
/** What an ID token says. It came straight from Google over https, so its signature needs no check here; Supabase checks it as well. */
function said(idToken: string): Record<string, unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(toBytes(idToken.split(".")[1]))) as Record<string, unknown>;
  } catch {
    return {};
  }
}

// ---- the five routes

/** GET /google/start: off to Google. */
export async function start(request: Request, google: Google): Promise<Response> {
  const here = new URL(request.url), now = google.now ?? Date.now;
  const trip: Trip = { reason: here.searchParams.get("for") === "drive" ? "drive" : "signin", state: random(), nonce: random(), at: now() };
  const to = new URL(ASK);
  to.search = new URLSearchParams({
    client_id: google.id, redirect_uri: `${here.origin}/google/return`, response_type: "code", scope: `openid email ${DRIVE}`,
    // a key that outlasts the hour, which Google only hands out along with its question
    access_type: "offline", prompt: "consent", state: trip.state, nonce: await hash(trip.nonce),
  }).toString();
  return answer(302, null, [cookie(TRIP, await seal(trip, TRIP, google.secret), TRIP_LASTS, "Lax")], to.href);
}

/** GET /google/return: back from Google. The page is told how it went in one word, and collects the rest with `claim`. */
export async function back(request: Request, google: Google): Promise<Response> {
  const here = new URL(request.url), now = google.now ?? Date.now, ask = here.searchParams;
  const home = (how: "done" | "no" | "again", cookies: string[] = []) => answer(302, null, [gone(TRIP), ...cookies], `${here.origin}/?google=${how}`);
  const trip = await unseal<Trip>(cookieOf(request, TRIP), TRIP, google.secret);
  // Without this check a stranger's link could sign someone into the stranger's account.
  if (!trip || trip.state !== ask.get("state") || now() - trip.at > TRIP_LASTS * 1000) return home("again");
  if (ask.get("error")) return home(ask.get("error") === "access_denied" ? "no" : "again");

  const got = await post(google, TOKEN, { code: ask.get("code") ?? "", client_id: google.id, client_secret: google.secret, redirect_uri: `${here.origin}/google/return`, grant_type: "authorization_code" });
  const idToken = str(got?.data.id_token), who = said(idToken), sub = str(who.sub), email = str(who.email);
  const right = got?.status === 200 && who.aud === google.id && ["https://accounts.google.com", "accounts.google.com"].includes(str(who.iss)) && Number(who.exp) * 1000 > now() && who.nonce === await hash(trip.nonce);
  if (!right || !sub || !email) {
    console.error("Google sign-in stopped:", got ? `${got.status} ${str(got.data.error) || "an ID token that does not fit"}` : "no answer"); // for the owner's log, nothing about the person
    return home("again");
  }
  const refresh = str(got.data.refresh_token), drive = !!refresh && str(got.data.scope).split(" ").includes(DRIVE);
  const claim: Claim = { reason: trip.reason, idToken, access: str(got.data.access_token), nonce: trip.nonce, sub, email, drive };
  return home("done", [
    cookie(CLAIM, await seal(claim, CLAIM, google.secret), CLAIM_LASTS),
    // Whoever used this browser before: their key goes either way.
    drive ? cookie(KEY, await seal({ refresh, sub, email } satisfies Key, KEY, google.secret), KEY_LASTS) : gone(KEY),
  ]);
}

/** POST /google/claim: hands the page what came back, once. */
export async function claim(request: Request, google: Google): Promise<Response> {
  if (!ownPage(request)) return answer(403, { problem: "elsewhere" }, []);
  const mine = await unseal<Claim>(cookieOf(request, CLAIM), CLAIM, google.secret);
  return mine ? answer(200, mine, [gone(CLAIM)]) : answer(404, { problem: "none" }, [gone(CLAIM)]);
}

/** POST /google/token: a fresh access token for Drive, for the hour ahead. */
export async function token(request: Request, google: Google): Promise<Response> {
  if (!ownPage(request)) return answer(403, { problem: "elsewhere" }, []);
  const sealed = cookieOf(request, KEY), mine = await unseal<Key>(sealed, KEY, google.secret);
  if (!mine) return answer(404, { problem: "none" }, sealed ? [gone(KEY)] : []);
  const got = await post(google, TOKEN, { client_id: google.id, client_secret: google.secret, refresh_token: mine.refresh, grant_type: "refresh_token" });
  // Withdrawn at Google, unused for half a year, or pushed out by a hundred newer ones.
  if (got && got.data.error === "invalid_grant") return answer(410, { problem: "withdrawn" }, [gone(KEY)]);
  if (got?.status !== 200 || !str(got.data.access_token)) {
    if (got) console.error("Google gave no token:", got.status, str(got.data.error));
    return answer(502, { problem: "no answer" }, []);
  }
  const kept = str(got.data.refresh_token) ? await seal({ ...mine, refresh: str(got.data.refresh_token) }, KEY, google.secret) : sealed!;
  return answer(200, { access: str(got.data.access_token), seconds: Number(got.data.expires_in) || 0, sub: mine.sub, email: mine.email }, [cookie(KEY, kept, KEY_LASTS)]);
}

/** POST /google/leave: forget this device's key. With `revoke`, Google withdraws Strata's access on every device. */
export async function leave(request: Request, google: Google): Promise<Response> {
  if (!ownPage(request)) return answer(403, { problem: "elsewhere" }, []);
  const { revoke } = await request.json().catch(() => ({})) as { revoke?: boolean };
  const mine = revoke ? await unseal<Key>(cookieOf(request, KEY), KEY, google.secret) : null;
  const got = mine && await post(google, REVOKE, { token: mine.refresh });
  // A key that Google no longer knows is as good as withdrawn.
  const revoked = !!got && (got.status === 200 || got.data.error === "invalid_token");
  return answer(200, { revoked }, [gone(TRIP), gone(CLAIM), gone(KEY)]);
}
