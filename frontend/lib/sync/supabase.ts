/**
 * Accounts and sync on Supabase, over plain fetch. NEVER RUN AGAINST SUPABASE. Written from
 *   https://github.com/supabase/auth/blob/master/openapi.yaml                          sign-in endpoints
 *   https://supabase.com/docs/guides/auth/auth-email-passwordless                      the emailed link
 *   https://docs.postgrest.org/en/stable/references/api/functions.html                 calling SQL functions
 *   https://docs.postgrest.org/en/stable/references/api/tables_views.html              reading rows
 * read on 27 December 2026. The database side is supabase.sql, which was run on a plain Postgres. Set-up: README.md.
 */
import { oneAtATime } from "./engine.ts";
import { SyncError } from "./types.ts";
import type { AuthProvider, KeyValue, Lock, SyncRecord, SyncStore, User, Versioned } from "./types.ts";

export interface SupabaseOptions {
  /** "https://PROJECT.supabase.co" */
  url: string;
  /** The publishable key. It is meant to be public. Never the secret key, which ignores every row's owner. */
  key: string;
  /** Holds the session. Anyone who can read it is signed in, so it belongs in this site's own storage. */
  session: KeyValue;
  /** With several tabs open, pass a lock across tabs: a refresh token works only once. */
  lock?: Lock;
  /** For tests. */
  fetch?: typeof fetch;
  now?: () => number;
}

interface Session { access: string; refresh: string; expires: number; user: User }

const SESSION = "supabase/session";
const PAGE = 100;                  // below the 1000 rows that Supabase returns at most by default
const ANSWER_SECONDS = 30;
const EARLY_SECONDS = 60;          // renewed this long before it ends, in case the clocks disagree

const signedOut = (): SyncError => new SyncError("signed-out", "Not signed in.");
const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function createSupabase(options: SupabaseOptions): { auth: AuthProvider; store: SyncStore } {
  const { key, session, lock = oneAtATime(), now = Date.now } = options;
  const base = options.url.replace(/\/+$/, "");
  const send = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  /** Returns the answer, or throws a SyncError. `status` is 0 when nobody answered. */
  async function call(path: string, body?: object, token?: string): Promise<{ status: number; data: unknown; code: string }> {
    let response: Response, raw: string;
    try {
      response = await send(base + path, {
        method: body ? "POST" : "GET",
        headers: {
          apikey: key,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(ANSWER_SECONDS * 1000),
      });
      raw = await response.text();
    } catch {
      throw new SyncError("offline", "No answer.");
    }
    if (response.status >= 500 || response.status === 408) throw new SyncError("offline", `No useful answer (${response.status}).`);
    let data: unknown = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { throw new SyncError("offline", "The answer cannot be read."); }
    // The auth server names its errors in `error_code`, PostgREST in `code`.
    const problem = (typeof data === "object" && data !== null ? data : {}) as { error_code?: unknown; code?: unknown };
    return { status: response.status, data, code: text(problem.error_code) || text(problem.code) };
  }

  const load = async (): Promise<Session | null> => (await session.get(SESSION) as Session | undefined) ?? null;

  async function keep(data: unknown): Promise<Session> {
    const d = data as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; user?: { id?: unknown; email?: unknown } } | null;
    if (!text(d?.access_token) || !text(d?.refresh_token) || !text(d?.user?.id)) throw new SyncError("offline", "The answer holds no session.");
    const fresh: Session = {
      access: text(d!.access_token), refresh: text(d!.refresh_token), user: { id: text(d!.user!.id), email: text(d!.user!.email) },
      // Counted from this device's clock, because `expires_at` is only right if both clocks agree.
      expires: now() + (Number(d!.expires_in) || 0) * 1000,
    };
    await session.set(SESSION, fresh);
    return fresh;
  }

  /** A token that still works, renewed if needed. `stale` is one that the server has just turned down. */
  const tokenFor = (user: User, stale?: string): Promise<string> => lock(async () => {
    const mine = await load();
    // Another account may have signed in since this sync began. Its token must not carry this user's records.
    if (mine?.user.id !== user.id) throw signedOut();
    if (mine.access !== stale && mine.expires > now() + EARLY_SECONDS * 1000) return mine.access;
    const answer = await call("/auth/v1/token?grant_type=refresh_token", { refresh_token: mine.refresh });
    if (answer.status === 429) throw new SyncError("offline", "Too many requests.");
    if (answer.status >= 400) {
      await session.delete(SESSION);
      throw signedOut();
    }
    return (await keep(answer.data)).access;
  });

  async function callAs(user: User, path: string, body?: object): Promise<unknown> {
    let token = await tokenFor(user);
    let answer = await call(path, body, token);
    if (answer.status === 401) {
      token = await tokenFor(user, token);
      answer = await call(path, body, token);
    }
    if (answer.status === 401) throw signedOut();
    if (answer.status === 429) throw new SyncError("offline", "Too many requests.");
    if (answer.status >= 400) throw new SyncError("refused", `Refused (${answer.code || answer.status}).`);
    return answer.data;
  }

  const auth: AuthProvider = {
    isStandIn: false,

    async sendLink(email) {
      const { status, code } = await call("/auth/v1/otp", { email: email.trim(), create_user: true });
      if (status === 429) throw new SyncError("too-many-emails", "Too many emails. Wait a minute and try again.");
      if (status >= 400) throw new SyncError("refused", code === "validation_failed" || code === "email_address_invalid" ? "Not an email address." : "No email was sent.");
    },

    // The link holds a hash that is exchanged here. A mail scanner that opens it only loads the page and uses nothing up,
    // and it also works in another browser than the one that asked.
    async completeLink(url) {
      const token_hash = URL.canParse(url) ? new URL(url).searchParams.get("token_hash") : null;
      if (!token_hash) return null;
      const { status, data } = await call("/auth/v1/verify", { type: "email", token_hash });
      if (status === 429) throw new SyncError("offline", "Too many requests.");
      if (status >= 400) throw new SyncError("link-invalid", "This link has been used or is too old. Ask for a new one.");
      return (await keep(data)).user;
    },

    async currentUser() {
      return (await load())?.user ?? null;
    },

    async signOut() {
      const mine = await load();
      await session.delete(SESSION);
      // `local` ends this session only. Offline it ends by itself, since nobody holds its refresh token any more.
      if (mine) await call("/auth/v1/logout?scope=local", {}, mine.access).catch(() => {});
    },

    async deleteAccount() {
      const mine = await load();
      if (!mine) throw signedOut();
      await callAs(mine.user, "/rest/v1/rpc/strata_delete_account", {});
      await session.delete(SESSION);
    },
  };

  const store: SyncStore = {
    isStandIn: false,

    async pull(user, cursor) {
      const rows = await callAs(user, `/rest/v1/strata_records?select=body,seq&seq=gt.${cursor}&order=seq.asc&limit=${PAGE}`) as { body: string; seq: number }[];
      return { changes: rows.map(read), cursor: rows.at(-1)?.seq ?? cursor, more: rows.length === PAGE };
    },

    async push(user, changes) {
      const rows = await callAs(user, "/rest/v1/rpc/strata_push", {
        changes: changes.map(({ record, version }) => ({ collection: record.collection, id: record.id, body: JSON.stringify(record), base: version })),
      }) as { seq: number | null }[];
      if (rows.length !== changes.length) throw new SyncError("offline", "The answer does not fit the question.");
      return rows.map((r) => r.seq);
    },
  };

  return { auth, store };
}

/** The body is text and not jsonb: jsonb cannot hold every string, and a song title can be any string. */
function read({ body, seq }: { body: string; seq: number }): Versioned {
  let record: unknown = null;
  try { record = JSON.parse(body); } catch { /* The engine skips what is not a record. */ }
  return { record: record as SyncRecord, version: seq };
}
