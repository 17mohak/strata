/**
 * The crate: songs this browser has split. Analyses, corrections and cues live in IndexedDB; the audio lives
 * in the browser's private file storage. What goes to the account from here: account.ts and sound.ts. A song is known by the hash of its file,
 * so dropping the same file again opens instantly.
 */
import type { BarLevels } from "../engine/events.ts";
import { correct, type Corrections } from "../engine/corrections.ts";
import { STEMS, type Analysis, type Stem } from "../engine/types.ts";

export interface CrateSong {
  /** first 32 hex digits of the file's SHA-256 */
  id: string;
  title: string;
  artist: string;
  fileName: string;
  added: number;
  analysis: Analysis;
  levels: BarLevels;
  corrections: Corrections;
  cue: number;
  /** false once the audio was cleared to make room; the analysis stays */
  audio: boolean;
  /** came from the account, not from a file on this device, so it leaves when that person signs out */
  visitor?: boolean;
  /** match fingerprint, added by the DNA stage */
  dna?: number[];
}
export type CrateEntry = Pick<CrateSong, "id" | "title" | "artist" | "added" | "audio" | "visitor"> & { bpm: number; key: string; camelot: string; duration: number };

const DB = "strata", STORE = "songs";
let opened: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (opened ??= new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => {
      opened = null;
      no(r.error);
    };
  }));
}
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((ok, no) => {
    const r = f(db.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

export async function hashFile(data: ArrayBuffer): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(h.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const getSong = (id: string) => run<CrateSong | undefined>("readonly", (s) => s.get(id));
export const allSongs = () => run<CrateSong[]>("readonly", (s) => s.getAll());
export const putSong = (song: CrateSong) => run("readwrite", (s) => s.put(song));

/** A saved song as the deck shows it: the engine's answer with the person's corrections on top. */
export const asShown = (s: CrateSong) => correct(s, s.corrections ?? {});

export async function listCrate(): Promise<CrateEntry[]> {
  const all = await allSongs();
  return all.sort((a, b) => b.added - a.added).map((s) => {
    const { id, title, artist, added, audio, visitor } = s, a = asShown(s).analysis;
    return { id, title, artist, added, audio, visitor, bpm: a.grid.bpm, key: a.key.name, camelot: a.key.camelot, duration: a.duration };
  });
}

export async function updateSong(id: string, patch: Partial<CrateSong>) {
  const s = await getSong(id);
  if (s) await putSong({ ...s, ...patch });
}

// ---- audio

const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("stems", { create: true });

/** Stereo int16, left then right, one file per layer. */
export async function saveAudio(id: string, read: (slot: number) => Promise<[Int16Array, Int16Array]>): Promise<boolean> {
  try {
    const dir = await (await folder()).getDirectoryHandle(id, { create: true });
    for (let k = 0; k < STEMS.length; k++) {
      const [l, r] = await read(k);
      const w = await (await dir.getFileHandle(`${STEMS[k]}.pcm`, { create: true })).createWritable();
      await w.write(l as Int16Array<ArrayBuffer>);
      await w.write(r as Int16Array<ArrayBuffer>);
      await w.close();
    }
    return true;
  } catch {
    await dropAudio(id);
    return false; // out of space or no storage: the song still plays now, it just will not open instantly next time
  }
}

export async function loadLayer(id: string, s: Stem): Promise<[Int16Array, Int16Array]> {
  const dir = await (await folder()).getDirectoryHandle(id);
  const b = await (await (await dir.getFileHandle(`${s}.pcm`)).getFile()).arrayBuffer(), n = b.byteLength >> 2;
  return [new Int16Array(b.slice(0, n * 2)), new Int16Array(b.slice(n * 2))];
}
export async function loadAudio(id: string): Promise<Record<Stem, [Int16Array, Int16Array]> | null> {
  try {
    const out = {} as Record<Stem, [Int16Array, Int16Array]>;
    for (const s of STEMS) out[s] = await loadLayer(id, s);
    return out;
  } catch {
    return null;
  }
}

async function dropAudio(id: string) {
  await folder().then((f) => f.removeEntry(id, { recursive: true })).catch(() => {});
}
export async function removeSong(id: string) {
  await run("readwrite", (s) => s.delete(id));
  await dropAudio(id);
}

/** Free audio of the oldest songs until at least `bytes` fit. Their analyses stay. */
export async function makeRoom(bytes: number, keep: string) {
  const free = async () => {
    const e = await navigator.storage.estimate();
    return (e.quota ?? 0) - (e.usage ?? 0);
  };
  const old = (await allSongs()).filter((s) => s.audio && s.id !== keep).sort((a, b) => a.added - b.added);
  while ((await free()) < bytes * 1.1 && old.length) {
    const s = old.shift()!;
    await dropAudio(s.id);
    await putSong({ ...s, audio: false });
  }
}
