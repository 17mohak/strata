/**
 * Accounts and sync, wired to the crate. With NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_KEY set it talks to that
 * project; without them it runs on the stand-in, which keeps everything on this device and says so on screen.
 * What syncs: the crate list, analyses, corrections and cues. The sound goes separately: to the person's Google Drive if they
 * turned that on (drive.ts), or to the account itself if it was given room (sound.ts).
 */
import type { BarLevels } from "../engine/events.ts";
import type { Corrections } from "../engine/corrections.ts";
import { STEMS, type Analysis, type Relief, type Stem } from "../engine/types.ts";
import { SyncEngine, type SyncStatus } from "../sync/engine.ts";
import { createStandIn, type StandIn } from "../sync/standin.ts";
import { createSupabase } from "../sync/supabase.ts";
import type { KeyValue, Lock, SyncRecord, User } from "../sync/types.ts";
import type { Claim } from "../google/server.ts";
import { closeDrive, connectDrive, driveOn, finishLeaving, leaveDrive, resumeDrive, startDrive, tendDrive } from "./drive.ts";
import { arrival } from "./google.ts";
import { leaveStandIn } from "./movein.ts";
import { getSong, listCrate, putSong, removeSong, type CrateSong } from "./library.ts";
import { clearSound, forgetSound, startSound, tendSound } from "./sound.ts";
import { Store } from "./store.ts";

export interface AccountState {
  user: User | null;
  status: SyncStatus | null;
  standIn: boolean;
  /** the stand-in's undelivered email */
  link: string | null;
  /** counts crate changes that came from another device */
  arrived: number;
}
export const account = new Store<AccountState>({ user: null, status: null, standIn: true, link: null, arrived: 0 });

// ---- device storage for the sync engine

let db: Promise<IDBDatabase> | null = null;
const open = () => (db ??= new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open("strata-sync", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
}));
async function kv<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await open();
  return new Promise((ok, no) => {
    const t = d.transaction("kv", mode), r = f(t.objectStore("kv"));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
const storage: KeyValue = {
  get: (key) => kv<unknown>("readonly", (s) => s.get(key)),
  set: (key, value) => kv("readwrite", (s) => s.put(value, key)).then(() => {}),
  delete: (key) => kv("readwrite", (s) => s.delete(key)).then(() => {}),
  keys: (prefix) => kv("readonly", (s) => s.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`))).then((k) => k.map(String)),
};

const across = (name: string): Lock | undefined =>
  navigator.locks ? (work) => navigator.locks.request(name, work) as ReturnType<typeof work> : undefined;

// ---- songs as plain JSON and back

const each = <T, U>(o: Record<Stem, T>, f: (v: T) => U) => Object.fromEntries(STEMS.map((s) => [s, f(o[s])])) as Record<Stem, U>;
const half = (x: ArrayLike<number>) => Array.from(x, (v) => Math.round(v * 2) / 2);
const ms = (x: number) => Math.round(x * 1e4) / 1e4;

function analysisOut(a: Analysis, l: BarLevels) {
  const { relief: _, ...rest } = a;
  void _;
  return {
    analysis: JSON.parse(JSON.stringify({ ...rest, grid: { ...a.grid, beats: a.grid.beats.map(ms) } })) as unknown,
    levels: { bars: l.bars, mix: half(l.mix), db: each(l.db, half), on: each(l.on, (v) => Array.from(v)) },
  };
}
/** The picture of the ground stays with the sound, so a song from another device arrives flat. */
export function flatRelief(duration: number): Relief {
  const rate = 5, columns = Math.ceil(duration * rate), none = Object.fromEntries(STEMS.map((s) => [s, 0])) as Record<Stem, number>;
  return { rate, columns, bands: 1, level: each(none, () => new Float32Array(columns)), bandLevel: each(none, () => new Uint8Array(columns)) };
}

// ---- the engine

let engine: SyncEngine | null = null;
let standIn: StandIn | null = null;
/** true while signing out or deleting, when nothing may sign back in */
let leaving = false;

/** Call once in the browser. Returns something to tell the person, if the sign-in link did not work. */
export async function startAccount(busy: () => boolean = () => false): Promise<string | null> {
  if (engine) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_KEY;
  if (url && key) await (across("strata-sync") ?? ((work) => work()))(() => leaveStandIn(storage)).catch(() => {});
  const far = url && key ? createSupabase({ url, key, session: storage, lock: across("strata-session") }) : (standIn = createStandIn({ session: storage, lock: across("strata-session"), address: location.origin + location.pathname }));
  engine = new SyncEngine({ storage, ...far, lock: across("strata-sync") });
  account.set({ standIn: engine.isStandIn });
  if (url && key) startDrive({ storage, busy, user: () => engine!.user, lock: across("strata-drive") });
  if (url && key) startSound({ url, key, storage, busy, elsewhere: driveOn, user: () => engine!.user, token: async () => {
    const mine = () => storage.get("supabase/session") as Promise<{ access: string; expires: number; user: User } | undefined>;
    // The sync renews a token that is about to end, so let it, and take the new one.
    if (((await mine())?.expires ?? 0) < Date.now() + 60_000) await engine!.sync();
    const s = await mine();
    return s && s.user.id === engine!.user?.id ? s.access : null;
  } });
  engine.onStatus((status) => {
    account.set({ status, user: engine!.user });
    // The list goes first, so that no sound is ever stored for a song that the account does not know.
    if (!standIn && status.state === "synced" && !status.waiting) void tendSound().then(tendDrive);
    if (!engine!.user) closeDrive();
  });
  engine.onChange((records) => void arrive(records));
  const google = url && key ? await arrival() : null;
  let problem = google?.problem ?? null;
  try {
    if (google?.claim?.reason === "signin") await enterWithGoogle(google.claim);
    await engine.open(location.href);
    if (google?.claim) problem = await settleDrive(google.claim);
  } catch (e) {
    problem = (e as Error).message;
  }
  await resumeDrive()?.catch(() => {});
  void finishLeaving();
  const here = new URL(location.href);
  if (["token_hash", "type", "standin_token"].some((k) => here.searchParams.has(k))) {
    for (const k of ["token_hash", "type", "standin_token"]) here.searchParams.delete(k);
    history.replaceState(null, "", here);
  }
  account.set({ user: engine.user });
  // The sign-in link opens in a tab of its own, so a tab that was left waiting looks again when someone comes back to it.
  const wake = async () => {
    if (document.visibilityState !== "visible" || leaving) return;
    if (engine!.user) return void engine!.sync();
    if (await engine!.open().catch(() => null)) account.set({ user: engine!.user, link: null });
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("focus", wake);
  window.addEventListener("online", wake);
  return problem;
}

export async function sendLink(email: string) {
  await engine!.sendLink(email);
  account.set({ link: standIn?.auth.lastLink ?? null });
}
/** Hand Supabase a proof of who this is and keep the session it gives, in the same shape as lib/sync, so the engine finds itself signed in. */
async function enter(path: string, proof: object, wrong: (code: string) => string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, apikey = process.env.NEXT_PUBLIC_SUPABASE_KEY!;
  const r = await fetch(url + path, { method: "POST", headers: { apikey, "Content-Type": "application/json" }, body: JSON.stringify(proof) }).catch(() => null);
  if (!r || r.status >= 500) throw new Error("No answer. Check the connection and try again.");
  if (r.status === 429) throw new Error("Too many tries. Wait a minute.");
  const d = await r.json().catch(() => null) as { access_token?: string; refresh_token: string; expires_in: number; user: User; error_code?: string } | null;
  if (!r.ok || !d?.access_token) throw new Error(wrong(d?.error_code ?? ""));
  const keep = () => storage.set("supabase/session", { access: d.access_token, refresh: d.refresh_token, expires: Date.now() + d.expires_in * 1000, user: { id: d.user.id, email: d.user.email } });
  await (across("strata-session") ?? ((work) => work()))(keep);
}
/** The email also holds a code, for when the link opens in another browser than the one that waits: a mail app has its own. */
export async function signInWithCode(email: string, code: string) {
  if (!engine || standIn) return;
  await enter("/auth/v1/verify", { type: "email", email: email.trim(), token: code }, () => "That code is wrong or too old. Check it, or ask for a new email.");
  await engine.open();
  account.set({ user: engine.user, link: null });
}
/** Supabase checks Google's word itself. Someone who signed in by email with the same address before gets the same account. */
async function enterWithGoogle(c: Claim) {
  try {
    await enter("/auth/v1/token?grant_type=id_token", { provider: "google", id_token: c.idToken, access_token: c.access, nonce: c.nonce }, (code) =>
      code === "provider_disabled" ? "Google sign-in is not switched on yet. Sign in by email for now." : "Google sign-in did not go through. Try again, or sign in by email.");
  } catch (e) {
    await leaveDrive(null); // no account, so no key to anyone's Drive either
    throw e;
  }
}
/** After Google: turn Drive on if it was allowed. Returns something to tell the person when it was not. */
async function settleDrive(c: Claim): Promise<string | null> {
  if (!engine!.user) {
    await leaveDrive(null);
    return "Sign in first, then turn on Drive.";
  }
  if (c.drive) {
    await connectDrive(c, c.reason === "drive");
    tendDrive();
  }
  return !c.drive && c.reason === "drive" ? "Drive was not ticked on Google's screen, so it is still off." : null;
}
export async function signOut() {
  leaving = true;
  try {
    await leaveDrive(engine!.user);
    await engine!.signOut();
    await forgetVisitors();
  } finally {
    leaving = false;
  }
}
/** Returns something to tell the person, if Google still has to be told by them. */
export async function deleteAccount(): Promise<string | null> {
  leaving = true;
  try {
    const user = engine!.user, linked = await driveOn();
    await clearSound();
    await engine!.deleteAccount();
    const told = await leaveDrive(user, true);
    await forgetVisitors();
    // The songs that stay belong to no account now, so they count as made signed out.
    for (const c of await listCrate()) await mirror(c.id);
    return linked && !told ? "Your account is gone. Google did not answer, so remove Strata under Third-party connections in your Google account too." : null;
  } finally {
    leaving = false;
  }
}
export const syncNow = () => engine?.sync();

/** Signed out: songs split on this device stay. What only came from the account goes with it, sound too. */
async function forgetVisitors() {
  for (const c of await listCrate()) if (!c.audio || c.visitor) await removeSong(c.id);
  forgetSound();
  account.set((s) => ({ user: null, link: null, arrived: s.arrived + 1 }));
}

/** Copy a crate song's current state into the sync engine. Safe to call often: unchanged fields cost nothing. */
export async function mirror(id: string) {
  const s = await getSong(id);
  if (!s || !engine) return;
  try {
    await engine.put("crate", id, { title: s.title, artist: s.artist, fileName: s.fileName, added: s.added });
    await engine.put("analyses", id, analysisOut(s.analysis, s.levels));
    await engine.put("cues", id, { cue: ms(s.cue) });
    const c = s.corrections;
    await engine.put("corrections", id, { grid: c.grid ?? null, key: c.key ?? null, sections: c.sections ?? null, drops: c.drops ?? null });
  } catch {
    // The song is safe in the crate either way; the status line counts what could not be sent.
  }
}
export async function unmirror(id: string) {
  for (const c of ["crate", "analyses", "cues", "corrections"] as const) await engine?.remove(c, id);
}

/** Another device changed something: rebuild those songs in the local crate. */
async function arrive(records: SyncRecord[]) {
  for (const id of new Set(records.map((r) => r.id))) {
    const [crate, stored, cue, fixes] = await Promise.all((["crate", "analyses", "cues", "corrections"] as const).map((c) => engine!.get(c, id)));
    if (!crate) {
      await removeSong(id);
      continue;
    }
    if (!stored) continue; // its analysis is still on the way
    const old = await getSong(id), a = stored.analysis as Analysis, l = stored.levels as { bars: number; mix: number[]; db: Record<Stem, number[]>; on: Record<Stem, number[]> };
    const corrections = Object.fromEntries(Object.entries(fixes ?? {}).filter(([, v]) => v !== null)) as Corrections;
    await putSong({
      id, title: String(crate.title ?? ""), artist: String(crate.artist ?? ""), fileName: String(crate.fileName ?? ""), added: Number(crate.added) || 0,
      analysis: old?.audio ? old.analysis : { ...a, relief: flatRelief(a.duration) },
      levels: old?.audio ? old.levels : { bars: l.bars, mix: Float32Array.from(l.mix), db: each(l.db, (v) => Float32Array.from(v)), on: each(l.on, (v) => Uint8Array.from(v)) },
      corrections, cue: Number(cue?.cue) || 0, audio: old?.audio ?? false, visitor: old ? old.visitor : true, ...(old?.dna ? { dna: old.dna } : {}),
    } satisfies CrateSong);
  }
  account.set((s) => ({ arrived: s.arrived + 1 }));
}
