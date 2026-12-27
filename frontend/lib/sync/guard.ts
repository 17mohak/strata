/**
 * Audio and stems never leave the device. Everything that is synced passes through here twice: when the app saves it,
 * and again just before it is sent.
 */
import { isStamp } from "./clock.ts";
import { SyncError } from "./types.ts";
import type { SyncRecord } from "./types.ts";

/** One second of audio is 44,100 numbers. The beats of a ten minute song at 200 BPM are 2,000. */
const MAX_NUMBERS = 10_000;
/** Longer text is not something a person wrote. Encoded audio is. */
const MAX_TEXT = 64 * 1024;
/** Ten minutes of analysis stay well below this. As MP3 at 128 kbit/s it would hold half a minute. The SQL has the same limit. */
export const MAX_BYTES = 512 * 1024;

const refuse = (what: string): never => {
  throw new SyncError("refused", `Not synced: ${what}.`);
};

/** Throws unless `value` is plain JSON that cannot be audio in disguise. */
export function check(value: unknown): void {
  look(value, 0);
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_BYTES) refuse("record over 512 KB");
}

function look(value: unknown, depth: number): void {
  if (depth > 32) refuse("record nested too deeply");
  if (value === null || typeof value === "boolean") return;
  // JSON turns NaN and Infinity into null without a word, and drops undefined and functions.
  if (typeof value === "number") return Number.isFinite(value) ? undefined : refuse("number that is not finite");
  if (typeof value === "string") {
    if (value.length > MAX_TEXT || /^data:(audio|video|application\/octet-stream)/i.test(value)) refuse("text that looks like encoded audio");
    return;
  }
  if (typeof value !== "object") return refuse(`${typeof value} in a record`);
  if (Array.isArray(value)) {
    if (value.length > MAX_NUMBERS && value.every((x) => typeof x === "number")) refuse(`${value.length} numbers in a row, as in audio samples`);
    for (const item of value) look(item, depth + 1);
    return;
  }
  const kind = Object.prototype.toString.call(value).slice(8, -1);
  if (ArrayBuffer.isView(value) || /ArrayBuffer|Blob|File|AudioBuffer/.test(kind)) refuse(`binary data (${kind})`);
  const parent: unknown = Object.getPrototypeOf(value);
  if (parent !== null && parent !== Object.prototype) refuse(`${kind} in a record`);
  for (const item of Object.values(value)) look(item, depth + 1);
}

const NAME = /^[a-z]{1,32}$/;

/**
 * The shape of a record, for whatever comes from a server, from storage or from a caller. The SQL has the same limits.
 * Postgres cannot store a zero character or half a surrogate pair in a name, and would turn the whole push down.
 */
export function isRecord(value: unknown): value is SyncRecord {
  if (typeof value !== "object" || value === null) return false;
  const { collection, id, born, deleted, fields } = value as Partial<Record<keyof SyncRecord, unknown>>;
  return typeof collection === "string" && NAME.test(collection) && typeof id === "string" && id.length > 0 && id.length <= 512
    && id.isWellFormed() && !id.includes("\0")
    && isStamp(born) && (deleted === null || isStamp(deleted)) && typeof fields === "object" && fields !== null && !Array.isArray(fields)
    && Object.values(fields).every((f: unknown) => typeof f === "object" && f !== null && "value" in f && "at" in f && isStamp(f.at));
}
