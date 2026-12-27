/**
 * Merging and editing records. No clock, no storage, no network.
 *
 * `merge` takes the later of everything: per field, for `born` and for `deleted`. Taking the later of two is
 * commutative, associative and idempotent, so devices that have seen the same edits agree, in whatever order and
 * however often the edits reached them.
 */
import type { Field, Stamp, SyncRecord } from "./types.ts";

const latest = (a: Stamp | null, b: Stamp | null): Stamp | null => (a === null || (b !== null && b > a) ? b : a);

/** JSON with sorted keys: equal values give equal text, wherever the value has travelled. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
}

export const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

/** Two stamps are only equal for one and the same edit. Should they be equal by accident, the text decides. */
const later = (a: Field, b: Field): Field =>
  a.at !== b.at ? (a.at > b.at ? a : b) : canonical(a.value) >= canonical(b.value) ? a : b;

export const exists = (record: SyncRecord | undefined): record is SyncRecord =>
  record !== undefined && (record.deleted === null || record.born > record.deleted);

export function merge(a: SyncRecord, b: SyncRecord): SyncRecord {
  const deleted = latest(a.deleted, b.deleted);
  const fields = new Map(Object.entries(a.fields));
  for (const [name, field] of Object.entries(b.fields)) {
    const mine = fields.get(name);
    fields.set(name, mine ? later(mine, field) : field);
  }
  // What the deletion covered is gone, also from the server. Object.fromEntries is safe with a name like "__proto__".
  const kept = [...fields].filter(([, f]) => deleted === null || f.at > deleted);
  return { collection: a.collection, id: a.id, born: latest(a.born, b.born)!, deleted, fields: Object.fromEntries(kept) };
}

export const stamps = (record: SyncRecord | undefined): Stamp[] =>
  record ? [record.born, ...(record.deleted ? [record.deleted] : []), ...Object.values(record.fields).map((f) => f.at)] : [];

type Next = (seen: Stamp[]) => Stamp;

/**
 * Writes `values` into a record, or starts one. Only fields that really change get a new stamp, so saving a whole form
 * does not overwrite what another device changed in the fields next to it. Returns the same object if nothing changed.
 */
export function edit(record: SyncRecord | undefined, collection: string, id: string, values: Record<string, unknown>, next: Next): SyncRecord {
  const alive = exists(record);
  const changed = Object.entries(values).filter(([name, value]) =>
    !alive || !Object.hasOwn(record.fields, name) || !same(record.fields[name].value, value));
  if (alive && !changed.length) return record;
  const at = next(stamps(record));
  const fields = [...Object.entries(alive ? record.fields : {}), ...changed.map(([name, value]) => [name, { value, at }] as const)];
  return { collection, id, born: alive ? record.born : at, deleted: record?.deleted ?? null, fields: Object.fromEntries(fields) };
}

export const remove = (record: SyncRecord, next: Next): SyncRecord => ({ ...record, deleted: next(stamps(record)), fields: {} });

export const valuesOf = (record: SyncRecord): Record<string, unknown> =>
  Object.fromEntries(Object.entries(record.fields).map(([name, field]) => [name, field.value]));
