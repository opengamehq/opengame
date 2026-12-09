import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { LIMITS } from "@opengame/shared";
import { archivePartBytes, archivePartCount, type IncrementalFile } from "@opengame/protocol";
import { Api, UPLOAD_STALL_MS, UploadInterrupted } from "../src/http";
import { Output } from "../src/output";
import { sendFiles } from "../src/transport";

/* An upload PUT whose connection goes quiet (src/http.ts, UPLOAD_STALL_MS). A reset fails at once
   and was always retried; a connection that stops taking bytes says nothing, and the PUT used to
   wait out its whole deadline, ten minutes at least. The stand-in for storage here is a raw TCP
   server, because the failure is in what the socket does, not in any answer. */

const MULTIPART = LIMITS.platform.deploy.multipart;
const OK = "HTTP/1.1 200 OK\r\ncontent-length: 0\r\nconnection: close\r\n\r\n";

/** Storage on loopback. `behave(n)` says what the n-th connection does: "take" reads the body and
 * answers, "quiet" stops reading after the headers and never answers, "late" reads the whole body
 * and answers only after `lateMs`. */
async function storage(behave: (connection: number) => "take" | "quiet" | "late", lateMs = 0) {
  const sockets = new Set<Socket>();
  const seen: string[] = [];
  const server = createServer(socket => {
    const how = behave(seen.length + 1);
    seen.push(how);
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    let head = "", want = -1, got = 0;
    socket.on("data", chunk => {
      if (want < 0) {
        head += chunk.toString("latin1");
        const end = head.indexOf("\r\n\r\n");
        if (end < 0) return;
        want = Number(/content-length: (\d+)/i.exec(head)?.[1] ?? 0);
        got = Buffer.byteLength(head, "latin1") - end - 4;
        if (how === "quiet") { socket.pause(); return; }
      } else got += chunk.length;
      if (got >= want) setTimeout(() => socket.end(OK), how === "late" ? lateMs : 0);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { origin, seen, close: () => new Promise<void>(resolve => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()); }) };
}

/** An Api whose PUTs stall after `ms`, as the field's comment in http.ts allows a test to. */
function apiWithStall(origin: string, ms: number) {
  const api = new Api(origin);
  (api as unknown as { stallMs: number }).stallMs = ms;
  return api;
}

// Larger than loopback's socket buffers hold between them, so a peer that stops reading stops the body too.
const BIG = 48 * 1024 * 1024;
const part = (origin: string, size: number) => ({ url: `${origin}/part`, headers: { "content-length": String(size) } });

test("a PUT whose connection stops taking bytes is given up as stalled, long before its deadline", async t => {
  const fake = await storage(() => "quiet");
  t.after(fake.close);
  const api = apiWithStall(fake.origin, 300);
  t.after(() => api.close());
  const started = Date.now();
  let handed = 0;
  const failure = await api.uploadPart(part(fake.origin, BIG), new Uint8Array(BIG), sent => { handed = sent; }, 16).then(() => null, error => error as unknown);
  const took = Date.now() - started;
  assert.ok(failure instanceof UploadInterrupted, `expected UploadInterrupted, got ${String(failure)}`);
  assert.equal(failure.cause, "it stalled, with nothing moving for 1 s");
  assert.equal(failure.message, "The upload did not finish: it stalled, with nothing moving for 1 s. Run opengame deploy again to resume the same operation.");
  assert.ok(took >= 300 && took < 10_000, `given up after ${took} ms, not after the ${LIMITS.platform.deploy.uploadTimeoutMs} ms deadline`);
  assert.ok(handed > 0 && handed < BIG, `the body had stopped part of the way (${handed} of ${BIG})`);
  assert.equal(UPLOAD_STALL_MS, 30_000);
  // Fifteen times the gap between pieces at the slowest planned rate shared by every stream.
  const slowestStream = LIMITS.platform.deploy.minimumUploadBytesPerSecond / LIMITS.platform.incrementalUpload.concurrency;
  assert.ok(UPLOAD_STALL_MS / 1000 >= 15 * (16 * 1024 / slowestStream), "a link at the slowest planned rate is never read as stalled");
});

test("a body that keeps moving is not stalled, and neither is storage that answers late once it has the whole body", async t => {
  const fake = await storage(connection => connection === 1 ? "take" : "late", 900);
  t.after(fake.close);
  const api = apiWithStall(fake.origin, 300);
  t.after(() => api.close());
  let pieces = 0;
  await api.uploadPart(part(fake.origin, BIG), new Uint8Array(BIG), () => { pieces++; }, 16);
  assert.ok(pieces >= BIG / (64 * 1024), `the body went in small pieces (${pieces})`);
  // The whole body is handed over in a moment, and the answer comes three stall windows later.
  const small = 200_000;
  await api.uploadPart(part(fake.origin, small), new Uint8Array(small), undefined, 16);
  assert.deepEqual(fake.seen, ["take", "late"]);
});

test("a file whose first connection goes quiet is sent again on a new one, and the deploy goes on", async t => {
  // The first connection stalls; the retry's lands.
  const fake = await storage(connection => connection === 1 ? "quiet" : "take");
  t.after(fake.close);
  const real = apiWithStall(fake.origin, 300);
  t.after(() => real.close());
  const bytes = new Uint8Array(BIG).fill(7);
  const file: IncrementalFile = { path: "game.wasm", byteSize: BIG, sha256: createHash("sha256").update(bytes).digest("hex") };
  const partBytes = MULTIPART.partBytes, count = archivePartCount(BIG, partBytes);
  const have = new Set<number>(), signings: number[][] = [];
  let verified = false;
  const notices: string[] = [];
  const output = new Output(true, line => { const event = JSON.parse(line) as { type?: string; code?: string; message?: string }; if (event.type === "notice") notices.push(`${event.code}: ${event.message}`); });
  // The upload routes, answered here; the PUTs go through the real client to the storage above.
  const api = {
    json: async (path: string, init: { body?: { parts?: number[]; hashes?: string[] } } = {}) => {
      if (path.endsWith("/files/plan")) return { files: verified ? [] : [{ sha256: file.sha256, byteSize: file.byteSize }], totalFiles: 1 };
      if (path.endsWith("/files/verify")) { assert.equal(have.size, count, "every part had landed before the file was verified"); verified = true; return { files: [{ sha256: file.sha256, byteSize: file.byteSize, verified: true }] }; }
      if (path.endsWith(`/files/${file.sha256}/parts`)) {
        const asked = init.body!.parts!;
        if (asked.length) signings.push(asked);
        return { file: { sha256: file.sha256, byteSize: BIG, partBytes, partCount: count, uploaded: false, uploadedParts: [...have] },
          parts: asked.map(number => ({ partNumber: number, url: `${fake.origin}/part?n=${number}`, expiresInSeconds: 3600, headers: { "content-length": String(archivePartBytes(BIG, partBytes, number)) } })) };
      }
      throw new Error(`unexpected ${path}`);
    },
    uploadPart: async (value: { url: string }, body: Uint8Array, progress: (sent: number) => void, streams: number) => {
      await real.uploadPart(value, body, progress, streams);
      have.add(Number(new URL(value.url).searchParams.get("n")));
    },
  } as unknown as Api;
  const first = { missing: [], reusedFiles: 0, reusedBytes: 0, totalFiles: 1, totalBytes: BIG, nextCursor: null };
  const result = await sendFiles(api, "token", "operation", [file], first, output, { route: "files", packs: true, read: async (_file, offset, length) => bytes.subarray(offset, offset + length) });
  assert.deepEqual(result, { verifiedFiles: 1, verifiedBytes: BIG });
  assert.equal(fake.seen[0], "quiet");
  assert.equal(fake.seen.filter(how => how === "take").length, count, "the stalled part went again, and every part landed once");
  assert.equal(notices.length, 1);
  assert.match(notices[0]!, /^upload_retrying: An upload was interrupted \(it stalled, with nothing moving for 1 s\)\. Trying it again, 2 of 3; everything already sent is kept\.$/);
});
