import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { GameManifest } from "@opengame/protocol";
import { replyBootstrap, startupInformation } from "./bootstrap-fixture";

/**
 * `opengame deploy` sending its archive in parts (src/archive-parts.ts), against a stand-in
 * server and storage. What is pinned: the CLI asks for parts only from a server that says
 * it takes them; every part is the archive's own slice at the length the server signed,
 * sent with no credential and no header but its length; a part that drops is signed again
 * and resent alone; and a second run of the same deploy sends only what the first did not.
 *
 * Parts here are 5 MiB, R2's smallest, of an archive a little over 12 MiB, so three parts
 * with a short last one. The real size is limits.json's, and the server decides it.
 */

const run = promisify(execFile);
const binary = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const manifest: GameManifest = { title: "Night shift", description: "Survive until dawn with a light and a dwindling battery.", genre: "shooter-survival", controls: ["keyboard"] };
const token = "ogt_" + "a".repeat(16) + "_" + "b".repeat(43);
const PART = 5 * 1024 * 1024;
const id = "11111111-1111-4111-8111-111111111111";

type Put = { part: number; bytes: Buffer; headers: IncomingMessage["headers"] };

async function body(req: IncomingMessage) { const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk as Buffer); return Buffer.concat(chunks); }

/** A deploy server whose storage keeps parts by number, across runs of the CLI. */
async function partsServer(options: { archiveParts?: boolean; drop?: (part: number, attempt: number) => boolean;
  /** Answers this many signing requests with the server's own 503 first. */
  signOutages?: number;
  /** This many deploy requests are refused by the token's own limit first, with a second left in its minute. */
  limitedCreates?: number;
  /** Storage forgets the upload after this many parts: later part PUTs answer 404, and the object is there. */
  completedElsewhereAfter?: number }) {
  let origin = "", state = "uploading", size = 0;
  const requests: Record<string, unknown>[] = [], puts: Put[] = [], held = new Map<number, Buffer>(), signed = new Map<number, number>();
  const keys = new Set<string>(), signings: number[][] = [];
  let limited = options.limitedCreates ?? 0;
  let outages = options.signOutages ?? 0, objectThere = false, forgotten = 0;
  const count = () => Math.ceil(size / PART);
  const length = (part: number) => part < count() ? PART : size - PART * (count() - 1);
  const op = () => ({ id, state, gameId: null, releaseId: null, error: null });
  const descriptor = () => ({ byteSize: size, partBytes: PART, partCount: count(), uploadedParts: [...held.keys()].sort((a, b) => a - b), partsUrl: `/api/v1/operations/${id}/upload/parts` });
  const server = createServer(async (req, res) => {
    if (replyBootstrap(req, res, token, options.archiveParts ? { capabilities: { incrementalUpload: false, archiveParts: true } } : {})) return;
    const url = new URL(req.url!, origin);
    if (url.pathname === "/storage") {
      const part = Number(url.searchParams.get("partNumber")), attempt = Number(url.searchParams.get("try"));
      const bytes = await body(req);
      puts.push({ part, bytes, headers: req.headers });
      if (options.completedElsewhereAfter !== undefined && puts.length > options.completedElsewhereAfter) {
        objectThere = true; state = "queued"; forgotten++; res.statusCode = 404; res.end("<Error><Code>NoSuchUpload</Code></Error>"); return;
      }
      if (options.drop?.(part, attempt)) { res.destroy(); return; }
      if (bytes.byteLength !== Number(url.searchParams.get("length"))) { res.statusCode = 403; res.end(); return; }
      held.set(part, bytes); res.statusCode = 200; res.end(); return;
    }
    res.setHeader("content-type", "application/json");
    if (url.pathname === "/api/v1/limits") { res.end(JSON.stringify(startupInformation())); return; }
    if (url.pathname === "/api/v1/deploys" && limited-- > 0) {
      await body(req);
      res.statusCode = 429; res.setHeader("retry-after", "1");
      res.end(JSON.stringify({ error: "rate_limited", message: "This token has made too many requests.", retry: "later", retryAfterSeconds: 1 })); return;
    }
    if (url.pathname === "/api/v1/deploys") {
      const request = JSON.parse((await body(req)).toString());
      requests.push(request); keys.add(String(req.headers["idempotency-key"]));
      size = request.byteSize;
      res.end(JSON.stringify(request.multipart ? { operation: op(), multipart: descriptor() }
        : { operation: op(), upload: { url: `${origin}/single`, headers: { "content-type": "application/zip", "content-length": String(size), "if-none-match": "*" } } }));
      return;
    }
    if (url.pathname === "/single") { await body(req); state = "queued"; res.end(); return; }
    if (url.pathname === `/api/v1/operations/${id}/upload/parts`) {
      // Every number asked for is signed, as archive-parts.ts on the server does; the CLI asks for several at once.
      const numbers = JSON.parse((await body(req)).toString()).parts as number[];
      signings.push(numbers);
      if (outages > 0) {
        outages--; res.statusCode = 503;
        res.end(JSON.stringify({ error: "temporarily_unavailable", message: "Try again shortly.", retry: "later", retryAfterSeconds: 1 })); return;
      }
      res.end(JSON.stringify({ parts: numbers.map(part => {
        signed.set(part, (signed.get(part) ?? 0) + 1);
        return { partNumber: part, expiresInSeconds: 3600, headers: { "content-length": String(length(part)) },
          url: `${origin}/storage?partNumber=${part}&try=${signed.get(part)}&length=${length(part)}` };
      }) }));
      return;
    }
    if (url.pathname === `/api/v1/operations/${id}/upload` && req.method === "POST") {
      res.end(JSON.stringify(objectThere ? { operation: op(), uploaded: true } : { operation: op(), multipart: descriptor() })); return;
    }
    if (url.pathname === `/api/v1/operations/${id}/upload` && req.method === "PUT") {
      if (requests.at(-1)?.multipart && held.size !== count() && !objectThere) { res.statusCode = 409; res.end(JSON.stringify({ error: "upload_missing", message: "Parts are missing." })); return; }
      state = "queued";
    }
    res.end(JSON.stringify({ operation: op() }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const root = await mkdtemp(join(tmpdir(), "og-deploy-parts-"));
  await writeFile(join(root, "opengame.json"), JSON.stringify(manifest));
  await writeFile(join(root, "index.html"), "<!doctype html><title>Parts</title>");
  // Random, so it does not compress: the archive is about as big as this file.
  await writeFile(join(root, "pak.bin"), randomBytes(12 * 1024 * 1024));
  const env = { ...process.env, OPENGAME_API_URL: origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" };
  const deploy = (extra: Record<string, string> = {}) => run(process.execPath, [binary, "deploy", root, "--jsonl", "--no-wait"], { env: { ...env, ...extra }, maxBuffer: 16 * 1024 * 1024 })
    .then(r => ({ code: 0, stdout: r.stdout }), (e: { code: number; stdout: string }) => e)
    .then(result => ({ ...result, events: result.stdout.trim().split("\n").map(line => JSON.parse(line)) }));
  const close = async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); };
  return { root, deploy, close, requests, puts, held, signed, signings, keys, state: () => state, forgotten: () => forgotten };
}

test("an archive goes up in parts: its own slices, signed lengths, no credential, a dropped part resent alone", async () => {
  const fake = await partsServer({ archiveParts: true, drop: (part, attempt) => part === 2 && attempt === 1 });
  try {
    const result = await fake.deploy();
    assert.equal(result.code, 0, result.stdout);
    assert.equal(fake.state(), "queued");
    const request = fake.requests[0]!;
    assert.equal(request.multipart, true);
    // The joined parts are the archive the request described.
    const joined = Buffer.concat([1, 2, 3].map(part => fake.held.get(part)!));
    assert.equal(joined.byteLength, request.byteSize);
    assert.equal(createHash("sha256").update(joined).digest("hex"), request.sha256);
    assert.deepEqual([...fake.signed.entries()].sort(), [[1, 1], [2, 2], [3, 1]]);
    // One request signs every part the pool is about to send; a request a part was 256 round trips for 4 GiB.
    assert.deepEqual(fake.signings, [[1, 2, 3], [2]], "the first request signs all three parts, and the drop re-signs only its own");
    assert.equal(result.events.filter(event => event.code === "upload_retrying").length, 1);
    for (const put of fake.puts) {
      assert.equal(put.headers.authorization, undefined, "storage never sees the account token");
      assert.equal(put.headers["if-none-match"], undefined);
      assert.equal(put.headers["content-type"], undefined);
    }
    const progress = result.events.filter(event => event.type === "progress" && event.stage === "upload");
    assert.equal(progress.at(-1).bytes, request.byteSize);
  } finally { await fake.close(); }
});

// Until 18 Nov 2026 a part out of tries ended the run and asked the person to run deploy
// again, which resumed it. The run now resumes itself (deploy.ts, RESUME_WAITS_S).
test("a part that keeps dropping is resumed by the same run, with only the missing part sent again", async () => {
  const fake = await partsServer({ archiveParts: true, drop: (part, attempt) => part === 2 && attempt <= 4 });
  try {
    const result = await fake.deploy();
    assert.equal(result.code, 0, result.stdout);
    const resumed = result.events.filter(event => event.code === "upload_resuming");
    assert.equal(resumed.length, 1);
    assert.equal(resumed[0].message, "The connection dropped during the upload. Trying again in 5 s (1 of 4); everything already sent is kept.");
    assert.equal(fake.keys.size, 1, "the resumed round asked for the same operation");
    assert.deepEqual(fake.puts.filter(put => put.part !== 2).map(put => put.part).sort(), [1, 3], "parts already held were not sent again");
    assert.equal(fake.state(), "queued");
  } finally { await fake.close(); }
});

/* The folder lock is let go while a round waits, so another deploy from the same folder can
   replace the saved one in those seconds (Greptile on opengamehq/opengame#20). The waiting run
   must not pick that one up and report it as its own. */
test("a resume round stops when another deploy replaced this one while it waited", async () => {
  let replaced = false;
  const fake = await partsServer({ archiveParts: true, drop: (part, attempt) => {
    if (part !== 2) return false;
    if (attempt === 3 && !replaced) {
      replaced = true;
      // After the round has given up and let go of the lock, and well inside its 5 s wait.
      setTimeout(async () => {
        const path = join(fake.root, ".opengame/project.json");
        const state = JSON.parse(await readFile(path, "utf8"));
        state.deploy.key = randomUUID();
        await writeFile(path, JSON.stringify(state));
      }, 1500);
    }
    return true;
  } });
  try {
    const result = await fake.deploy({ OPENGAME_UPLOAD_RESUME_ROUNDS: "1" });
    assert.ok(replaced);
    assert.notEqual(result.code, 0, result.stdout);
    assert.equal(result.events.filter(event => event.code === "upload_resuming").length, 1);
    assert.equal(result.events.at(-1).code, "project_busy", result.stdout);
    assert.match(result.events.at(-1).message, /replaced this upload while it waited to resume/);
    assert.equal(fake.requests.length, 1, "no deploy was started or resumed for the replacement");
    assert.equal(fake.signings.flat().filter(part => part !== 2).length, 2, "the stopped round signed nothing more");
  } finally { await fake.close(); }
});

test("a link that never comes back ends the run after its rounds, and the next run resumes the same deploy", async () => {
  let failing = true;
  const fake = await partsServer({ archiveParts: true, drop: part => failing && part === 2 });
  try {
    // One round, so the test waits 5 s and not the whole 110.
    const first = await fake.deploy({ OPENGAME_UPLOAD_RESUME_ROUNDS: "1" });
    assert.equal(first.code, 5, first.stdout);
    assert.equal(first.events.filter(event => event.code === "upload_resuming").length, 1);
    assert.equal(first.events.at(-1).code, "upload_interrupted");
    assert.match(first.events.at(-1).message, /parts already sent are kept/);
    assert.deepEqual([...fake.held.keys()].sort(), [1, 3]);
    failing = false;
    const before = fake.puts.length;
    const second = await fake.deploy();
    assert.equal(second.code, 0, second.stdout);
    assert.deepEqual(fake.puts.slice(before).map(put => put.part), [2]);
    assert.equal(fake.keys.size, 1, "the rerun asked for the same operation");
    assert.equal(fake.state(), "queued");
  } finally { await fake.close(); }
});

test("a server that does not say it takes parts gets one PUT, as before", async () => {
  const fake = await partsServer({});
  try {
    const result = await fake.deploy();
    assert.equal(result.code, 0, result.stdout);
    assert.equal(fake.requests[0]!.multipart, undefined);
    assert.equal(fake.puts.length, 0);
  } finally { await fake.close(); }
});

test("a deploy request refused by the token's spent minute waits for the next one, as a resume inside it needs", async () => {
  const fake = await partsServer({ archiveParts: true, limitedCreates: 2 });
  try {
    const result = await fake.deploy();
    assert.equal(result.code, 0, result.stdout);
    assert.equal(fake.requests.length, 1);
    assert.equal(result.events.filter(event => event.code === "upload_paused").length, 1);
  } finally { await fake.close(); }
});

test("a signing request the server could not answer this time is asked again, not the end of the upload", async () => {
  const fake = await partsServer({ archiveParts: true, signOutages: 1 });
  try {
    const result = await fake.deploy();
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.events.filter(event => event.code === "upload_request_retrying").length, 1);
    assert.equal(fake.state(), "queued");
  } finally { await fake.close(); }
});

test("storage answering 404 for a part is asked about rather than re-signed: an upload completed elsewhere is done", async () => {
  const fake = await partsServer({ archiveParts: true, completedElsewhereAfter: 1 });
  try {
    const result = await fake.deploy();
    assert.equal(result.code, 0, result.stdout);
    assert.ok(fake.forgotten() > 0, "storage answered 404 at least once");
    assert.equal(result.events.filter(event => event.code === "upload_retrying").length, 0, "a forgotten upload is not retried as an interruption");
    assert.equal(fake.state(), "queued");
  } finally { await fake.close(); }
});

/* The pause between an interrupted upload's tries is 1 s, doubling, at most 8 s, for every
   upload route (http.ts). This package's `npm test` sets OPENGAME_TEST_RETRY_PAUSE_MS=100, which
   only this file's runs above and the other upload tests feel; here it is held to the schedule,
   and to shortening it only, so a typo cannot quietly put the real pauses back or lengthen them. */
test("the pause between upload tries is 1, 2, 4 and then 8 s, and the test variable can only shorten it", async () => {
  const { uploadRetryPauseMs } = await import("../src/http");
  const before = process.env.OPENGAME_TEST_RETRY_PAUSE_MS;
  try {
    delete process.env.OPENGAME_TEST_RETRY_PAUSE_MS;
    assert.deepEqual([1, 2, 3, 4, 5, 9].map(uploadRetryPauseMs), [1000, 2000, 4000, 8000, 8000, 8000]);
    process.env.OPENGAME_TEST_RETRY_PAUSE_MS = "100";
    assert.deepEqual([1, 2, 3, 4, 5].map(uploadRetryPauseMs), [100, 200, 400, 800, 800]);
    for (const ignored of ["5000", "0", "-1", "fast", "2.5"]) {
      process.env.OPENGAME_TEST_RETRY_PAUSE_MS = ignored;
      assert.equal(uploadRetryPauseMs(1), 1000, `OPENGAME_TEST_RETRY_PAUSE_MS=${ignored}`);
    }
  } finally { if (before === undefined) delete process.env.OPENGAME_TEST_RETRY_PAUSE_MS; else process.env.OPENGAME_TEST_RETRY_PAUSE_MS = before; }
});
