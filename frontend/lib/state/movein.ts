/**
 * Before accounts were real, signing in went to a stand-in that lived in this browser. What was made under it still sits
 * in that stand-in's space, where a real account never looks. This files it as made signed out, so the next sign-in, or
 * the one already there, takes it along. The stand-in's leftovers go once everything is copied.
 */
import { isRecord } from "../sync/guard.ts";
import { merge } from "../sync/merge.ts";
import type { KeyValue, Versioned } from "../sync/types.ts";

const OLD = /^sync\/user-(?![0-9a-f]{8}-[0-9a-f]{4}-)[^/]+\//;   // real accounts have a UUID, the stand-in's do not

export async function leaveStandIn(storage: KeyValue): Promise<number> {
  const mine = (await storage.keys("standin/")), spaces = (await storage.keys("sync/user-")).filter((k) => OLD.test(k));
  if (!mine.length && !spaces.length) return 0;
  const names = new Set<string>();
  for (const key of [...mine.filter((k) => k.startsWith("standin/rows/")), ...spaces.filter((k) => k.includes("/record/"))]) {
    const record = (await storage.get(key) as Versioned | undefined)?.record;
    if (!isRecord(record)) continue;
    const name = `${record.collection}/${record.id}`, to = `sync/signed-out/record/${name}`;
    const there = (await storage.get(to) as Versioned | undefined)?.record;
    await storage.set(`sync/signed-out/queue/${name}`, 1);
    await storage.set(to, { record: there ? merge(there, record) : record, version: 0 } satisfies Versioned);
    names.add(name);
  }
  // Signed out for a moment: whoever is signed in enters again, and that is what takes the records along.
  await storage.set("sync/space", "signed-out");
  for (const key of [...mine, ...spaces]) await storage.delete(key);
  return names.size;
}
