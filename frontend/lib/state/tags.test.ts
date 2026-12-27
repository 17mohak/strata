import assert from "node:assert/strict";
import { test } from "node:test";
import { readTags } from "./tags.ts";

const bytes = (...p: (string | number[] | Uint8Array)[]) => Uint8Array.from(p.flatMap((x) => (typeof x === "string" ? Array.from(x, (c) => c.charCodeAt(0)) : [...x])));
const be = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255], le = (n: number) => be(n).reverse();
const syncsafe = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const utf16 = (s: string) => [0xff, 0xfe, ...Array.from(s).flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])];

test("ID3v2.3 and v2.4, Latin and UTF-16", () => {
  const frame = (id: string, enc: number, body: number[], v: number) => bytes(id, v === 4 ? syncsafe(body.length + 1) : be(body.length + 1), [0, 0, enc], body);
  for (const v of [3, 4]) {
    const f = bytes(frame("TALB", 0, [65], v), frame("TIT2", 1, utf16("Número"), v), frame("TPE1", 3, [...new TextEncoder().encode("Sigur Rós")], v));
    assert.deepEqual(readTags(bytes("ID3", [v, 0, 0], syncsafe(f.length), f, new Array(50).fill(0)).buffer as ArrayBuffer), { title: "Número", artist: "Sigur Rós" });
  }
});
test("FLAC comments, any letter case", () => {
  const c = (s: string) => bytes(le(new TextEncoder().encode(s).length), new TextEncoder().encode(s));
  const body = bytes(le(3), "ref", le(2), c("ARTIST=A=B"), c("Title=Tïtle"));
  assert.deepEqual(readTags(bytes("fLaC", [0, 0, 0, 34], new Array(34).fill(0), [0x84, 0, 0, body.length], body, [0, 0, 0, 0, 0]).buffer as ArrayBuffer), { title: "Tïtle", artist: "A=B" });
});
test("iTunes atoms", () => {
  const atom = (n: string, ...p: (number[] | Uint8Array)[]) => { const b = bytes(...p); return bytes(be(b.length + 8), n, b); };
  const text = (n: string, s: string) => atom(n, atom("data", be(1), be(0), new TextEncoder().encode(s)));
  const file = bytes(atom("ftyp", be(0)), atom("moov", atom("udta", atom("meta", be(0), atom("ilst", text("\xa9nam", "Song"), text("\xa9ART", "Band"))))));
  assert.deepEqual(readTags(file.buffer as ArrayBuffer), { title: "Song", artist: "Band" });
});
test("no tags, damaged tags", () => {
  assert.deepEqual(readTags(new Uint8Array(64).buffer), {});
  assert.equal(readTags(bytes("ID3", [3, 0, 0], syncsafe(9000), "TIT2", be(99999), [0, 0, 0]).buffer as ArrayBuffer).title, undefined);
});
