/**
 * Crate songs in the person's own Google Drive, wired to this browser: the split song, so that it plays on any device after
 * signing in, and the file it was made from. How it works is in lib/drive. Songs that come from here are never counted
 * in titles.ts, see docs/GOOGLE_BRANDING.md.
 */
import { Keeper, OFF, type Account, type DriveState, type Song } from "../drive/keeper.ts";
import type { KeyValue, Lock, User } from "../sync/types.ts";
import { driveKey, hasGoogle, leaveGoogle } from "./google.ts";
import { allSongs } from "./library.ts";
import { unpack } from "./parcel.ts";
import { fetchStored, play, readAll, shrink, sound, type Playing } from "./sound.ts";
import { Store } from "./store.ts";

export const drive = new Store<DriveState>(OFF);

// ---- originals on their way to Drive, in the browser's private file storage

const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("originals", { create: true });
const shelf = {
  /** Empty where the browser has no such storage, as in some private windows: then nothing was put there either. */
  async list() {
    const out: { id: string; at: number }[] = [];
    try {
      for await (const [id, h] of (await folder() as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) out.push({ id, at: (await h.getFile()).lastModified });
    } catch {}
    return out;
  },
  async get(id: string): Promise<Blob | null> {
    try {
      return await (await (await folder()).getFileHandle(id)).getFile();
    } catch {
      return null;
    }
  },
  async put(id: string, file: Blob) {
    const w = await (await (await folder()).getFileHandle(id, { create: true })).createWritable();
    await w.write(file);
    await w.close();
  },
  async drop(id: string) {
    await folder().then((f) => f.removeEntry(id)).catch(() => {});
  },
};

// ---- the keeper

const LEAVING = "drive/leaving";
let keeper: Keeper | null = null, box: KeyValue | null = null, soon = 0;
export function startDrive({ storage, user, busy, lock }: { storage: KeyValue; user: () => User | null; busy: () => boolean; lock?: Lock }) {
  box = storage;
  keeper = new Keeper({
    storage, user, busy, lock, shelf,
    key: driveKey,
    crate: async () => (await allSongs()).sort((a, b) => b.added - a.added).map(({ id, title, artist, fileName, audio }): Song => ({ id, title, artist, fileName, audio })),
    pack: shrink,
    // What lies in the account's own storage is moved over as it is, once it has been read and found whole.
    before: (id) => (id in sound.get().have ? async () => {
      const file = await fetchStored(id);
      unpack(await file.arrayBuffer());
      return file;
    } : null),
    get: drive.get, set: (patch) => drive.set(patch),
    later: () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(tendDrive, 60_000);
    },
  });
}
export const tendDrive = () => void keeper?.tend();
export const driveOn = async () => !!(await keeper?.linked());
export async function connectDrive(account: Account, anew: boolean) {
  await box!.delete(LEAVING);
  await keeper!.connect(account, anew);
}
export const resumeDrive = () => keeper?.resume();
export const closeDrive = () => keeper?.close();
/** Off on this device. The files stay in the person's Drive. True when Google withdrew the permission as well, if asked to. */
export async function leaveDrive(user: User | null, revoke = false): Promise<boolean> {
  if (!hasGoogle || !box) return false;
  await keeper!.disconnect(user);
  // Only the server can remove the key's cookie. If it does not answer now, it is asked again when the site opens next.
  await box.set(LEAVING, 1);
  const left = await leaveGoogle(revoke);
  if (left) await box.delete(LEAVING);
  return left?.revoked ?? false;
}
export async function finishLeaving() {
  if (await box?.get(LEAVING) && await leaveGoogle()) await box!.delete(LEAVING);
}

/** The person added this file: keep it for their Drive. Never gets in the way of splitting. */
export const keepOriginal = async (id: string, file: File) => keeper?.keep(id, file).catch(() => {});
export const dropDrive = async (id: string) => keeper?.drop(id);

export const inDrive = async (id: string) => (keeper ? keeper.has(id) : false);
export async function fetchDrive(id: string, ctx: BaseAudioContext, on: Playing, signal: AbortSignal) {
  const { response, size } = await keeper!.fetch(id, signal);
  await play(await readAll(response, size, on.progress), ctx, on, signal);
}
