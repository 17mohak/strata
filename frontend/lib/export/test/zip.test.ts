import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { test } from "node:test";
import { encodeWav } from "../wav.ts";
import { crc32, safeName, zip } from "../zip.ts";
import type { ZipEntry } from "../zip.ts";
import { join } from "./support.ts";

const bytes = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s);
const tone = encodeWav([Float32Array.from({ length: 200_000 }, (_, i) => Math.sin(i / 20) / 2)], 44100);
const entries = (): ZipEntry[] => [
  { name: "Song/drums.wav", parts: tone, modified: new Date(2026, 11, 27, 13, 45, 58) },
  { name: "Song/夜 🔥 é.txt", parts: [bytes("two "), bytes("parts")] },
  { name: "empty.txt", parts: [] },
];

test("CRC-32 matches the standard check value", () => {
  // "123456789" gives cbf43926: https://reveng.sourceforge.io/crc-catalogue/17plus.htm#crc.cat.crc-32-iso-hdlc
  assert.equal(crc32([bytes("12345"), bytes("6789")]), 0xcbf43926);
  assert.equal(crc32([]), 0);
});

/** The first archive tool on this machine: Info-ZIP on Linux and macOS, bsdtar on Windows 10 and later. */
function archiveTool(): { name: string; check: string[]; print: (entry: string) => string[] } | undefined {
  const tools = [
    { name: "unzip", probe: "-v", check: ["-t"], print: (entry: string) => ["-p", "FILE", entry] },
    { name: "tar", probe: "--version", check: ["-tf"], print: (entry: string) => ["-xOf", "FILE", entry] },
  ];
  return tools.find((t) => {
    const { status, stdout } = spawnSync(t.name, [t.probe], { encoding: "utf8" });
    return status === 0 && (t.name === "unzip" || stdout.includes("bsdtar"));     // GNU tar cannot read ZIP
  });
}

test("a standard tool opens and verifies the archive", (t) => {
  const tool = archiveTool();
  if (!tool) return t.skip("no unzip or bsdtar here");
  const folder = mkdtempSync(path(tmpdir(), "strata-zip-"));
  try {
    const file = path(folder, "stems.zip");
    writeFileSync(file, join([...zip(entries())]));
    const checked = spawnSync(tool.name, [...tool.check, file], { encoding: "utf8" });
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
    const printed = spawnSync(tool.name, tool.print("Song/drums.wav").map((a) => (a === "FILE" ? file : a)), { maxBuffer: 1 << 24 });
    assert.deepEqual(new Uint8Array(printed.stdout), join(tone));
    t.diagnostic(`verified with ${tool.name}`);
    assert.equal(readFileSync(file).length, join([...zip(entries())]).length);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("records follow the layout", () => {
  const file = join([...zip(entries())]);
  const view = new DataView(file.buffer);
  const end = file.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  assert.equal(view.getUint16(end + 10, true), 3);
  let at = view.getUint32(end + 16, true);
  assert.equal(at + view.getUint32(end + 12, true), end);
  for (const entry of entries()) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    assert.equal(view.getUint16(at + 8, true) & (1 << 11), 1 << 11, "UTF-8 flag");
    const length = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
    assert.equal(new TextDecoder().decode(file.subarray(at + 46, at + 46 + length)), entry.name);
    assert.equal(view.getUint32(local, true), 0x04034b50);
    // Everything from "version needed" to "extra length" is stated twice and must agree.
    assert.deepEqual(file.subarray(local + 4, local + 30), file.subarray(at + 6, at + 32));
    const size = view.getUint32(at + 24, true), data = local + 30 + length;
    assert.equal(crc32([file.subarray(data, data + size)]), view.getUint32(at + 16, true));
    at += 46 + length;
  }
  const time = view.getUint16(10, true), date = view.getUint16(12, true);
  assert.deepEqual([(date >> 9) + 1980, (date >> 5) & 15, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2], [2026, 12, 27, 13, 45, 58]);
});

test("names that escape the folder or repeat are refused", () => {
  for (const name of ["../a", "/a", "a/../b", "a\\b", "", "."]) assert.throws(() => [...zip([{ name, parts: [] }])], RangeError);
  assert.throws(() => [...zip([{ name: "a", parts: [] }, { name: "a", parts: [] }])], RangeError);
  assert.equal(safeName('AC/DC: "live"?'), "AC_DC_ _live__");
  assert.equal(safeName("..."), "_");
  assert.equal(safeName("夜 🔥"), "夜 🔥");
});
