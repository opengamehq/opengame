import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import type { CreatorGame } from "@opengame/protocol";

/**
 * `opengame listing` and `--unlisted` against a stand-in server: what each sends and prints, and
 * that a flag the server would refuse is refused before anything is sent. Who may change a game's
 * listing, and the jam rule, are the server's and the database's (creator-unlisted.cases.mjs).
 */
const run = promisify(execFile);
const binary = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const GAME = "11111111-1111-4111-8111-111111111111";
const token = "ogt_" + "a".repeat(16) + "_" + "b".repeat(43);
const game: CreatorGame = { id: GAME, publicId: "tiderunner", title: "Tide runner", visibility: "published", latestOperation: null };

interface Fake { origin: string; requests: { method: string; url: string; body: unknown }[]; refuse: boolean; submitOnly: boolean; close(): Promise<void> }

const answer = (listing: string, changed: boolean) => ({ apiVersion: "1", gameId: GAME, publicId: "tiderunner", listing, listed: listing === "public",
  visibility: "published", changed, url: "https://opengame.io/g/tiderunner",
  message: listing === "public" ? "It is on the gallery and your profile." : "Only people with the link can play it. It is not on the gallery, your profile or a jam list." });

async function fake(): Promise<Fake> {
  const state = { requests: [] as Fake["requests"], refuse: false, submitOnly: false, listing: "public" };
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    let text = "";
    for await (const chunk of req) text += chunk;
    state.requests.push({ method: req.method!, url: req.url!, body: text ? JSON.parse(text) : null });
    res.setHeader("content-type", "application/json");
    const send = (status: number, body: unknown) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    // A submit-only token: the server's reads take `read` or `deploy`, its listing change `submit`.
    if (state.submitOnly && req.method === "GET") return send(403, { error: "forbidden", message: "This credential cannot read this game. Use a token with the read permission, or opengame login." });
    if (req.method === "GET" && (req.url === `/api/v1/games/${GAME}` || req.url === "/api/v1/games/tiderunner")) return send(200, { game });
    if (req.url === "/api/v1/games/someoneelses/listing") return send(404, { error: "game_not_found", message: "This game was not found in your account." });
    if (req.url === `/api/v1/games/${GAME}/listing` || req.url === "/api/v1/games/tiderunner/listing") {
      if (req.method === "GET") return send(200, answer(state.listing, false));
      if (state.refuse) return send(409, { error: "listing_jam_entry", message: "Nothing changed. This game is entered in a jam, and a jam entry stays public so the jam’s page can show it. While the jam takes entries, you can withdraw the entry and then unlist the game. After it closes, the entry stays public.", retry: "after-fix" });
      const wanted = (JSON.parse(text) as { listing: string }).listing;
      const changed = wanted !== state.listing;
      state.listing = wanted;
      return send(200, answer(wanted, changed));
    }
    send(404, { error: "not_found", message: "Not found." });
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  return Object.assign(state, {
    origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); },
  });
}

async function linkedFolder(origin: string) {
  const root = await mkdtemp(join(tmpdir(), "og-listing-"));
  await writeFile(join(root, "opengame.json"), JSON.stringify({ title: "Tide runner" }));
  await mkdir(join(root, ".opengame"));
  await writeFile(join(root, ".opengame", "project.json"), JSON.stringify({ version: 1, origin, gameId: GAME }));
  return root;
}

function cli(origin: string, cwd: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, OPENGAME_API_URL: origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1", OPENGAME_TEST_SKIP_LAUNCH_CHECK: "1" };
  return async (...args: string[]) => {
    try { return { code: 0, event: JSON.parse((await run(process.execPath, [binary, ...args, "--jsonl"], { env, cwd })).stdout.trim().split("\n").at(-1)!) }; }
    catch (error) {
      const failed = error as { code: number; stdout: string };
      return { code: failed.code, event: JSON.parse(failed.stdout.trim().split("\n").at(-1)!) };
    }
  };
}

const writes = (server: Fake) => server.requests.filter(r => r.method === "POST" && r.url.endsWith("/listing")).map(r => r.body);

test("listing prints the linked game's listing, and sets it with one POST", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const last = cli(server.origin, root);
    const read = await last("listing");
    assert.equal(read.code, 0);
    assert.equal(read.event.data.listing, "public");
    assert.match(read.event.data.message, /^Tide runner is public\. It is on the gallery and your profile\.\nhttps:\/\/opengame\.io\/g\/tiderunner$/);
    const set = await last("listing", "Unlisted");
    assert.equal(set.code, 0);
    assert.equal(set.event.data.listing, "unlisted");
    assert.equal(set.event.data.changed, true);
    assert.match(set.event.data.message, /^Tide runner is unlisted\. Only people with the link/);
    const again = await last("listing", "unlisted");
    assert.match(again.event.data.message, /It was already unlisted\./);
    assert.deepEqual(writes(server), [{ listing: "unlisted" }, { listing: "unlisted" }]);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("a submit-only token changes the listing, which a read of the game would have refused", async () => {
  const server = await fake();
  server.submitOnly = true;
  const root = await linkedFolder(server.origin);
  try {
    const last = cli(server.origin, root);
    const set = await last("listing", "unlisted");
    assert.equal(set.code, 0, JSON.stringify(set.event));
    assert.equal(set.event.data.listing, "unlisted");
    assert.equal(set.event.data.title, null, "the title is the game read's, which this token may not make");
    assert.match(set.event.data.message, /^tiderunner is unlisted\. Only people with the link/);
    assert.deepEqual(writes(server), [{ listing: "unlisted" }]);
    // --game by public id goes to the listing route as typed.
    const named = await last("listing", "public", "--game", "tiderunner");
    assert.equal(named.code, 0, JSON.stringify(named.event));
    assert.equal(server.requests.at(-2)!.url, "/api/v1/games/tiderunner/listing");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("a game that is not the token's is said in the words a read of it used", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const missing = await cli(server.origin, root)("listing", "unlisted", "--game", "someoneelses");
    assert.deepEqual([missing.code, missing.event.code], [3, "game_not_found"]);
    assert.match(missing.event.message, /not available to your account or token/);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("a word that is not a listing is refused before anything is sent, private included", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const last = cli(server.origin, root);
    const privately = await last("listing", "private");
    assert.deepEqual([privately.code, privately.event.code], [2, "invalid_flag"]);
    assert.match(privately.event.message, /opengame unpublish makes a live game private/);
    assert.deepEqual([(await last("listing", "hidden")).code, (await last("listing", "public", "extra")).code], [2, 2]);
    assert.deepEqual(server.requests, []);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("the server's jam refusal is printed in its words", async () => {
  const server = await fake();
  server.refuse = true;
  const root = await linkedFolder(server.origin);
  try {
    const refused = await cli(server.origin, root)("listing", "unlisted");
    assert.equal(refused.code, 2);
    assert.equal(refused.event.code, "listing_jam_entry");
    assert.match(refused.event.message, /entered in a jam/);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("--unlisted beside a jam flag is refused before anything is sent, on publish and on deploy", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const last = cli(server.origin, root);
    const jam = await last("publish", "--unlisted", "--track", "rpg");
    assert.deepEqual([jam.code, jam.event.code], [2, "conflicting_flags"]);
    assert.match(jam.event.message, /jam lists only public games/);
    /* Deploy takes --unlisted alone since 20 Dec 2026 (it rides on the deploy's request), and
       beside the jam's flags it is refused as publish refuses it. */
    const deploy = await last("deploy", "--publish", "--unlisted", "--track", "rpg");
    assert.deepEqual([deploy.code, deploy.event.code], [2, "conflicting_flags"]);
    assert.match(deploy.event.message, /jam lists only public games/);
    assert.deepEqual(server.requests, []);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});
