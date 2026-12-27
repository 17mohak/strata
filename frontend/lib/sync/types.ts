/** Hybrid logical time as text, see clock.ts. Later moments compare greater with `<`. */
export type Stamp = string;

export type Collection = "analyses" | "corrections" | "cues" | "crate";

/**
 * One synced thing. Every field carries the moment it was last written, so two devices can edit different fields of
 * the same record and keep both edits. A record is there while `born` is later than `deleted`.
 */
export interface SyncRecord {
  collection: string;              // a Collection, or one that a newer version of the app has added
  id: string;
  born: Stamp;
  deleted: Stamp | null;           // the tombstone. It stays, or a device that was offline would bring the record back.
  fields: Record<string, Field>;
}
export interface Field { value: unknown; at: Stamp }     // value is plain JSON, see guard.ts

export interface User { id: string; email: string }

export type SyncErrorCode =
  | "offline"                      // no answer, or a passing failure: try again later
  | "signed-out"                   // the session is over
  | "link-invalid"
  | "too-many-emails"
  | "refused";                     // the other side said no, and will say no again

/** `message` is ready to show. */
export class SyncError extends Error {
  readonly code: SyncErrorCode;
  constructor(code: SyncErrorCode, message: string) {
    super(message);
    this.name = "SyncError";
    this.code = code;
  }
}

export interface AuthProvider {
  /** True for a local imitation. The interface has to say so. */
  readonly isStandIn: boolean;
  /** Sends an email with a sign-in link. The link opens the app. */
  sendLink(email: string): Promise<void>;
  /** Call with the page's address when the app opens. Null when the address holds no sign-in link. */
  completeLink(url: string): Promise<User | null>;
  /** Answers from this device, so it works offline. */
  currentUser(): Promise<User | null>;
  signOut(): Promise<void>;
  /** Deletes the account and everything stored under it. */
  deleteAccount(): Promise<void>;
}

/** `version` is the one the server gave the record, 0 when it has none yet. */
export interface Versioned { record: SyncRecord; version: number }

export interface SyncStore {
  readonly isStandIn: boolean;
  /** Records that changed after `cursor`, oldest change first. Start with 0. `user` must be the one signed in. */
  pull(user: User, cursor: number): Promise<{ changes: Versioned[]; cursor: number; more: boolean }>;
  /**
   * Stores each record if the server still has the given version of it. Returns the new versions in the same order,
   * null where another device was faster. Then pull, merge and push again.
   */
  push(user: User, changes: Versioned[]): Promise<(number | null)[]>;
}

/** Storage on the device: IndexedDB in the app, a Map in tests. Values are plain JSON. */
export interface KeyValue {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** All keys that start with `prefix`. */
  keys(prefix: string): Promise<string[]>;
}

/** Runs one piece of work at a time. */
export type Lock = <T>(work: () => Promise<T>) => Promise<T>;
