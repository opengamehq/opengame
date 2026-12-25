import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { lastWatchRead, nextWatchWait } from "../src/deploy";
import { cleanEnv, events, fakeApi, reply, spawnCli, tempDir, token } from "./shell";

const gameId = "11111111-1111-4111-8111-111111111111";
const id = "33333333-3333-4333-8333-333333333333";
const cursor = "a".repeat(64);
const op = { id, gameId, state: "checking", releaseId: null, error: null };

async function runStatus(mode: "changed" | "reconnect" | "revoked" | "fatal" | "legacy" | "timeout" | "quiet" | "busy" | "limited" | "late") {
  let reads = 0;
  const times: number[] = [];
  const api = await fakeApi((req, res) => {
    if (req.url === `/api/v1/games/${gameId}`) return reply(res, 200, { game: { id: gameId, title: "Orbit", publicId: "orbitrun01", visibility: "draft", latestOperation: op, publication: null } });
    if (!req.url?.startsWith(`/api/v1/operations/${id}`)) return;
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    assert.equal(req.method, "GET");
    assert.equal(req.headers["idempotency-key"], undefined);
    const request = new URL(req.url, api.origin);
    times.push(Date.now()); reads++;
    if (reads === 1) {
      assert.equal(request.search, "");
      return reply(res, 200, { operation: { ...op, ...(mode === "legacy" || mode === "quiet" || mode === "late" ? {} : { waitCursor: cursor }) } });
    }
    if (mode === "legacy" || mode === "quiet" || mode === "late") assert.equal(request.search, "");
    else {
      assert.equal(request.searchParams.get("after"), cursor);
      assert.ok(/^\d+$/.test(request.searchParams.get("waitMs")!));
      assert.ok(Number(request.searchParams.get("waitMs")) <= 20000);
    }
    if (mode === "revoked") return reply(res, 401, { error: "token_revoked" });
    if (mode === "fatal") return reply(res, 503, { error: "temporarily_unavailable", retry: "never", message: "Contact support." });
    if (mode === "reconnect" && reads === 2) { res.destroy(); return; }
    if (mode === "timeout") return reply(res, 200, { operation: { ...op, waitCursor: cursor } });
    // An older server with nothing new once more, then the answer.
    if (mode === "quiet" && reads < 3) return reply(res, 200, { operation: op });
    if (mode === "quiet") return reply(res, 200, { operation: { ...op, state: "ready", releaseId: "44444444-4444-4444-8444-444444444444" } });
    // Ready only in the watch's last seconds, which the old two-second pace always reached.
    if (mode === "late" && Date.now() - times[0]! < 5_500) return reply(res, 200, { operation: op });
    if (mode === "late") return reply(res, 200, { operation: { ...op, state: "ready", releaseId: "44444444-4444-4444-8444-444444444444" } });
    if (mode === "busy" && reads === 2) return reply(res, 503, { error: "temporarily_unavailable" }, { "retry-after": "4" });
    // An upload that used the whole of the token's minute, refused on the first read after it.
    if (mode === "limited" && reads === 2) return reply(res, 429, { error: "rate_limited", retry: "later", retryAfterSeconds: 4 }, { "retry-after": "4" });
    return reply(res, 200, { operation: { ...op, state: "ready", releaseId: "44444444-4444-4444-8444-444444444444", ...(mode === "legacy" ? {} : { waitCursor: "b".repeat(64) }) } });
  });
  const root = await tempDir("og-status-wait-");
  try {
    await mkdir(join(root.dir, ".opengame"));
    await writeFile(join(root.dir, ".opengame/project.json"), JSON.stringify({ version: 1, origin: api.origin, gameId }));
    const result = await spawnCli(["status", root.dir, "--watch", "--timeout", mode === "timeout" ? "1.23456" : mode === "quiet" ? "20" : "7", "--jsonl"], {
      env: cleanEnv({ OPENGAME_API_URL: api.origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" }), deadlineMs: mode === "quiet" ? 25000 : 12000,
    });
    assert.equal(result.hung, false);
    assert.ok(!result.stdout.includes(token));
    return { result, reads, times, all: events(result.stdout), seen: api.seen };
  } finally { await api.close(); await root.remove(); }
}

test("bundled watch reconnects with authenticated cursor GETs and preserves immediate polling for old servers", async () => {
  for (const mode of ["changed", "reconnect", "legacy"] as const) {
    const { result, reads, times, all, seen } = await runStatus(mode);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.equal((all.at(-1)!.data as { state: string }).state, "ready");
    assert.equal(reads, mode === "reconnect" ? 3 : 2);
    if (mode === "legacy") assert.ok(times[1] - times[0] >= 1900);
    assert.ok(seen.every(request => request.method === "GET"), "watch never creates or replays mutations");
  }
});

test("a watch on an older server waits longer after each read that changed nothing, never less than the interval", async () => {
  const { result, reads, times } = await runStatus("quiet");
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(reads, 3);
  const gaps = times.slice(1).map((at, index) => at - times[index]!);
  // Two seconds, then four, each up to half as long again (pollDelayMs): at most nine of the twenty.
  assert.ok(gaps[0]! >= 1_900 && gaps[0]! <= 3_400, `first wait ${gaps[0]} ms`);
  assert.ok(gaps[1]! >= 3_900, `second wait ${gaps[1]} ms doubles`);
});

test("backing off never costs a watch the last read its old interval made before the deadline", async () => {
  for (let run = 0; run < 3; run++) {
    const { result, all } = await runStatus("late");
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.equal((all.at(-1)!.data as { state: string }).state, "ready");
  }
});

test("a backed-off pace inside the deadline's last second is moved to the read that still has time to answer", () => {
  const deadline = 1_007_000;
  // The jittered pace lands 15 ms before the deadline: the read would be aborted unanswered.
  assert.equal(lastWatchRead(deadline - 2_700, deadline - 15, deadline), deadline - 1_000);
  assert.equal(lastWatchRead(deadline - 2_700, deadline + 800, deadline), deadline - 1_000);
  // Never sooner than the plain interval, and a pace with room to spare is kept.
  assert.equal(lastWatchRead(deadline - 400, deadline - 15, deadline), deadline - 400);
  assert.equal(lastWatchRead(deadline - 2_700, deadline - 1_001, deadline), deadline - 1_001);
  // The interval itself reaches the deadline: no read was owed.
  assert.equal(lastWatchRead(deadline, deadline + 800, deadline), deadline + 800);
});

test("a watch honours the server's Retry-After on a failed read", async () => {
  const { result, reads, times } = await runStatus("busy");
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(reads, 3);
  assert.ok(times[2]! - times[1]! >= 3_900, `waited ${times[2]! - times[1]!} ms of the four seconds asked`);
});

test("a watch waits out the token's spent minute", async () => {
  const { result, reads, times } = await runStatus("limited");
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(reads, 3);
  assert.ok(times[2]! - times[1]! >= 3_900, `waited ${times[2]! - times[1]!} ms of the four seconds asked`);
});

test("revocation and nonretryable server failures stop watch without retrying", async () => {
  for (const mode of ["revoked", "fatal"] as const) {
    const { result, reads } = await runStatus(mode);
    assert.equal(result.code, mode === "revoked" ? 3 : 5, result.stdout);
    assert.equal(reads, 2);
    assert.match(result.stdout, mode === "revoked" ? /token_revoked/ : /Contact support/);
  }
});

test("a pace that reaches the deadline does not schedule another read", () => {
  const now = 1_000_000;
  const paced = nextWatchWait(now, now + 30, 2_000);
  assert.equal(paced.read, false);
  assert.equal(paced.waitMs, 30);
  assert.deepEqual(nextWatchWait(now, now + 5_000, 0), { read: true, waitMs: 0 });
  assert.deepEqual(nextWatchWait(now, now + 5_000, 2_000), { read: true, waitMs: 2_000 });
  assert.deepEqual(nextWatchWait(now + 5_000, now + 5_000, 2_000), { read: false, waitMs: 0 });
});

test("fractional watch deadlines remain bounded and a prematurely answered wait cannot spin", async () => {
  const { result, reads } = await runStatus("timeout");
  assert.equal(result.code, 5, result.stdout);
  assert.match(result.stdout, /checks_pending/);
  assert.ok(result.ms < 4000);
  assert.equal(reads, 2, "the unchanged immediate answer is paced until the deadline");
});


test("the watch deadline aborts a held HTTP request and closes the client", async () => {
  let disconnected = false;
  const server = createServer((req, res) => {
    if (req.url === `/api/v1/games/${gameId}`) return reply(res, 200, { game: { id: gameId, title: "Orbit", publicId: "orbitrun01", visibility: "draft", latestOperation: op, publication: null } });
    if (req.url === `/api/v1/operations/${id}`) return reply(res, 200, { operation: { ...op, waitCursor: cursor } });
    if (req.url?.startsWith(`/api/v1/operations/${id}?`)) {
      assert.equal(req.headers.authorization, `Bearer ${token}`);
      res.once("close", () => { disconnected = true; });
      return;
    }
    reply(res, 404, { error: "not_found" });
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const root = await tempDir("og-status-cancel-");
  try {
    await mkdir(join(root.dir, ".opengame"));
    await writeFile(join(root.dir, ".opengame/project.json"), JSON.stringify({ version: 1, origin, gameId }));
    const run = await spawnCli(["status", root.dir, "--watch", "--timeout", "1", "--jsonl"], {
      env: cleanEnv({ OPENGAME_API_URL: origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" }), deadlineMs: 5000,
    });
    assert.equal(run.hung, false);
    assert.equal(run.code, 5, run.stdout);
    assert.match(run.stdout, /checks_pending/);
    assert.ok(run.ms < 4000);
    assert.equal(disconnected, true);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await root.remove();
  }
});
