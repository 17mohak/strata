/**
 * The sound of crate songs in the account, one file per song, so that they play on any device after signing in.
 * Sending happens by itself, one song at a time. Fetching happens when a song is opened. Only accounts that were given room
 * on the server send anything: see supabase/sound.sql. With Google Drive on, new songs go there instead (drive.ts), and what is
 * here already stays and can still be fetched.
 */
import { decode, mute } from "../audio/decode.ts";
import { STEMS, type Stem } from "../engine/types.ts";
import type { KeyValue, User } from "../sync/types.ts";
import { listCrate } from "./library.ts";
import { unpack, type Parcel } from "./parcel.ts";
import { Store } from "./store.ts";

export interface SoundState {
  /** bytes this account may store, 0 for none */
  limit: number;
  used: number;
  /** songs whose sound is in the account, with their size */
  have: Record<string, number>;
  /** the song on its way up */
  sending: string | null;
  problem: string | null;
}
const EMPTY: SoundState = { limit: 0, used: 0, have: {}, sending: null, problem: null };
export const sound = new Store<SoundState>(EMPTY);

/** What this file needs from the account. */
export interface Door {
  url: string;
  key: string;
  storage: KeyValue;
  user: () => User | null;
  /** a token that still works, or null */
  token: () => Promise<string | null>;
  /** true while the device has something better to do */
  busy: () => boolean;
  /** true when new songs go to the person's own Drive, so nothing more is sent here */
  elsewhere: () => Promise<boolean>;
}
let door: Door | null = null;
const BUCKET = "strata-sound", GONE = "sound/gone/", MB = 1e6, MAX = 45 * MB;
const wait = (s: number) => new Promise<void>((r) => setTimeout(r, s * 1000));

async function ask(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await door!.token();
  if (!token) throw new Error("Not signed in.");
  return fetch(door!.url + path, { ...init, headers: { apikey: door!.key, Authorization: `Bearer ${token}`, ...init.headers } });
}
async function json(path: string, body?: object, method = body ? "POST" : "GET"): Promise<unknown> {
  const r = await ask(path, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) });
  if (!r.ok) throw new Error(`The account's storage did not answer (${r.status}).`);
  return r.json();
}

/** Look at what the account holds. */
async function look(user: User) {
  const have: Record<string, number> = {}, page = 1000;
  for (let offset = 0; ; offset += page) {
    const rows = await json(`/storage/v1/object/list/${BUCKET}`, { prefix: user.id, limit: page, offset }) as { name: string; metadata: { size?: number } | null }[];
    for (const r of rows) have[r.name] = r.metadata?.size ?? 0;
    if (rows.length < page) break;
  }
  const [room] = await json("/rest/v1/strata_sound?select=bytes") as { bytes: number }[];
  if (door?.user()?.id !== user.id) return;
  sound.set({ have, limit: room?.bytes ?? 0, used: Object.values(have).reduce((a, b) => a + b, 0) });
}

const remove = (user: User, ids: string[]) => json(`/storage/v1/object/${BUCKET}`, { prefixes: ids.map((id) => `${user.id}/${id}`) }, "DELETE");

/** A crate song as one small file, made off the page's own thread. */
export function shrink(id: string): Promise<Blob> {
  return new Promise((ok, no) => {
    const w = new Worker(new URL("../work/pack.worker.ts", import.meta.url), { type: "module" });
    const end = (f: () => void) => {
      w.terminate();
      f();
    };
    w.onmessage = ({ data }: MessageEvent<{ file?: Blob; problem?: string }>) => end(() => data.file ? ok(data.file) : no(new Error(data.problem)));
    w.onerror = () => end(() => no(new Error("This browser cannot make the song smaller.")));
    w.postMessage(id);
  });
}

let running: Promise<void> | null = null, again = false;
/** Bring the account's sound up to date. Safe to call often. */
export function tendSound(): Promise<void> {
  again = true;
  return running ??= (async () => void (await (navigator.locks ? navigator.locks.request("strata-sound", tend) : tend())))().catch(() => {}).finally(() => {
    running = null;
  });
}
async function tend() {
  const failed = new Set<string>();
  while (again) {
    again = false;
    const user = door?.user();
    if (!user) return;
    try {
      const gone = (await door!.storage.keys(GONE + user.id)).map((k) => k.split("/").pop()!);
      if (gone.length) {
        await remove(user, gone);
        for (const id of gone) await door!.storage.delete(`${GONE}${user.id}/${id}`);
      }
      await look(user);
      sound.set({ problem: null });
    } catch (e) {
      return sound.set({ problem: (e as Error).message });
    }
    if (await door!.elsewhere()) continue;
    for (const c of await listCrate()) {
      const s = sound.get();
      if (!c.audio || c.id in s.have || failed.has(c.id) || s.used >= s.limit) continue;
      while (door!.busy()) await wait(3);
      if (door!.user()?.id !== user.id) return;
      sound.set({ sending: c.id });
      try {
        const file = await shrink(c.id);
        if (file.size > MAX) throw new Error(`${c.title} is too long to keep in the account.`);
        if (door!.user()?.id !== user.id || !(await listCrate()).some((x) => x.id === c.id)) continue;
        const r = await ask(`/storage/v1/object/${BUCKET}/${user.id}/${c.id}`, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } });
        // Another tab or device may have been faster, which is just as good.
        if (!r.ok && !/exists|Duplicate/i.test(await r.text())) throw new Error(`${c.title} could not be sent (${r.status}).`);
        sound.set((x) => ({ have: { ...x.have, [c.id]: file.size }, used: x.used + file.size }));
      } catch (e) {
        failed.add(c.id);
        sound.set({ problem: (e as Error).message });
      } finally {
        sound.set({ sending: null });
      }
    }
  }
}

export function startSound(d: Door) {
  door = d;
}
export const forgetSound = () => sound.set(EMPTY);

/** The song left the crate for good, so its sound leaves the account. Remembered until the server has done it. */
export async function dropSound(id: string) {
  const user = door?.user();
  if (!user) return;
  sound.set((s) => {
    const { [id]: size = 0, ...have } = s.have;
    return { have, used: s.used - size };
  });
  await door!.storage.set(`${GONE}${user.id}/${id}`, 1);
  tendSound();
}
/** Before an account is deleted: the server does not remove files along with it. Throws if they could not be removed. */
export async function clearSound() {
  const user = door?.user();
  if (!user) return;
  await look(user);
  const ids = Object.keys(sound.get().have);
  for (let i = 0; i < ids.length; i += 100) await remove(user, ids.slice(i, i + 100));
}

export interface Playing {
  progress: (k: number) => void;
  start: (p: Parcel) => void;
  layer: (s: Stem, pcm: [Int16Array, Int16Array]) => void;
}
const stored = async (id: string, signal?: AbortSignal) => {
  const user = door?.user();
  if (!user) throw new Error("Sign in to fetch this song.");
  const r = await ask(`/storage/v1/object/authenticated/${BUCKET}/${user.id}/${id}`, { signal });
  if (!r.ok) throw new Error(`The song could not be fetched (${r.status}).`);
  return r;
};
export const fetchStored = async (id: string) => (await stored(id)).blob();

export async function readAll(r: Response, size: number, progress: Playing["progress"]): Promise<ArrayBuffer> {
  const total = size || Number(r.headers.get("content-length")) || 0, chunks: Uint8Array<ArrayBuffer>[] = [], reader = r.body!.getReader();
  for (let got = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    if (total) progress(Math.min(1, got / total));
  }
  return new Blob(chunks).arrayBuffer();
}
/**
 * Layers are stored with room above them (HEADROOM), and a parcel holds them just so. Making that room once more would make the song quieter.
 * `frames` long, because the codec may add or drop a few at the end. A plain loop: Int16Array.from takes seconds and hundreds of MB for a song.
 */
export function asStored(x: Float32Array, frames = x.length): Int16Array {
  const out = new Int16Array(frames);
  for (let i = Math.min(frames, x.length) - 1; i >= 0; i--) out[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32768)));
  return out;
}
/** Unpack a song. The layers come one by one through `layer`, as they are decoded. */
export async function play(data: ArrayBuffer, ctx: BaseAudioContext, on: Playing, signal: AbortSignal) {
  const parcel = unpack(data);
  if (signal.aborted) return;
  on.start(parcel);
  let heard = false;
  for (const s of STEMS) {
    const sides = await decode(ctx, parcel.layers[s].buffer);
    if (signal.aborted) return;
    heard ||= !mute(sides);
    on.layer(s, sides.map((side) => asStored(side, parcel.frames)) as [Int16Array, Int16Array]);
  }
  if (!heard) throw new Error("This browser made silence of it.");
}
export const fetchSound = async (id: string, ctx: BaseAudioContext, on: Playing, signal: AbortSignal) =>
  play(await readAll(await stored(id, signal), sound.get().have[id], on.progress), ctx, on, signal);
