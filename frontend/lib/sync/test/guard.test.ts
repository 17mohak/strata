import assert from "node:assert/strict";
import { test } from "node:test";
import { check, isRecord } from "../guard.ts";
import { SyncError } from "../types.ts";

const refuses = (value: unknown, why: RegExp): void =>
  assert.throws(() => check(value), (e: unknown) => e instanceof SyncError && e.code === "refused" && why.test(e.message), String(why));

test("audio is refused in every form it could take", () => {
  const second = 44100;
  refuses({ stem: new Float32Array(second) }, /binary data \(Float32Array\)/);
  refuses({ deep: [{ stem: new Uint8Array(4) }] }, /binary data/);
  refuses({ stem: new ArrayBuffer(8) }, /binary data/);
  refuses({ stem: new Blob(["RIFF"]) }, /binary data \(Blob\)/);
  refuses({ stem: Array.from({ length: second }, (_, i) => Math.sin(i)) }, /44100 numbers in a row/);
  refuses({ stem: Buffer.alloc(60_000).toString("base64") }, /encoded audio/);
  refuses({ stem: "data:audio/mpeg;base64,SUQz" }, /encoded audio/);
  // Cut into pieces that pass one by one, it is still too much.
  refuses({ stem: Array.from({ length: 20 }, () => Buffer.alloc(30_000).toString("base64")) }, /over 512 KB/);
});

test("what JSON would silently change is refused", () => {
  for (const value of [undefined, () => 1, BigInt(1), Symbol("x"), NaN, Infinity, new Date(0), new Map([[1, 2]])]) refuses({ value }, /Not synced/);
  const loop: { self?: unknown } = {};
  loop.self = loop;
  refuses(loop, /nested too deeply/);
});

test("the analysis of a long, busy song fits", (t) => {
  const beats = Array.from({ length: 2000 }, (_, i) => Math.round(i * 300.123) / 1000);
  const analysis = {
    grid: { beats, downbeats: beats.filter((_, i) => i % 4 === 0).map((_, i) => i * 4), bpm: 199.92 },
    chords: beats.map((start, i) => ({ start, end: beats[i + 1] ?? 600, label: "F#m7", confidence: 0.6432 })),
    sections: Array.from({ length: 40 }, (_, i) => ({ start: i * 15, end: i * 15 + 15, bar: i * 12, label: "breakdown", confidence: 0.71 })),
  };
  check(analysis);
  t.diagnostic(`ten minutes at 200 BPM with a chord on every beat: ${Math.round(JSON.stringify(analysis).length / 1024)} KB`);
});

test("only records in the right shape are taken in", () => {
  const at = "0m0000000-0000-device00";
  const good = { collection: "cues", id: "a/b 日本", born: at, deleted: null, fields: { bar: { value: 1, at } } };
  assert.ok(isRecord(good));
  assert.ok(isRecord({ ...good, collection: "anewkind", deleted: at, fields: {} }));
  for (const bad of [null, "x", [], {}, { ...good, collection: "Cues/" }, { ...good, id: "" }, { ...good, id: "x".repeat(513) }, { ...good, id: "a\0" },
    { ...good, id: "\ud83d" }, { ...good, born: "now" }, { ...good, deleted: undefined }, { ...good, fields: [] }, { ...good, fields: { bar: 1 } },
    { ...good, fields: { bar: { value: 1, at: "9" } } }]) assert.ok(!isRecord(bad), JSON.stringify(bad));
});
