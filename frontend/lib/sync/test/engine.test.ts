import assert from "node:assert/strict";
import { test } from "node:test";
import { SyncError } from "../types.ts";
import type { SyncRecord } from "../types.ts";
import { SyncEngine } from "../engine.ts";
import { createStandIn } from "../standin.ts";
import { Device, dice, Memory, World } from "./support.ts";

const ADA = "ada@strata.example", BOB = "bob@strata.example";

async function two(): Promise<{ world: World; phone: Device; laptop: Device }> {
  const world = new World(), phone = world.device("phone"), laptop = world.device("laptop", 3_600_000);
  await phone.signIn(ADA);
  await laptop.signIn(ADA);
  return { world, phone, laptop };
}
const cue = (device: Device, id = "1"): Promise<Record<string, unknown> | undefined> => device.engine.get("cues", id);

test("signed out, everything works and nothing is sent", async () => {
  const device = new World().device("phone");
  await device.engine.open();
  assert.deepEqual(device.engine.status, { state: "signed-out", text: "Signed out. Changes stay on this device.", waiting: 0, refused: 0 });
  await device.engine.put("cues", "1", { name: "DROP 1", bar: 32 });
  await device.engine.put("cues", "1", { bar: 33 });
  await device.engine.put("cues", "2", { bar: 1 });
  await device.engine.remove("cues", "2");
  await device.engine.remove("cues", "none");
  assert.deepEqual(await device.engine.list("cues"), [{ id: "1", values: { name: "DROP 1", bar: 33 } }]);
  assert.equal((await device.engine.sync()).state, "signed-out");
  assert.deepEqual([device.pushed, device.timers], [[], []]);
  await device.start().open();
  assert.deepEqual(await cue(device), { name: "DROP 1", bar: 33 }, "still there after a restart");
});

test("what was made signed out moves into the account, once", async () => {
  const world = new World(), phone = world.device("phone"), laptop = world.device("laptop");
  await phone.engine.open();
  await phone.engine.put("crate", "song", { title: "日本 🔥", rating: 3 });
  await phone.signIn(ADA);
  assert.deepEqual(phone.pushed, [`${ADA} crate/song`]);
  assert.equal([...phone.storage.map.keys()].filter((k) => k.startsWith("sync/signed-out/")).length, 0);
  await laptop.signIn(ADA);
  assert.deepEqual(await laptop.engine.get("crate", "song"), { title: "日本 🔥", rating: 3 });
});

test("two devices edit offline and end up the same", async () => {
  const { phone, laptop } = await two();
  await phone.engine.put("cues", "1", { name: "DROP", bar: 32, color: "red" });
  await phone.engine.sync();
  const news: SyncRecord[][] = [];
  laptop.engine.onChange((records) => news.push(records));
  await laptop.engine.sync();
  assert.deepEqual(news.map((n) => n.map((r) => r.id)), [["1"]]);

  phone.broken = laptop.broken = "network";
  await phone.engine.put("cues", "1", { name: "DROP 1" });
  await laptop.engine.put("cues", "1", { bar: 33 });
  await laptop.engine.put("cues", "2", { name: "OUT", bar: 90 });
  const status = await laptop.engine.sync();
  assert.deepEqual([status.state, status.text, status.waiting], ["offline", "Sync does not answer. 2 changes waiting.", 2]);

  phone.broken = laptop.broken = "no";
  for (const device of [phone, laptop, phone]) assert.equal((await device.engine.sync()).text, "Synced.");
  assert.deepEqual(await cue(phone), { name: "DROP 1", bar: 33, color: "red" });
  assert.deepEqual(await phone.engine.list("cues"), await laptop.engine.list("cues"));
  assert.deepEqual([phone.queue(), laptop.queue()], [[], []]);
});

test("the queue survives a restart, and a push whose answer was lost does no harm", async () => {
  const { phone, laptop } = await two();
  phone.broken = "answer to push";
  await phone.engine.put("cues", "1", { bar: 32 });
  assert.equal((await phone.engine.sync()).state, "offline");
  phone.engine.close();
  phone.broken = "no";
  const engine = phone.start();
  await engine.open();
  assert.equal(phone.queue().length, 1);
  assert.deepEqual([(await engine.sync()).state, phone.queue()], ["synced", []]);
  await laptop.engine.sync();
  assert.deepEqual(await cue(laptop), { bar: 32 });
});

test("a failure is tried again later and later, a change soon", async () => {
  const { phone } = await two();
  phone.broken = "network";
  const waits: number[] = [];
  for (let i = 0; i < 9; i++) {
    const status = await phone.engine.sync();
    assert.deepEqual([status.state, phone.timers.length], ["offline", 1]);
    waits.push(phone.timers[0].seconds);
  }
  waits.forEach((w, i) => assert.ok(w >= Math.min(300, 5 * 2 ** i) / 2 && w <= Math.min(300, 5 * 2 ** i), `${w}`));
  phone.broken = "no";
  phone.timers[0].work();
  assert.equal((await phone.engine.sync()).state, "synced");
  assert.equal(phone.timers.length, 0);
  await phone.engine.put("cues", "1", { bar: 1 });
  await phone.engine.put("cues", "1", { bar: 2 });
  assert.deepEqual(phone.timers.map((t) => t.seconds), [2]);
});

test("a change made during a sync is not lost", async () => {
  const { phone, laptop } = await two();
  await phone.engine.put("cues", "1", { bar: 1 });
  const push = phone.standIn.store.push;
  phone.standIn.store.push = async (user, changes) => {
    phone.standIn.store.push = push;
    await phone.engine.put("cues", "1", { bar: 2 });
    await phone.engine.put("cues", "2", { bar: 9 });
    return push(user, changes);
  };
  const status = await phone.engine.sync();
  assert.deepEqual([status.state, status.waiting, phone.timers.length], ["synced", 2, 1]);
  await phone.engine.sync();
  await laptop.engine.sync();
  assert.deepEqual([await cue(laptop), await cue(laptop, "2")], [{ bar: 2 }, { bar: 9 }]);
});

test("a push that another device has overtaken is merged and sent again in the same sync", async () => {
  const { phone, laptop } = await two();
  await phone.engine.put("cues", "1", { bar: 1 });
  await laptop.engine.put("cues", "1", { name: "DROP" });
  const push = phone.standIn.store.push;
  phone.standIn.store.push = async (user, changes) => {
    phone.standIn.store.push = push;
    await laptop.engine.sync();
    return push(user, changes);
  };
  const status = await phone.engine.sync();
  assert.deepEqual([status.state, status.waiting, phone.pushed.length], ["synced", 0, 2]);
  await laptop.engine.sync();
  assert.deepEqual([await cue(phone), await cue(laptop)], [{ bar: 1, name: "DROP" }, { bar: 1, name: "DROP" }]);
});

test("a deletion reaches the other device and stays", async () => {
  const { phone, laptop } = await two();
  await phone.engine.put("cues", "1", { bar: 1 });
  await phone.engine.sync();
  await laptop.engine.sync();
  await phone.engine.remove("cues", "1");
  await laptop.engine.put("cues", "1", { bar: 2 });
  for (const device of [phone, laptop, phone, laptop]) await device.engine.sync();
  assert.deepEqual([await cue(phone), await cue(laptop)], [undefined, undefined]);
  await laptop.engine.put("cues", "1", { bar: 3 });
  for (const device of [laptop, phone]) await device.engine.sync();
  assert.deepEqual(await cue(phone), { bar: 3 });
});

test("audio is refused when it is saved, and again before it is sent", async () => {
  const { phone, laptop } = await two();
  const stem = { drums: new Float32Array(44100) };
  await assert.rejects(phone.engine.put("analyses", "song", stem), (e: unknown) => e instanceof SyncError && e.code === "refused");
  await assert.rejects(phone.engine.put("cues", "", { bar: 1 }), /name of the record/);
  assert.equal(await phone.engine.get("analyses", "song"), undefined);

  // Something else may have written to the storage, past `put`.
  await phone.engine.put("analyses", "song", { bpm: 128 });
  await phone.engine.put("cues", "1", { bar: 1 });
  const key = [...phone.storage.map.keys()].find((k) => k.endsWith("/record/analyses/song"))!;
  const entry = await phone.storage.get(key) as { record: SyncRecord };
  entry.record.fields.pcm = { value: Array.from({ length: 44100 }, () => 0.5), at: entry.record.born };
  await phone.storage.set(key, entry);
  phone.pushed = [];
  const status = await phone.engine.sync();
  assert.deepEqual(phone.pushed, [`${ADA} cues/1`], "the rest still goes");
  assert.deepEqual([status.waiting, status.refused, status.text], [0, 1, "Synced. 1 record kept on this device: too large."]);
  await laptop.engine.sync();
  assert.equal(await laptop.engine.get("analyses", "song"), undefined);
});

test("signing out clears the account's data once it has been sent", async () => {
  const { phone } = await two();
  await phone.engine.put("cues", "1", { bar: 1 });
  await phone.engine.signOut();
  assert.deepEqual([phone.engine.user, phone.engine.status.state, await cue(phone)], [null, "signed-out", undefined]);
  assert.deepEqual([...phone.storage.map.keys()], ["sync/space"]);
  await phone.signIn(ADA);
  assert.deepEqual(await cue(phone), { bar: 1 });
});

test("signing out offline keeps what was not sent, hidden from the next account", async () => {
  const { phone, laptop } = await two();
  phone.broken = "network";
  await phone.engine.put("cues", "1", { bar: 1 });
  await phone.engine.signOut();
  phone.broken = "no";
  phone.pushed = [];
  await phone.signIn(BOB);
  assert.deepEqual([await phone.engine.list("cues"), phone.pushed], [[], []]);
  await phone.engine.signOut();
  await phone.signIn(ADA);
  await laptop.engine.sync();
  assert.deepEqual(await cue(laptop), { bar: 1 });
});

test("a session that ends on the server stops the sync but keeps the data in view", async () => {
  const { phone } = await two();
  await phone.engine.put("cues", "1", { bar: 1 });
  phone.session.map.clear();
  assert.equal((await phone.engine.sync()).state, "signed-out");
  await phone.engine.put("cues", "1", { bar: 2 });
  assert.deepEqual(await cue(phone), { bar: 2 });
  await phone.start().open();
  assert.deepEqual(await cue(phone), { bar: 2 });
  await phone.signIn(ADA);
  assert.deepEqual([phone.engine.status.text, phone.queue()], ["Synced.", []]);
});

test("deleting the account removes it from the server and from this device", async () => {
  const { world, phone } = await two();
  const other = world.device("other");
  await other.signIn(BOB);
  await other.engine.put("cues", "1", { bar: 7 });
  await other.engine.sync();
  await phone.engine.put("cues", "1", { bar: 1 });
  await phone.engine.sync();
  await phone.engine.deleteAccount();
  assert.deepEqual([...phone.storage.map.keys()], ["sync/space"]);
  assert.equal([...world.server.map.values()].filter((v) => (v as { record?: unknown }).record).length, 1, "only the other user's cue is left");
  await assert.rejects(phone.engine.deleteAccount(), /Not signed in/);
});

test("a failed deletion leaves everything as it was", async () => {
  const { phone } = await two();
  await phone.engine.put("cues", "1", { bar: 1 });
  phone.standIn.auth.deleteAccount = async () => { throw new SyncError("offline", "No answer."); };
  const engine = phone.start();
  await engine.open();
  await assert.rejects(engine.deleteAccount(), /No answer/);
  assert.equal(engine.user?.email, ADA);
  assert.deepEqual(await cue(phone), { bar: 1 });
});

test("a link that is used up says so and does not sign anyone out", async () => {
  const { phone } = await two();
  await assert.rejects(phone.start().open(phone.standIn.auth.lastLink!), (e: unknown) => e instanceof SyncError && e.code === "link-invalid");
  assert.equal(phone.engine.user?.email, ADA);
  assert.equal((await phone.engine.sync()).state, "synced");
});

test("records from the server that are not records are skipped, unknown kinds are kept", async () => {
  const { phone, laptop } = await two();
  await laptop.engine.put("future" as "cues", "1", { x: 1 });
  await laptop.engine.sync();
  const pull = phone.standIn.store.pull;
  phone.standIn.store.pull = async (user, cursor) => {
    const page = await pull(user, cursor);
    return { ...page, changes: [{ record: null as unknown as SyncRecord, version: 1 }, ...page.changes] };
  };
  assert.equal((await phone.engine.sync()).state, "synced");
  assert.deepEqual(await phone.engine.get("future" as "cues", "1"), { x: 1 });
});

test("three devices, random edits, failures and restarts: all agree in the end and nothing is lost", async () => {
  const roll = dice(4711);
  for (let run = 0; run < 25; run++) {
    const world = new World();
    const devices = [world.device("phone"), world.device("laptop", 90_000), world.device("tablet", -45_000)];
    for (const device of devices) await device.signIn(ADA);
    const written = new Map<string, unknown>();
    for (let step = 0; step < 60; step++) {
      world.time += roll(4_000);
      const device = devices[roll(3)], id = String(roll(4));
      device.broken = (["no", "no", "network", "answer to push"] as const)[roll(4)];
      const what = roll(12);
      // A field that only one device writes must keep exactly what that device wrote last.
      if (what < 6) {
        const name = `by${devices.indexOf(device)}`;
        await device.engine.put("cues", id, { [name]: step, shared: step });
        written.set(`${id} ${name}`, step);
      } else if (what < 9) await Promise.all([device.engine.sync(), device.engine.put("crate", id, { step })]);
      else if (what < 10) { device.engine.close(); await device.start().open(); } else await Promise.all(devices.map((d) => d.engine.sync()));
    }
    for (const device of devices) device.broken = "no";
    for (let i = 0; i < 2; i++) for (const device of devices) assert.equal((await device.engine.sync()).state, "synced");
    const [a, b, c] = await Promise.all(devices.map(async (d) => [await d.engine.list("cues"), await d.engine.list("crate")]));
    assert.deepEqual(a, b);
    assert.deepEqual(b, c);
    for (const [key, step] of written) {
      const [id, name] = key.split(" ");
      assert.equal((await cue(devices[0], id))?.[name], step, `run ${run}: ${key}`);
    }
  }
});

test("the stand-in says that it is one", async () => {
  const session = new Memory(), { auth, store } = createStandIn({ session });
  const engine = new SyncEngine({ storage: new Memory(), auth, store, schedule: () => () => {} });
  assert.ok(auth.isStandIn && store.isStandIn && engine.isStandIn);
  await engine.sendLink(ADA);
  await engine.open(auth.lastLink!);
  assert.deepEqual([(await engine.sync()).state, engine.status.text], ["synced", "Stand-in. Nothing leaves this device."]);
  await assert.rejects(engine.sendLink("nobody"), /Not an email address/);
  await assert.rejects(store.pull({ id: "someone else", email: "" }, 0), /Not signed in/);
});
