import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";

/**
 * `opengame saves` against a stand-in server: what each command sends, what it says before it changes
 * anything, and that a refusal of its own is made before a request that would be written down. Who may
 * ask is the server's to decide, and its own tests hold that.
 */
const run = promisify(execFile);
const binary = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const GAME = "11111111-1111-4111-8111-111111111111", PLAYER = "44444444-4444-4444-8444-444444444444", JOB = "55555555-5555-4555-8555-555555555555", VERSION = "66666666-6666-4666-8666-666666666666";
const REASON = "They wrote in about a lost world", token = "ogt_" + "a".repeat(16) + "_" + "b".repeat(43), head = { apiVersion: "1", gameId: GAME }, day = "2026-12-29T10:00:00.000Z";
const save = (rev: number, over = {}) => ({ rev, label: `World ${rev}`, device: "Chrome on Mac", at: day, bytes: 2048, kind: "json", why: null, version: "1.4", before: null, ...over });
type Sent = { method: string; path: string; body: any };

async function fake() {
  const state = { sent: [] as Sent[], count: 30, cut: false, refuse: null as null | { status: number; body: unknown }, done: true };
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    let text = ""; for await (const chunk of req) text += chunk;
    const send = (status: number, body: unknown) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(body)); };
    if (req.url === "/api/v1/games/tiderunner") return send(200, { game: { id: GAME, publicId: "tiderunner", title: "Tide Runner", visibility: "published", latestOperation: null } });
    const path = req.url!.replace(`/api/v1/games/${GAME}/saves`, ""), key = `${req.method} ${path}`;
    state.sent.push({ method: req.method!, path, body: text ? JSON.parse(text) : null });
    if (state.refuse && req.method === "POST") return send(state.refuse.status, state.refuse.body);
    const theirs = `/players/${PLAYER}`;
    if (key === "GET ") return send(200, { ...head, mode: "on", summary: { players: 2, accounts: 1, slots: 3, bytes: 4096, days: [{ day: "2026-12-28", players: 0, saves: 0, refused: 0, conflicts: 0 }, { day: "2026-12-29", players: 2, saves: 9, refused: 1, conflicts: 1 }] },
      stats: [{ stat: "xp", label: "XP", op: "add", by: "player", players: 2, median: 40, low: 10, high: 90, from: 0, to: 100, bars: [1, 1] }], releases: [{ version: VERSION, name: "1.4", publishedAt: day }] });
    if (key === "GET /players") return send(200, { ...head, players: [{ player: PLAYER, name: "river", account: true, slots: 1, bytes: 2048, label: "World 3\u001b[31m", stats: [{ key: "xp", label: "XP\u001b[31m", value: 1240 }, { key: "coins", label: "Coins", value: 41 }], at: day },
      { player: PLAYER, name: null, account: false, slots: 1, bytes: 512, label: "World 1\u001b[31m", stats: [], at: day }], nextCursor: "17.x" });
    if (key === "GET /find?player=%40river") return send(200, { ...head, player: PLAYER });
    if (key === `GET ${theirs}`) return send(200, { ...head, player: PLAYER, name: "river", stats: [{ key: "xp", label: "XP", value: 40 }], slots: [{ slot: "main", head: 5, fork: null, saves: [save(5), save(3)] }, { slot: "world", head: 1, fork: null, saves: [save(1, { kind: "bytes" })] }] });
    if (key === `POST ${theirs}/main/open`) return send(200, { ...head, player: PLAYER, slot: "main", save: save(JSON.parse(text).rev), text: '{\n  "coins": 5\n}', truncated: false });
    if (key === `POST ${theirs}/main/download`) { res.setHeader("content-type", "application/octet-stream"); return void res.end('{"coins":5}'); }
    if (key === `POST ${theirs}/main/restore`) return send(200, { ...head, player: PLAYER, slot: "main", rev: JSON.parse(text).rev });
    if (key === `GET /restore?before=${VERSION}`) return send(200, { ...head, release: { version: VERSION, name: "1.4", publishedAt: day }, players: state.count });
    if (key === "POST /restore") return send(200, { ...head, job: JOB, players: state.count });
    if (key === `GET /restore/${JOB}`) return send(200, { ...head, job: JOB, total: 30, seen: state.done ? 30 : 10, changed: state.done ? 28 : 9, done: state.done });
    if (key === "POST /export") { res.setHeader("content-type", "application/x-ndjson"); res.write('{"player":"a"}\n'); return void setTimeout(() => state.cut ? res.destroy() : res.end('{"player":"b"}\n'), 30); }
    send(404, { error: "not_found", message: "Not found." });
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  return Object.assign(state, { origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: async () => { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); } });
}
type Ran = { code: number; event: any; events: any[] };
async function world(work: (server: Awaited<ReturnType<typeof fake>>, cli: (...args: string[]) => Promise<Ran>, folder: string) => Promise<void>) {
  const server = await fake(), folder = await mkdtemp(join(tmpdir(), "og-saves-"));
  const env: NodeJS.ProcessEnv = { ...process.env, OPENGAME_API_URL: server.origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1", OPENGAME_TEST_SKIP_LAUNCH_CHECK: "1", OPENGAME_SKILLS_AUTO: "0", OPENGAME_UPDATE_NOTICE: "0" };
  const read = (stdout: string) => stdout.trim().split("\n").map(line => JSON.parse(line));
  try {
    await work(server, async (...args) => {
      let code = 0, stdout: string;
      try { stdout = (await run(process.execPath, [binary, "saves", ...args, "--game", "tiderunner", "--jsonl"], { env, cwd: folder, timeout: 20_000 })).stdout; }
      catch (error) { ({ code, stdout } = error as { code: number; stdout: string }); }
      const events = read(stdout); return { code, events, event: events.at(-1) };
    }, folder);
  } finally { await server.close(); await rm(folder, { recursive: true, force: true }); }
}
const posts = (sent: Sent[]) => sent.filter(one => one.method === "POST");

test("the figures, the players and one player's saves are read and change nothing", () => world(async (server, cli) => {
  const all = await cli();
  assert.equal(all.code, 0); assert.equal(all.event.data.mode, "on");
  assert.match(all.event.data.message, /^Saves in Tide Runner\nCloud saves are on\.\n\nPlayers: 2 {2}Signed in: 1 {2}Slots: 3 {2}Stored: 4 KiB\n\nNewest days \(UTC\)\n {2}2026-12-29 {2}2 players {2}9 saves {2}1 refused {2}1 conflict\n/);
  assert.match(all.event.data.message, /XP \(xp\) {2}2 players {2}median 40, most between 10 and 90/);
  const list = await cli("players");
  assert.match(list.event.data.message, new RegExp(`@river {2}signed in {2}XP 1,240, Coins 41 {2}.+\\n${PLAYER} {2}guest {2}World 1 {2}`)); assert.ok(!list.event.data.message.includes("\u001b"));
  assert.match(list.event.data.message, /opengame saves players --cursor 17\.x --game tiderunner$/);
  for (const who of ["@river", PLAYER]) assert.match((await cli("show", who)).event.data.message, /main\n {2}save 5 {2}World 5 .*\(loads now\)\n {2}save 3 {2}World 3 /);
  assert.deepEqual(posts(server.sent), []);
}));

test("open sends the newest save and the reason, and prints or writes what comes back", () => world(async (server, cli, folder) => {
  const opened = await cli("open", "@river", "main", "--reason", `  ${REASON} `);
  assert.deepEqual([opened.code, opened.event.data.text], [0, '{\n  "coins": 5\n}']);
  const file = join(folder, "river.json"), kept = await cli("open", "@river", "main", "--rev", "3", "--reason", REASON, "--out", file);
  assert.deepEqual([kept.code, kept.event.data.file, kept.event.data.bytes, await readFile(file, "utf8")], [0, file, 11, '{"coins":5}']);
  assert.deepEqual(posts(server.sent), [{ method: "POST", path: `/players/${PLAYER}/main/open`, body: { rev: 5, reason: REASON } }, { method: "POST", path: `/players/${PLAYER}/main/download`, body: { rev: 3, reason: REASON } }]);
}));

test("what would only have wasted a line in the record is refused before the server is asked", () => world(async (server, cli, folder) => {
  const code = async (...args: string[]) => { const { code, event } = await cli(...args); return [code, event.code]; };
  for (const args of [["open", "@river", "main"], ["restore", "@river", "main", "--rev", "3"], ["restore-all", "--before", "1.4"]]) for (const reason of [[], ["--reason", "bug"]]) assert.deepEqual(await code(...args, ...reason), [2, "save_reason_required"]);
  assert.deepEqual(server.sent, [], "a missing reason costs no request at all");
  const taken = join(folder, "taken"); await writeFile(taken, "mine");
  assert.deepEqual(await code("open", "@river", "main", "--reason", REASON, "--out", taken), [2, "save_file_exists"]);
  assert.deepEqual(await code("export", "--out", taken), [2, "save_file_exists"]); assert.equal(await readFile(taken, "utf8"), "mine");
  assert.deepEqual(await code("open", "@river", "world", "--reason", REASON), [2, "save_out_required"]);
  assert.deepEqual(await code("open", "@river", "nope", "--reason", REASON), [2, "save_slot_not_found"]);
  assert.deepEqual(await code("restore", "@river", "main", "--rev", "4", "--reason", REASON), [2, "save_not_found"]);
  assert.deepEqual([await code("restore", "@river", "main", "--reason", REASON), await code("export"), await code("wat"), await code("show")], Array(4).fill([2, "arguments"]));
  assert.deepEqual(await code("players", "--reason", REASON), [2, "unsupported_flag"]);
  assert.deepEqual(posts(server.sent), []);
}));

test("putting one save back says what is about to change, then how to undo it", () => world(async (server, cli) => {
  const { code, events, event } = await cli("restore", "@river", "main", "--rev", "3", "--reason", REASON);
  assert.equal(code, 0);
  const notice = events.find(one => one.type === "notice");
  assert.match(notice.message, /^@river will load save 3 {2}World 3 .* in main, in place of save 5 {2}World 5 .*, which is kept\.$/); assert.ok(events.indexOf(notice) < events.indexOf(event));
  assert.match(event.data.message, /To undo it: opengame saves restore @river main --rev 5 /);
  assert.deepEqual(posts(server.sent).map(one => [one.path, one.body]), [[`/players/${PLAYER}/main/restore`, { rev: 3, reason: REASON }]]);
  assert.equal((await cli("restore", "@river", "main", "--rev", "5", "--reason", REASON)).event.data.changed, false);
  assert.equal(posts(server.sent).length, 1, "the save they already load is not put back again");
}));

test("restore-all counts first and does nothing without --yes", () => world(async (server, cli) => {
  const asked = await cli("restore-all", "--before", "1.4", "--reason", 'It "broke" saves');
  assert.deepEqual([asked.code, asked.event.code], [2, "confirmation_required"]); assert.match(asked.event.message, /^30 players will go back to the last save they had before 1\.4\./);
  assert.equal(asked.event.next, 'opengame saves restore-all --before 1.4 --reason "It \\"broke\\" saves" --players 30 --game tiderunner --yes');
  assert.deepEqual(posts(server.sent), []);
  const done = await cli("restore-all", "--before", "v1.4", "--reason", REASON, "--yes");
  assert.deepEqual([done.code, done.event.data.done, done.event.data.changed], [0, true, 28]); assert.ok(done.events.some(one => one.type === "notice" && one.message.startsWith("30 players will go back")));
  // The number that was agreed to goes to the server, which is what refuses when it has moved.
  server.refuse = { status: 409, body: { error: "save_count_changed", message: "Nothing changed. 30 players have a save from before 1.4 now, not 12.", retry: "after-fix" } };
  const moved = await cli("restore-all", "--before", VERSION, "--reason", REASON, "--players", "12", "--yes");
  assert.deepEqual([moved.code, moved.event.code], [2, "save_count_changed"]);
  assert.deepEqual(posts(server.sent).map(one => one.body), [{ before: VERSION, players: 30, reason: REASON }, { before: VERSION, players: 12, reason: REASON }]);
  server.refuse = null; server.count = 0;
  assert.equal((await cli("restore-all", "--before", "1.4", "--reason", REASON, "--yes")).event.data.changed, false);
  assert.deepEqual([(await cli("restore-all", "--before", "0.9", "--reason", REASON, "--yes")).event.code], ["save_release_not_kept"]);
  server.done = false; const going = await cli("restore-all", "--job", JOB);
  assert.deepEqual([going.code, going.event.data.done], [0, false]); assert.match(going.event.data.message, /10 of 30 players so far/);
  assert.equal(posts(server.sent).length, 2);
}));

test("an export is the whole file or no file", () => world(async (server, cli, folder) => {
  const file = join(folder, "saves.jsonl"), whole = await cli("export", "--out", file);
  assert.deepEqual([whole.code, whole.event.data.bytes, await readFile(file, "utf8")], [0, 30, '{"player":"a"}\n{"player":"b"}\n']);
  server.cut = true; const half = join(folder, "half.jsonl"), cut = await cli("export", "--out", half);
  assert.deepEqual([cut.code, cut.event.code, existsSync(half)], [5, "network", false]); assert.match(cut.event.message, /stopped before the end/);
  server.refuse = { status: 429, body: { error: "rate_limited", message: "enough", retry: "later", retryAfterSeconds: 90 } };
  const slow = await cli("export", "--out", half);
  assert.deepEqual([slow.code, slow.event.code, slow.event.retryAfterSeconds, existsSync(half)], [4, "rate_limited", 90, false]);
}));
