/**
 * Keeps records on the device and, when someone is signed in, in step with their account.
 *
 * Reading and writing always work on the device first, so they never wait for a network. A change is marked as queued.
 * A sync pulls what is new, merges it in, and pushes what the server does not have yet. The queue holds which records
 * changed, not how: records merge by themselves, so sending one twice or late does no harm.
 *
 * Each account has its own space on the device, and there is one for the time before anyone signs in. Signing in moves
 * what was made signed out into the account. Nothing of one account is ever sent to another.
 */
import { HybridClock } from "./clock.ts";
import { check, isRecord } from "./guard.ts";
import { edit, exists, merge, remove, same, valuesOf } from "./merge.ts";
import { SyncError } from "./types.ts";
import type { AuthProvider, Collection, KeyValue, Lock, SyncRecord, SyncStore, User, Versioned } from "./types.ts";

export type SyncStatus = {
  /** Ready to show. */
  text: string;
  /** Changes that the server does not have yet. */
  waiting: number;
  /** Records that were not sent because they look like audio or are too large. They stay on the device. */
  refused: number;
} & Now;
type Now = { state: "signed-out" | "syncing" | "synced" } | { state: "offline"; retryInSeconds: number };

export interface SyncOptions {
  storage: KeyValue;
  auth: AuthProvider;
  store: SyncStore;
  /** With several tabs open, pass `(work) => navigator.locks.request("strata-sync", work)`. */
  lock?: Lock;
  /** For tests. */
  clock?: HybridClock;
  schedule?: (work: () => void, seconds: number) => () => void;
}

const SPACE = "sync/space";
const SIGNED_OUT = "signed-out";
const SOON = 2;                    // seconds after a change, so that a dragged cue is not sent at every step
const ROUNDS = 5;
const BATCH = 20;
const STAY = "Changes stay on this device.";

export const oneAtATime = (): Lock => {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const mine = last.then(work, work);
    last = mine.catch(() => {});
    return mine;
  };
};

const later = (work: () => void, seconds: number): (() => void) => {
  const timer = setTimeout(work, seconds * 1000);
  return () => clearTimeout(timer);
};

const spaceOf = (user: User): string => `user-${user.id}`;
const keyOf = (record: { collection: string; id: string }): string => `${record.collection}/${record.id}`;

export class SyncEngine {
  readonly #storage: KeyValue;
  readonly #auth: AuthProvider;
  readonly #store: SyncStore;
  readonly #lock: Lock;
  readonly #clock: HybridClock;
  readonly #schedule: (work: () => void, seconds: number) => () => void;
  readonly #statusListeners = new Set<(status: SyncStatus) => void>();
  readonly #changeListeners = new Set<(records: SyncRecord[]) => void>();

  #space = SIGNED_OUT;
  #user: User | null = null;
  #status: SyncStatus = { state: "signed-out", text: `Signed out. ${STAY}`, waiting: 0, refused: 0 };
  #running: Promise<SyncStatus> | null = null;
  #cancelTimer = (): void => {};
  #failures = 0;

  constructor({ storage, auth, store, lock = oneAtATime(), clock = new HybridClock(), schedule = later }: SyncOptions) {
    this.#storage = storage;
    this.#auth = auth;
    this.#store = store;
    this.#lock = lock;
    this.#clock = clock;
    this.#schedule = schedule;
  }

  get isStandIn(): boolean { return this.#auth.isStandIn || this.#store.isStandIn; }
  get status(): SyncStatus { return this.#status; }
  get user(): User | null { return this.#user; }

  /**
   * Call once when the app starts, with the page's address, which may be the one from a sign-in email. If that link does
   * not work it throws a SyncError to show. The engine is ready all the same.
   */
  async open(url = ""): Promise<User | null> {
    this.#space = String(await this.#storage.get(SPACE) ?? SIGNED_OUT);
    let problem: unknown;
    const arrived = await this.#auth.completeLink(url).catch((error: unknown) => { problem = error; return null; });
    const user = arrived ?? await this.#auth.currentUser();
    if (user) await this.#enter(user);
    // A link that is too old must not get in the way of someone who is signed in already.
    if (problem) throw problem;
    return user;
  }

  sendLink(email: string): Promise<void> {
    return this.#auth.sendLink(email);
  }

  /** Sends what is waiting, then clears the account's data from this device. What could not be sent is kept for next time. */
  async signOut(): Promise<void> {
    if (this.#user) await this.sync();
    await this.#auth.signOut();
    await this.#leave("if sent");
  }

  /** Deletes the account on the server and its data on this device. */
  async deleteAccount(): Promise<void> {
    const user = this.#user;
    if (!user) throw new SyncError("signed-out", "Not signed in.");
    this.#user = null;             // no sync may start now and put something back
    await this.#running;
    try {
      await this.#auth.deleteAccount();
    } catch (error) {
      this.#user = user;
      throw error;
    }
    await this.#leave("in any case");
  }

  onStatus(listener: (status: SyncStatus) => void): () => void {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  /** Reports records that another device has changed. */
  onChange(listener: (records: SyncRecord[]) => void): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  /** Creates a record or changes fields of it. Refuses anything that could be audio. */
  async put(collection: Collection, id: string, values: Record<string, unknown>): Promise<void> {    await this.#lock(async () => {
      const entry = await this.#load(this.#space, keyOf({ collection, id }));
      const record = edit(entry?.record, collection, id, values, (seen) => this.#clock.next(seen));
      if (record === entry?.record) return;
      if (!isRecord(record)) throw new SyncError("refused", "Not synced: the name of the record is empty or too long.");
      check(record.fields);
      await this.#save(this.#space, { record, version: entry?.version ?? 0 }, true);
    });
    this.#wake(SOON);
  }

  async remove(collection: Collection, id: string): Promise<void> {
    await this.#lock(async () => {
      const entry = await this.#load(this.#space, keyOf({ collection, id }));
      if (!exists(entry?.record)) return;
      await this.#save(this.#space, { record: remove(entry.record, (seen) => this.#clock.next(seen)), version: entry.version }, true);
    });
    this.#wake(SOON);
  }

  async get(collection: Collection, id: string): Promise<Record<string, unknown> | undefined> {
    const entry = await this.#load(this.#space, keyOf({ collection, id }));
    return exists(entry?.record) ? valuesOf(entry.record) : undefined;
  }

  async list(collection: Collection): Promise<{ id: string; values: Record<string, unknown> }[]> {
    const entries = await this.#all(this.#space, `${collection}/`);
    return entries.filter((e) => exists(e.record)).map((e) => ({ id: e.record.id, values: valuesOf(e.record) }));
  }

  /** Syncs now. Call it when the page gets the focus and when the connection returns. Never throws. */
  sync(): Promise<SyncStatus> {
    return this.#running ??= this.#run().finally(() => { this.#running = null; });
  }

  /** Stops the timers. */
  close(): void {
    this.#cancelTimer();
  }

  async #run(): Promise<SyncStatus> {
    const user = this.#user;
    this.#cancelTimer();
    if (!user) return this.#show({ state: "signed-out" });
    await this.#show({ state: "syncing" });
    try {
      for (let round = 1; ; round++) {
        await this.#pull(user);
        if (await this.#push(user)) break;
        // Another device was faster. Its version has to be merged in first.
        if (round === ROUNDS) throw new SyncError("offline", "Too many changes at once");
      }
      this.#failures = 0;
      const status = await this.#show({ state: "synced" });
      if (status.waiting > 0) this.#wake(SOON);        // changed while the sync was under way
      return status;
    } catch (error) {
      if (error instanceof SyncError && error.code === "signed-out") {
        this.#user = null;
        return this.#show({ state: "signed-out" });
      }
      const seconds = Math.min(300, 5 * 2 ** this.#failures++) * (1 - Math.random() / 2);
      this.#wake(seconds);
      const refused = error instanceof SyncError && error.code === "refused";
      return this.#show({ state: "offline", retryInSeconds: Math.round(seconds) }, refused ? "Sync was refused." : "Sync does not answer.");
    }
  }

  async #pull(user: User): Promise<void> {
    const space = spaceOf(user);
    for (let more = true; more;) {
      const from = Number(await this.#storage.get(`sync/${space}/cursor`)) || 0;
      const page = await this.#store.pull(user, from);
      const news: SyncRecord[] = [];
      await this.#lock(async () => {
        for (const { record, version } of page.changes) {
          if (!isRecord(record)) continue;
          const mine = (await this.#load(space, keyOf(record)))?.record;
          const merged = mine ? merge(mine, record) : record;
          await this.#save(space, { record: merged, version }, !same(merged, record));
          if (!mine || !same(merged, mine)) news.push(merged);
        }
        await this.#storage.set(`sync/${space}/cursor`, page.cursor);
      });
      if (news.length && space === this.#space) for (const listener of this.#changeListeners) listener(news);
      more = page.more;
    }
  }

  /** Returns false when the server had a newer version of something. */
  async #push(user: User): Promise<boolean> {
    const space = spaceOf(user);
    const sendable = (await this.#queued(space)).filter(isSendable);
    let clean = true;
    for (let i = 0; i < sendable.length; i += BATCH) {
      const batch = sendable.slice(i, i + BATCH);
      const versions = await this.#store.push(user, batch);
      await this.#lock(async () => {
        for (const [k, sent] of batch.entries()) {
          const version = versions[k] ?? null;
          if (version === null) { clean = false; continue; }
          const now = await this.#load(space, keyOf(sent.record));
          if (now) await this.#save(space, { record: now.record, version }, !same(now.record, sent.record));
        }
      });
    }
    return clean;
  }

  async #enter(user: User): Promise<void> {
    const space = spaceOf(user);
    await this.#lock(async () => {
      if (this.#space === SIGNED_OUT) {
        // Copied first, cleared after. If the page closes half way, doing it again gives the same result.
        for (const { record } of await this.#all(SIGNED_OUT)) {
          const entry = await this.#load(space, keyOf(record));
          await this.#save(space, { record: entry ? merge(entry.record, record) : record, version: entry?.version ?? 0 }, true);
        }
        await this.#clear(SIGNED_OUT);
      }
      await this.#move(space);
    });
    this.#user = user;
    this.#wake(0);
  }

  async #leave(clear: "if sent" | "in any case"): Promise<void> {
    this.#user = null;
    this.#cancelTimer();
    await this.#lock(async () => {
      const space = this.#space;
      if (space !== SIGNED_OUT && (clear === "in any case" || !(await this.#queued(space)).length)) await this.#clear(space);
      await this.#move(SIGNED_OUT);
    });
    await this.#show({ state: "signed-out" });
  }

  async #move(space: string): Promise<void> {
    await this.#storage.set(SPACE, space);
    this.#space = space;
  }

  #wake(seconds: number): void {
    if (!this.#user) return;
    this.#cancelTimer();
    this.#cancelTimer = this.#schedule(() => void this.sync(), seconds);
  }

  async #show(now: Now, problem = ""): Promise<SyncStatus> {
    const queued = await this.#queued(this.#space);
    const refused = queued.filter((e) => !isSendable(e)).length;
    const waiting = queued.length - refused;
    const text = [
      this.isStandIn ? "Stand-in. Nothing leaves this device."
        : { "signed-out": `Signed out. ${STAY}`, syncing: "Syncing.", synced: "Synced.", offline: problem }[now.state],
      ...(now.state === "offline" && waiting ? [`${count(waiting, "change")} waiting.`] : []),
      ...(refused ? [`${count(refused, "record")} kept on this device: too large.`] : []),
    ].join(" ");
    this.#status = { ...now, text, waiting, refused };
    for (const listener of this.#statusListeners) listener(this.#status);
    return this.#status;
  }

  async #load(space: string, key: string): Promise<Versioned | undefined> {
    return await this.#storage.get(`sync/${space}/record/${key}`) as Versioned | undefined;
  }

  /** The mark is set before the record and cleared after it. A page that closes in between sends once too often, never too seldom. */
  async #save(space: string, entry: Versioned, queued: boolean): Promise<void> {
    const key = keyOf(entry.record);
    if (queued) await this.#storage.set(`sync/${space}/queue/${key}`, 1);
    await this.#storage.set(`sync/${space}/record/${key}`, entry);
    if (!queued) await this.#storage.delete(`sync/${space}/queue/${key}`);
  }

  async #all(space: string, prefix = ""): Promise<Versioned[]> {
    const keys = await this.#storage.keys(`sync/${space}/record/${prefix}`);
    const entries = await Promise.all(keys.map((key) => this.#storage.get(key)));
    return entries.filter((e): e is Versioned => e !== undefined);
  }

  async #queued(space: string): Promise<Versioned[]> {
    const prefix = `sync/${space}/queue/`;
    const keys = await this.#storage.keys(prefix);
    const entries = await Promise.all(keys.map((key) => this.#load(space, key.slice(prefix.length))));
    return entries.filter((e) => e !== undefined);
  }

  async #clear(space: string): Promise<void> {
    for (const key of await this.#storage.keys(`sync/${space}/`)) await this.#storage.delete(key);
  }
}

/** The last gate. Storage may hold what another version of the app put there. */
function isSendable({ record }: Versioned): boolean {
  try {
    check(record.fields);
    return isRecord(record);
  } catch {
    return false;
  }
}

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;
