/**
 * Keeps the crate and the person's Google Drive in step: sends what is new, one file at a time, finds what other devices sent,
 * and bins what was removed. Nothing is ever deleted for good, and nothing that vanished from Drive is put back by itself.
 *
 * What it needs from the browser comes in as `hands`, so that all of this can be tested without one: lib/state/drive.ts.
 */
import type { KeyValue, Lock, User } from "../sync/types.ts";
import { createDrive, DriveError, kindOf, safeFile, safeName, type Drive, type DriveSong, type Inventory, type Role } from "./client.ts";

export interface DriveState {
  /** whose Drive it is, null while Drive is off on this device */
  email: string | null;
  /** songs with files in the Drive, by song id */
  have: Record<string, DriveSong>;
  /** songs that were in the Drive once and are not any more */
  lost: Record<string, true>;
  /** the song on its way up */
  sending: string | null;
  /** songs that still have something to send */
  waiting: number;
  problem: string | null;
}
export const OFF: DriveState = { email: null, have: {}, lost: {}, sending: null, waiting: 0, problem: null };

export interface Song { id: string; title: string; artist: string; fileName: string; audio: boolean }
/** The Google account that was connected, as the server tells it. */
export interface Account { sub: string; email: string }
export interface Hands {
  storage: KeyValue;
  user: () => User | null;
  /** true while the device has something better to do */
  busy: () => boolean;
  crate: () => Promise<Song[]>;
  /** the split song as one file, made from what is on this device */
  pack: (id: string) => Promise<Blob>;
  /** the split song from where it was kept before Drive, or null when it was not */
  before: (id: string) => (() => Promise<Blob>) | null;
  /** originals that wait on this device until they are sent */
  shelf: {
    list: () => Promise<{ id: string; at: number }[]>;
    get: (id: string) => Promise<Blob | null>;
    put: (id: string, file: Blob) => Promise<void>;
    drop: (id: string) => Promise<void>;
  };
  /** A token for the next hour. "none": this browser holds no key. "withdrawn": Google does not take it any more. Null: no answer. */
  key: () => Promise<(Account & { access: string; seconds: number }) | "none" | "withdrawn" | null>;
  get: () => DriveState;
  set: (patch: Partial<DriveState>) => void;
  /** One tab at a time, or two would send the same song. */
  lock?: Lock;
  /** Drive did not answer: call `tend` again in a while. */
  later?: () => void;
  /** For tests. */
  fetch?: typeof fetch;
  wait?: (seconds: number) => Promise<void>;
  now?: () => number;
}

const FRESH = 60_000;              // a list of the Drive is trusted this long
const DAY = 24 * 3_600_000;
const link = (u: User) => `drive/link/${u.id}`, gone = (u: User) => `drive/gone/${u.id}/`, seen = (u: User, a: Account) => `drive/seen/${u.id}/${a.sub}`;

export class Keeper {
  readonly #hands: Hands;
  readonly #drive: Drive;
  readonly #now: () => number;
  readonly #wait: (seconds: number) => Promise<void>;
  #pass: (Account & { access: string; until: number }) | null = null;
  #found: { user: string; sub: string; at: number; all: Inventory } | null = null;
  #looking: Promise<Inventory | null> | null = null;
  #running: Promise<void> | null = null;
  #again = false;

  constructor(hands: Hands) {
    this.#hands = hands;
    this.#now = hands.now ?? Date.now;
    this.#wait = hands.wait ?? ((s) => new Promise((r) => setTimeout(r, s * 1000)));
    this.#drive = createDrive({ token: (stale) => this.#token(stale), ...(hands.fetch ? { fetch: hands.fetch } : {}), ...(hands.wait ? { wait: hands.wait } : {}) });
  }

  // ---- on and off

  /** The account whose Drive this person uses on this device. */
  async linked(): Promise<Account | null> {
    const user = this.#hands.user();
    return user ? (await this.#hands.storage.get(link(user)) as Account | undefined) ?? null : null;
  }
  /** The site was opened: show at once that Drive is on, before anyone has asked Google. */
  async resume(): Promise<void> {
    const account = await this.linked();
    if (account) this.#hands.set({ email: account.email });
  }
  /** `anew`: they pressed Turn on Drive, so songs that had vanished from the Drive are sent again too. */
  async connect(account: Account, anew = false): Promise<void> {
    const user = this.#hands.user();
    if (!user) return;
    this.#forget();
    if (anew) await this.#hands.storage.delete(seen(user, account));
    await this.#hands.storage.set(link(user), { sub: account.sub, email: account.email });
    this.#hands.set({ ...OFF, email: account.email });
  }
  /** Off on this device. What is in the Drive stays there. */
  async disconnect(user = this.#hands.user()): Promise<void> {
    if (user) await this.#hands.storage.delete(link(user));
    for (const { id } of await this.#hands.shelf.list()) await this.#hands.shelf.drop(id);
    this.close();
  }
  /** Nobody is signed in any more. */
  close(): void {
    this.#forget();
    this.#hands.set(OFF);
  }
  #forget() {
    [this.#pass, this.#found, this.#looking] = [null, null, null];
  }

  async #token(stale?: string): Promise<string> {
    if (this.#pass && this.#pass.access !== stale && this.#pass.until > this.#now()) return this.#pass.access;
    const account = await this.linked(), got = await this.#hands.key();
    if (!got) throw new DriveError("offline", "Google does not answer.");
    if (got === "withdrawn") throw new DriveError("signed-out", "Google no longer lets Strata reach your Drive. You can turn it on again.");
    // Another person used this browser in between, so the key in it is theirs.
    if (got === "none" || got.sub !== account?.sub) throw new DriveError("signed-out", "Drive is no longer connected on this device. You can turn it on again.");
    this.#pass = { ...got, until: this.#now() + (got.seconds - 60) * 1000 };
    return got.access;
  }

  // ---- what is there

  /** The list of what the Drive holds. Null while Drive is off. */
  #look(force = false): Promise<Inventory | null> {
    return this.#looking ??= (async () => {
      const user = this.#hands.user(), account = await this.linked();
      if (!user || !account) return null;
      const f = this.#found;
      if (!force && f && f.user === user.id && f.sub === account.sub && this.#now() - f.at < FRESH) return f.all;
      const all = await this.#drive.look();
      if (this.#hands.user()?.id !== user.id) return null;
      this.#found = { user: user.id, sub: account.sub, at: this.#now(), all };
      const once = new Set(await this.#hands.storage.get(seen(user, account)) as string[] | undefined ?? []), lost: DriveState["lost"] = {};
      for (const id of once) if (!all.songs[id]?.split) lost[id] = true;
      for (const [id, s] of Object.entries(all.songs)) if (s.split) once.add(id);
      await this.#hands.storage.set(seen(user, account), [...once]);
      this.#hands.set({ email: account.email, lost });
      this.#show(all);
      return all;
    })().finally(() => { this.#looking = null; });
  }
  #show(all: Inventory) {
    this.#hands.set({ have: Object.fromEntries(Object.entries(all.songs).filter(([, s]) => s.split || s.original).map(([id, s]) => [id, { ...s }])) });
  }
  async #unsee(id: string) {
    const user = this.#hands.user(), account = await this.linked();
    if (!user || !account) return;
    const once = await this.#hands.storage.get(seen(user, account)) as string[] | undefined ?? [];
    if (once.includes(id)) await this.#hands.storage.set(seen(user, account), once.filter((x) => x !== id));
    this.#hands.set({ lost: Object.fromEntries(Object.entries(this.#hands.get().lost).filter(([k]) => k !== id)) });
  }

  /** Whether the split song can be fetched from the Drive. Looks first if it has not looked lately. Null when Drive does not answer. */
  async has(id: string): Promise<boolean | null> {
    try {
      return !!(await this.#look())?.songs[id]?.split;
    } catch {
      return this.#found ? !!this.#found.all.songs[id]?.split : null;
    }
  }
  async fetch(id: string, signal?: AbortSignal): Promise<{ response: Response; size: number }> {
    const all = await this.#look(), split = all?.songs[id]?.split;
    if (!split) throw new DriveError("missing", "The file is no longer in your Google Drive.");
    try {
      return { response: await this.#drive.fetchFile(split.file, signal), size: split.size };
    } catch (e) {
      if (e instanceof DriveError && e.code === "missing") await this.#look(true).catch(() => null);
      throw e;
    }
  }

  // ---- what comes and goes

  /** Someone added this file. It waits on the device until it is in the Drive. */
  async keep(id: string, file: Blob): Promise<void> {
    if (!(await this.linked())) return;
    if (!this.#found?.all.songs[id]?.original) await this.#hands.shelf.put(id, file);
    await this.#unsee(id); // adding a song again is how to put it back into the Drive
  }
  /** The song left the crate for good. Remembered until its files are in Drive's bin. */
  async drop(id: string): Promise<void> {
    const user = this.#hands.user();
    await this.#hands.shelf.drop(id);
    if (!user || !(await this.linked())) return;
    await this.#hands.storage.set(gone(user) + id, 1);
    const { [id]: _, ...have } = this.#hands.get().have;
    void _;
    this.#hands.set({ have });
    void this.tend();
  }

  /** Bring everything up to date. Safe to call often. */
  tend(): Promise<void> {
    this.#again = true;
    return this.#running ??= (this.#hands.lock ?? ((work) => work()))(() => this.#tend()).finally(() => { this.#running = null; });
  }
  async #tend(): Promise<void> {
    const { storage, shelf, user: who, set } = this.#hands, failed = new Set<string>(), once = new Set<string>();
    while (this.#again) {
      this.#again = false;
      const user = who();
      if (!user) return;
      const same = () => who()?.id === user.id;
      try {
        const all = await this.#look(true); // another tab or device may just have sent something
        if (!all) return set({ ...OFF, problem: this.#hands.get().problem }); // why it went off stays readable
        set({ problem: null });
        const crate = await this.#hands.crate(), there = new Set(crate.map((c) => c.id));

        for (const key of await storage.keys(gone(user))) {
          const id = key.slice(gone(user).length), s = all.songs[id];
          if (!there.has(id) && s) {
            // The two files and not the folder: something of the person's own may lie next to them, and Strata could not see it.
            for (const role of ["split", "original"] as const) if (s[role]) {
              await this.#drive.bin(s[role].file);
              delete s[role];
            }
            await this.#unsee(id);
            this.#show(all);
          }
          await storage.delete(key);
        }

        const shelved = await shelf.list(), jobs = crate.flatMap((c) => {
          const s = all.songs[c.id], roles: Role[] = [];
          if (!s?.split && !this.#hands.get().lost[c.id] && (c.audio || this.#hands.before(c.id))) roles.push("split");
          if (!s?.original && shelved.some((x) => x.id === c.id)) roles.push("original");
          return roles.length && !failed.has(c.id) ? [{ c, roles }] : [];
        });
        for (const x of shelved) if (all.songs[x.id]?.original || (!there.has(x.id) && this.#now() - x.at > DAY)) await shelf.drop(x.id);

        for (const [k, { c, roles }] of jobs.entries()) {
          set({ waiting: jobs.length - k });
          for (const role of roles) {
            while (this.#hands.busy()) await this.#wait(3);
            if (!same() || !(await this.linked())) return;
            if (!(await this.#hands.crate()).some((x) => x.id === c.id)) break; // removed meanwhile
            set({ sending: c.id });
            try {
              await this.#send(all, c, role);
            } catch (e) {
              if (e instanceof DriveError && ["offline", "signed-out", "full"].includes(e.code)) throw e;
              // The folder went missing under our feet. Look again, once.
              if (e instanceof DriveError && e.code === "missing" && !once.has(c.id)) {
                once.add(c.id);
                this.#found = null;
                this.#again = true;
              } else {
                failed.add(c.id);
                set({ problem: `${c.title} is not in your Drive yet. ${(e as Error).message}` });
              }
              break;
            } finally {
              set({ sending: null });
            }
          }
          if (!this.#found) break;
        }
        set({ waiting: 0 });
      } catch (e) {
        if (!same()) return;
        if (e instanceof DriveError && e.code === "signed-out") {
          await storage.delete(link(user));
          this.#forget();
          return set({ ...OFF, problem: e.message });
        }
        const code = e instanceof DriveError ? e.code : null;
        if (code === "offline") this.#hands.later?.();
        return set({
          email: (await this.linked())?.email ?? null,
          problem: code === "full" ? "Your Google Drive is full. Make room there, then press SYNC NOW." : `${(e as Error).message}${code === "offline" ? " Strata tries again by itself." : ""}`,
        });
      }
    }
  }
  async #send(all: Inventory, c: Song, role: Role) {
    const { shelf } = this.#hands, file = role === "original" ? await shelf.get(c.id) : await (this.#hands.before(c.id) ?? (() => this.#hands.pack(c.id)))();
    if (!file) return;
    const name = safeName([c.artist, c.title].filter(Boolean).join(" - ")), s = (all.songs[c.id] ??= {});
    all.root ??= await this.#drive.makeRoot();
    s.folder ??= await this.#drive.makeFolder(all.root, c.id, name);
    s[role] = await this.#drive.upload(file, role === "original"
      ? { name: safeFile(c.fileName || name), folder: s.folder, song: c.id, role, kind: kindOf(c.fileName) }
      : { name: `${name}.strata`, folder: s.folder, song: c.id, role, kind: "application/octet-stream" });
    if (role === "original") await shelf.drop(c.id);
    else await this.#see(c.id);
    this.#show(all);
  }
  async #see(id: string) {
    const user = this.#hands.user(), account = await this.linked();
    if (!user || !account) return;
    const once = new Set(await this.#hands.storage.get(seen(user, account)) as string[] | undefined ?? []);
    await this.#hands.storage.set(seen(user, account), [...once.add(id)]);
  }
}
