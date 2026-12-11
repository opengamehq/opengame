import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { Deflate } from "fflate";
import { createArchive } from "../src/archive";
import { Output } from "../src/output";
import { manifest } from "./shell";

/* 400 seeded bytes, six in ten of them zero, on which fflate's streaming Deflate (0.8.0 to
   0.8.3) writes a match reaching back before the start of the stream, into the zeroed window
   its state starts with: zlib, and so the scanner, stops on "invalid distance too far back",
   while fflate's own inflate reads zeros there and passes it. 11 Dec 2026: the same fault in
   real fonts refused five whole-archive deploys as corrupt games. */
function trigger(): Uint8Array {
  let state = 3;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const bytes = new Uint8Array(400);
  for (let i = 0; i < bytes.length; i++) bytes[i] = next() < 0.6 ? 0 : 1 + Math.floor(next() * 4);
  return bytes;
}

/** Every member's stored bytes, inflated by zlib rather than fflate, read through the
 * central directory (the archive writes sizes after the data). */
function members(zip: Uint8Array): Map<string, { method: number; bytes: Uint8Array }> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  assert.ok(end >= 0, "no end of central directory");
  const count = view.getUint16(end + 10, true);
  const found = new Map<string, { method: number; bytes: Uint8Array }>();
  for (let at = view.getUint32(end + 16, true), index = 0; index < count; index++) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const method = view.getUint16(at + 10, true), compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = Buffer.from(zip.subarray(at + 46, at + 46 + nameLength)).toString("utf8");
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = zip.subarray(start, start + compressed);
    found.set(name, { method, bytes: method === 8 ? new Uint8Array(inflateRawSync(raw)) : method === 0 ? raw : assert.fail(`method ${method}`) });
    at += 46 + nameLength + extra + comment;
  }
  return found;
}

test("the bytes that break fflate's streaming deflate still do, so the test below means something", () => {
  const out: Uint8Array[] = [];
  const stream = new Deflate({ level: 6 }, chunk => out.push(chunk));
  stream.push(trigger(), true);
  assert.throws(() => inflateRawSync(Buffer.concat(out)), /too far back/);
});

test("a whole-archive deploy deflates every file into a stream zlib inflates back exactly", async () => {
  const root = await mkdtemp(join(tmpdir(), "og-deflate-"));
  try {
    const data = trigger();
    await writeFile(join(root, "index.html"), "<!doctype html><title>Game</title>");
    await writeFile(join(root, "level.bin"), data);
    await writeFile(join(root, "notes.txt"), "a line of text\n".repeat(400));
    const archive = await createArchive(root, manifest, new Output("jsonl", () => {}));
    const files = members(new Uint8Array(readFileSync(archive.file)));
    // Deflated, not stored: a stored fallback would hide a change in fflate's state.
    assert.equal(files.get("level.bin")?.method, 8);
    assert.deepEqual(files.get("level.bin")?.bytes, data);
    assert.equal(files.get("notes.txt")?.method, 8);
    assert.equal(Buffer.from(files.get("notes.txt")!.bytes).toString(), "a line of text\n".repeat(400));
  } finally { await rm(root, { recursive: true, force: true }); }
});
