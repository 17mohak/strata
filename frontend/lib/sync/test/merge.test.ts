import assert from "node:assert/strict";
import { test } from "node:test";
import { HybridClock, isStamp } from "../clock.ts";
import { edit, exists, merge, remove, same, valuesOf } from "../merge.ts";
import type { SyncRecord } from "../types.ts";
import { dice } from "./support.ts";

const roll = dice(20261227);
const NAMES = ["name", "bar", "color", "__proto__"];
const VALUES = [0, 1, "a", "b", null, [1, 2], { x: 1, y: 2 }, { y: 2, x: 1 }];

/** Devices that edit, delete, revive and exchange one record at random, with clocks up to a minute apart. */
function history(steps: number): { devices: (SyncRecord | undefined)[]; seen: SyncRecord[] } {
  let now = 1_800_000_000_000;
  const clocks = ["phone000", "laptop00", "tablet00"].map((name) => {
    const off = roll(120_000) - 60_000;
    return new HybridClock(name, () => now + off);
  });
  const devices: (SyncRecord | undefined)[] = clocks.map(() => undefined);
  const seen: SyncRecord[] = [];
  for (let i = 0; i < steps; i++) {
    now += roll(3) * 5_000;
    const d = roll(devices.length), mine = devices[d], next = (s: string[]) => clocks[d].next(s);
    const from = devices[roll(devices.length)];
    const what = roll(10);
    if (what < 5) devices[d] = edit(mine, "cues", "1", Object.fromEntries([[NAMES[roll(4)], VALUES[roll(VALUES.length)]]]), next);
    else if (what < 7 && mine) devices[d] = remove(mine, next);
    else if (from) devices[d] = mine ? merge(mine, from) : from;
    if (devices[d]) seen.push(devices[d]);
  }
  return { devices, seen };
}

/** Stamps from a small set, so that ties and odd combinations come up that no clock would make. */
function arbitrary(): SyncRecord {
  const stamp = (): string => `00000000${roll(4)}-000${roll(2)}-device0${roll(2)}`;
  const raw = {
    collection: "cues", id: "1", born: stamp(), deleted: roll(2) ? stamp() : null,
    fields: Object.fromEntries(NAMES.filter(() => roll(2)).map((n) => [n, { value: VALUES[roll(VALUES.length)], at: stamp() }])),
  };
  return merge(raw, raw);
}

test("merging is commutative, associative and idempotent", () => {
  let records: SyncRecord[] = [];
  const pick = (): SyncRecord => records[roll(records.length)];
  let deleted = 0, ties = 0;
  for (let run = 0; run < 400; run++) {
    records = run % 2 ? Array.from({ length: 12 }, arbitrary) : history(40).seen;
    for (let i = 0; i < 50; i++) {
      const a = pick(), b = pick(), c = pick();
      assert.ok(same(merge(a, b), merge(b, a)), "a+b = b+a");
      assert.ok(same(merge(merge(a, b), c), merge(a, merge(b, c))), "(a+b)+c = a+(b+c)");
      assert.ok(same(merge(a, a), a), "a+a = a");
      assert.ok(same(merge(merge(a, b), b), merge(a, b)), "(a+b)+b = a+b");
      if (!exists(merge(a, b))) deleted++;
      if (Object.entries(a.fields).some(([n, f]) => Object.hasOwn(b.fields, n) && b.fields[n].at === f.at && !same(b.fields[n].value, f.value))) ties++;
    }
  }
  assert.ok(deleted > 500 && ties > 100, `the cases that matter came up: ${deleted} deleted, ${ties} ties`);
});

test("devices agree once they have seen the same edits, in any order", () => {
  for (let run = 0; run < 300; run++) {
    const { devices } = history(30);
    const known = devices.filter((d) => d !== undefined);
    if (!known.length) continue;
    const forward = known.reduce(merge), backward = [...known].reverse().reduce(merge);
    assert.ok(same(forward, backward));
  }
});

const clockAt = (name: string, time: number): HybridClock => new HybridClock(name, () => time);
const by = (clock: HybridClock) => (seen: string[]) => clock.next(seen);

test("edits to different fields are both kept, the later one wins on the same field", () => {
  const early = by(clockAt("device0a", 1000)), late = by(clockAt("device0b", 2000));
  const start = edit(undefined, "cues", "1", { name: "DROP", bar: 32 }, early);
  const a = edit(start, "cues", "1", { name: "DROP 1", bar: 33 }, early);
  const b = edit(start, "cues", "1", { bar: 34 }, late);
  assert.deepEqual(valuesOf(merge(a, b)), { name: "DROP 1", bar: 34 });
});

test("an edit wins over what its author had seen, even on a clock that is a year behind", () => {
  const ahead = by(clockAt("ahead000", 1.8e12)), behind = by(clockAt("behind00", 1.77e12));
  const first = edit(undefined, "cues", "1", { bar: 1 }, ahead);
  const second = edit(first, "cues", "1", { bar: 2 }, behind);
  assert.deepEqual(valuesOf(merge(first, second)), { bar: 2 });
  assert.ok(!exists(merge(first, remove(first, behind))));
});

test("a deletion wins over an edit that did not know of it, and leaves no data behind", () => {
  const a = by(clockAt("device0a", 1000)), b = by(clockAt("device0b", 2000));
  const start = edit(undefined, "cues", "1", { name: "DROP", bar: 32 }, a);
  const gone = remove(start, a), edited = edit(start, "cues", "1", { bar: 40 }, b);
  assert.ok(!exists(merge(gone, edited)));
  assert.deepEqual([gone.fields, merge(gone, start).fields, merge(start, gone).fields], [{}, {}, {}]);
  // Making it again on purpose brings it back, with nothing of the old one.
  const again = edit(merge(gone, edited), "cues", "1", { name: "NEW" }, a);
  assert.ok(exists(merge(again, start)));
  assert.equal(valuesOf(merge(again, start)).name, "NEW");
});

test("saving a whole form touches only the fields that changed", () => {
  const next = by(clockAt("device0a", 1000));
  const start = edit(undefined, "crate", "1", { title: "A", tags: { x: 1, y: 2 } }, next);
  assert.equal(edit(start, "crate", "1", { title: "A", tags: { y: 2, x: 1 } }, next), start);
  const after = edit(start, "crate", "1", { title: "B", tags: { x: 1, y: 2 } }, next);
  assert.equal(after.fields.tags.at, start.fields.tags.at);
  assert.ok(after.fields.title.at > start.fields.title.at);
});

test("stamps rise, whatever the wall clock does", () => {
  let now = 1_800_000_000_000;
  const clock = new HybridClock("device00", () => now);
  let last = "";
  for (let i = 0; i < 200_000; i++) {
    if (i % 1000 === 0) now += roll(2_000) - 1_000;
    const stamp = clock.next();
    if (!(stamp > last)) assert.fail(`${stamp} after ${last}`);
    last = stamp;
  }
  assert.ok(isStamp(last));
  // The counter runs over into the time.
  const full = new HybridClock("device00", () => 0);
  assert.equal(full.next(["000000005-zzzz-device01"]), "000000006-0000-device00");
  for (const wrong of ["", "z00000000-0000-device00", "000000000-0000-device0", "000000000-0000-DEVICE00", 5, null]) assert.ok(!isStamp(wrong));
  assert.ok(isStamp(new HybridClock().next()));
});
