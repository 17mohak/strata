import assert from "node:assert/strict";
import { test } from "node:test";
import { SyncEngine } from "../sync/engine.ts";
import { createStandIn } from "../sync/standin.ts";
import type { KeyValue, User } from "../sync/types.ts";
import { leaveStandIn } from "./movein.ts";

function memory() {
  const m = new Map<string, unknown>();
  const kv: KeyValue = {
    get: async (k) => structuredClone(m.get(k)), set: async (k, v) => void m.set(k, structuredClone(v)),
    delete: async (k) => void m.delete(k), keys: async (p) => [...m.keys()].filter((k) => k.startsWith(p)),
  };
  return { m, kv };
}
const never = () => () => {};
const real: User = { id: "0a1b2c3d-0000-4000-8000-000000000001", email: "real@example.com" };

/** A browser where someone signed in to the stand-in, kept two songs and maybe signed out again. */
async function before(out: boolean) {
  const { m, kv } = memory(), s = createStandIn({ session: kv });
  const e = new SyncEngine({ storage: kv, ...s, schedule: never });
  await e.open();
  await e.sendLink("old@example.com");
  await e.open(s.auth.lastLink!);
  await e.put("crate", "one", { title: "One" });
  await e.put("crate", "two", { title: "Two" });
  await e.sync();
  if (out) await e.signOut();
  return { m, kv };
}
/** The real server, played by a second stand-in with its own storage. */
function far(kv: KeyValue, signedIn: boolean) {
  const server = memory(), s = createStandIn({ session: memory().kv, server: server.kv });
  const auth = { ...s.auth, currentUser: async () => signedIn ? real : null, completeLink: async () => null };
  const sent: string[] = [];
  const store = { isStandIn: false, pull: async () => ({ changes: [], cursor: 0, more: false }), push: async (u: User, b: { record: { id: string } }[]) => {
    assert.equal(u.id, real.id);
    sent.push(...b.map((x) => x.record.id));
    return b.map(() => 1);
  } };
  return { engine: new SyncEngine({ storage: kv, auth, store: store as never, schedule: never }), sent };
}

for (const out of [false, true]) for (const signedIn of [true, false])
  test(`songs from the stand-in reach the real account (stand-in signed ${out ? "out" : "in"}, already signed in: ${signedIn})`, async () => {
    const { m, kv } = await before(out);
    if (signedIn) m.set("sync/space", `user-${real.id}`);
    assert.equal(await leaveStandIn(kv), 2);
    assert.deepEqual([...m.keys()].filter((k) => k.startsWith("standin/")), []);
    const { engine, sent } = far(kv, signedIn);
    await engine.open();
    if (signedIn) {
      await engine.sync();
      assert.deepEqual(sent.sort(), ["one", "two"]);
    }
    assert.deepEqual((await engine.list("crate")).map((x) => x.values.title).sort(), ["One", "Two"]);
  });

test("a real account's records are left alone, and a second run does nothing", async () => {
  const { m, kv } = memory(), key = `sync/user-${real.id}/record/crate/x`;
  m.set("sync/space", `user-${real.id}`);
  m.set(key, { record: { collection: "crate", id: "x", fields: {}, deleted: "" }, version: 3 });
  const was = structuredClone([...m]);
  assert.equal(await leaveStandIn(kv), 0);
  assert.deepEqual([...m], was);
});
