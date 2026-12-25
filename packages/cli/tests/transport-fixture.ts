import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { LIMITS } from "@opengame/shared";
import { archivePartBytes, archivePartCount, SOLO_PACK_FILE_BYTES_MAX, type IncrementalFile } from "@opengame/protocol";
import { TRANSPORT_HEADERS } from "../src/transport";
import { UploadInterrupted, type Api } from "../src/http";
import { CliError, Output } from "../src/output";

/* The upload routes as transport.test.ts and token-limit.test.ts need them. */

const UPLOAD = LIMITS.platform.incrementalUpload, MULTIPART = LIMITS.platform.deploy.multipart;
export const quiet = () => new Output(true, () => {});
export const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** A stand-in for the upload routes: pages of up to the size asked for, a verification page, and parts. */
export function fakeServer(files: IncrementalFile[], options: { held?: Record<string, number[]>; dropPart?: (hash: string, part: number, attempt: number) => boolean;
  missingOnce?: string } = {}) {
  const distinct = [...new Map(files.map(file => [file.sha256, file])).values()];
  const verified = new Set<string>(), parts = new Map<string, Set<number>>(Object.entries(options.held ?? {}).map(([hash, list]) => [hash, new Set(list)]));
  const log = { pageHeaders: [] as (Record<string, string> | undefined)[], verifies: [] as { hashes: string[]; timeoutMs?: number }[], signings: [] as number[][],
    puts: 0, partPuts: [] as string[], checksums: [] as (string | undefined)[], live: 0, peak: 0, streams: new Set<number>(),
    plans: 0, packs: [] as { files: number; bytes: number }[] };
  const attempts = new Map<string, number>();
  let missingOnce = options.missingOnce;
  // As the server pages: a cursor into every distinct file, listing the ones in that stretch still unverified.
  const pageAt = (cursor: number, asked: number) => {
    const slice = distinct.slice(cursor, cursor + asked).filter(file => !verified.has(file.sha256));
    return { missing: slice.map(file => ({ sha256: file.sha256, byteSize: file.byteSize, upload: { sha: file.sha256 } })), reusedFiles: 0, reusedBytes: 0,
      totalFiles: files.length, totalBytes: files.reduce((sum, file) => sum + file.byteSize, 0), nextCursor: cursor + asked < distinct.length ? cursor + asked : null };
  };
  const busy = async <T>(work: () => Promise<T>) => {
    log.live++; log.peak = Math.max(log.peak, log.live);
    try { await new Promise(resolve => setTimeout(resolve, 5)); return await work(); } finally { log.live--; }
  };
  const api = {
    json: async (path: string, init: { body?: { hashes?: string[]; parts?: number[] }; headers?: Record<string, string>; timeoutMs?: number; bytes?: Uint8Array; responseBytesMax?: number } = {}) => {
      if (path.endsWith("/files/plan")) {
        log.plans++;
        assert.equal(init.responseBytesMax, UPLOAD.planResponseBytesMax, "a plan's answer may be past the ordinary response cap");
        return { files: distinct.filter(file => !verified.has(file.sha256)).map(file => ({ sha256: file.sha256, byteSize: file.byteSize })), totalFiles: distinct.length };
      }
      if (path.endsWith("/files/pack")) {
        // The wire format file-packs.ts reads: a four-byte length, the JSON header, then the files end to end.
        const body = Buffer.from(init.bytes!), length = body.readUInt32LE(0);
        const head = JSON.parse(body.subarray(4, 4 + length).toString()) as { files: { sha256: string; byteSize: number }[] };
        assert.ok(body.byteLength <= UPLOAD.bodyBytesMax, `a pack of ${body.byteLength} bytes`);
        assert.ok(head.files.length <= UPLOAD.packFilesMax);
        let at = 4 + length;
        const fresh: string[] = [];
        for (const file of head.files) {
          // A file past packFileBytesMax comes alone, and only to a server that says soloPacks (file-packs.ts).
          assert.ok(file.byteSize <= UPLOAD.packFileBytesMax || (head.files.length === 1 && file.byteSize <= SOLO_PACK_FILE_BYTES_MAX));
          assert.equal(sha(body.subarray(at, at + file.byteSize)), file.sha256);
          at += file.byteSize;
          if (!verified.has(file.sha256)) fresh.push(file.sha256);
          verified.add(file.sha256);
        }
        assert.equal(at, body.byteLength);
        log.packs.push({ files: head.files.length, bytes: body.byteLength });
        return { files: fresh.map(hash => ({ sha256: hash, byteSize: distinct.find(file => file.sha256 === hash)!.byteSize, verified: true })) };
      }
      if (path.includes("?cursor=")) {
        log.pageHeaders.push(init.headers);
        return { files: pageAt(Number(new URL(path, "https://x.invalid").searchParams.get("cursor")), Number(init.headers?.["x-opengame-upload-page-files"] ?? UPLOAD.batchFilesMax)) };
      }
      if (path.endsWith("/files/verify")) {
        const hashes = init.body!.hashes!;
        log.verifies.push({ hashes, ...(init.timeoutMs ? { timeoutMs: init.timeoutMs } : {}) });
        if (missingOnce && hashes.includes(missingOnce)) {
          missingOnce = undefined;
          parts.get(hashes[0]!)?.delete(1);
          throw new CliError("upload_missing", "1 of 5 parts of a file have not arrived. Send them and try again.", 5, { retry: "later" });
        }
        for (const hash of hashes) verified.add(hash);
        return { files: hashes.map(hash => ({ sha256: hash, byteSize: distinct.find(file => file.sha256 === hash)!.byteSize, verified: true })) };
      }
      const partMatch = /\/files\/([0-9a-f]{64})\/parts$/.exec(path);
      if (partMatch) {
        const hash = partMatch[1]!, file = distinct.find(item => item.sha256 === hash)!, asked = init.body!.parts!;
        if (asked.length) log.signings.push(asked);
        // The server refuses a part the file does not have, and the whole request with it (signFileParts).
        const count = archivePartCount(file.byteSize, MULTIPART.partBytes), outside = asked.find(part => part > count);
        if (outside !== undefined) throw new CliError("invalid_request", `This file has ${count} parts, so there is no part ${outside}.`, 1);
        assert.ok(asked.length <= MULTIPART.partsPerRequestMax);
        const have = parts.get(hash) ?? new Set<number>();
        return { file: { sha256: hash, byteSize: file.byteSize, partBytes: MULTIPART.partBytes, partCount: archivePartCount(file.byteSize, MULTIPART.partBytes),
          uploaded: false, uploadedParts: [...have].sort((a, b) => a - b) },
        parts: asked.map(part => ({ partNumber: part, url: `https://r2.invalid/${hash}?part=${part}`, expiresInSeconds: 3600,
          headers: { "content-length": String(archivePartBytes(file.byteSize, MULTIPART.partBytes, part)) } })) };
      }
      throw new Error(`unexpected ${path}`);
    },
    uploadFile: (value: { sha: string }, bytes: Uint8Array, progress: (sent: number) => void, checksum?: string, streams?: number) => busy(async () => {
      log.puts++; log.checksums.push(checksum); log.streams.add(streams ?? 1);
      assert.equal(sha(bytes), value.sha);
      progress(bytes.byteLength);
    }),
    uploadPart: (value: { url: string }, bytes: Uint8Array, progress: (sent: number) => void) => busy(async () => {
      const url = new URL(value.url), hash = url.pathname.slice(1), part = Number(url.searchParams.get("part"));
      const key = `${hash}:${part}`, attempt = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, attempt);
      log.partPuts.push(key);
      if (options.dropPart?.(hash, part, attempt)) throw new UploadInterrupted("the connection dropped");
      progress(bytes.byteLength);
      if (!parts.has(hash)) parts.set(hash, new Set());
      parts.get(hash)!.add(part);
    }),
  } as unknown as Api;
  return { api, log, verified, parts };
}

/** A large file whose bytes are made on demand, so a test can send a gigabyte without holding one. */
export const synthetic = (byteSize: number, label: string): IncrementalFile => ({ path: `assets/${label}.pak`, byteSize, sha256: sha(Buffer.from(label)) });
export const fill = (offset: number, length: number) => new Uint8Array(length).fill(offset / MULTIPART.partBytes & 0xff);

export const firstPage = async (api: Api) => (await api.json("/x?cursor=0", { headers: TRANSPORT_HEADERS })).files;
