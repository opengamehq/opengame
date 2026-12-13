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
 * `opengame jam withdraw`, `opengame jam reenter`, `opengame jam sponsors` and `opengame jam track` against a stand-in server: what each
 * sends and prints, and that a withdrawal sends nothing without --yes. Who may do either is
 * the server's, and the website's own route tests hold it.
 */
const run = promisify(execFile);
const binary = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const GAME = "11111111-1111-4111-8111-111111111111";
const token = "ogt_" + "a".repeat(16) + "_" + "b".repeat(43);
const game: CreatorGame = { id: GAME, publicId: "tiderunner", title: "Tide runner", visibility: "published", latestOperation: null };
type Answer = { status: number; body: unknown };

async function fake() {
  const state = { requests: [] as { method: string; url: string; body?: unknown }[], answer: null as Answer | null };
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    let text = "";
    for await (const chunk of req) text += chunk;
    state.requests.push({ method: req.method!, url: req.url!, ...(text ? { body: JSON.parse(text) } : {}) });
    res.setHeader("content-type", "application/json");
    const send = (answer: Answer) => { res.statusCode = answer.status; res.end(JSON.stringify(answer.body)); };
    if (req.method === "PUT" && req.url === `/api/v1/games/${GAME}/jam-entry/sponsors`) {
      const keys = Object.keys((state.requests.at(-1)!.body as { sponsors: Record<string, unknown> }).sponsors);
      return send(state.answer ?? { status: 200, body: { apiVersion: "1", gameId: GAME, publicId: "tiderunner", entryId: "e1", sponsors: keys,
        url: "https://opengame.io/settings/games/tiderunner", message: keys.length ? `The entry is in the sponsor tracks ${keys.join(", ")}.` : "The entry is in no sponsor track." } });
    }
    if (req.method === "PUT" && req.url === `/api/v1/games/${GAME}/jam-entry/track`) {
      const sent = state.requests.at(-1)!.body as { track: string; subgenre?: string };
      return send(state.answer ?? { status: 200, body: { apiVersion: "1", gameId: GAME, publicId: "tiderunner", entryId: "e1", track: sent.track, trackName: "RPG",
        subgenre: sent.subgenre && sent.subgenre !== "none" ? sent.subgenre : null, changed: true, url: "https://opengame.io/settings/games/tiderunner",
        message: "The entry is in the RPG track, and the game is filed under RPG." } });
    }
    if (req.method === "PUT" && req.url === "/api/v1/games/tiderunner/jam-entry/sponsors") return send({ status: 404, body: { error: "game_not_found", message: "This game was not found in your account." } });
    if (req.method === "GET" && (req.url === `/api/v1/games/${GAME}` || req.url === "/api/v1/games/tiderunner")) return send({ status: 200, body: { game } });
    const act = req.url?.match(new RegExp(`^/api/v1/games/(?:${GAME}|tiderunner)/jam-entry/(withdraw|reenter)$`))?.[1];
    if (req.method === "POST" && act) {
      return send(state.answer ?? { status: 200, body: { apiVersion: "1", gameId: GAME, publicId: "tiderunner", entryId: "e1", entered: act === "reenter",
        url: "https://opengame.io/jam/entries", message: act === "reenter" ? "That entry is back in the jam, with the same reference and the same build." : "That entry is out of the jam and its place is free." } });
    }
    send({ status: 404, body: { error: "not_found", message: "Not found." } });
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  return Object.assign(state, {
    origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); },
  });
}

async function linkedFolder(origin: string) {
  const root = await mkdtemp(join(tmpdir(), "og-jam-entry-"));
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

test("withdraw asks an agent for --yes and sends nothing until it has it; reenter is not asked", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const last = cli(server.origin, root);
    const none = await last("jam");
    assert.deepEqual([none.code, none.event.code], [2, "jam_action_required"]);
    const asked = await last("jam", "withdraw");
    assert.deepEqual([asked.code, asked.event.code, asked.event.next], [2, "confirmation_required", "opengame jam withdraw --yes"]);
    assert.ok(!server.requests.some(r => r.method === "POST"));
    assert.match(asked.event.message, /^Withdrawing takes Tide runner out of the jam/, "the title is read for the confirmation");
    const reads = server.requests.length;
    const out = await last("jam", "withdraw", "--yes");
    assert.equal(out.code, 0);
    assert.deepEqual([out.event.data.action, out.event.data.entered], ["withdraw", false]);
    assert.match(out.event.data.message, /^That entry is out of the jam/);
    const back = await cli(server.origin, tmpdir())("jam", "reenter", "--game", "tiderunner");
    assert.equal(back.code, 0);
    assert.deepEqual(server.requests.filter(r => r.method === "POST").map(r => r.url), [`/api/v1/games/${GAME}/jam-entry/withdraw`, "/api/v1/games/tiderunner/jam-entry/reenter"]);
    /* Both endpoints ask for `submit` alone and a game read asks for `read` or `deploy`: a read
       first refused a token made only to enter games (opengamehq/opengame#71). */
    assert.ok(!server.requests.slice(reads).some(r => r.method === "GET"), "no read of the game before a confirmed withdrawal or a re-entry");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("the server's refusal is printed in its words, with the shared table's exit", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    for (const [status, body, code, exit] of [
      [409, { error: "at_entry_limit", message: "You already have the most entries this jam takes. Withdraw one on your jam entries page before entering another game.", retry: "after-fix" }, "at_entry_limit", 2],
      [409, { error: "reenter_closed", message: "Nothing changed. That jam is not taking entries, so the entry stays withdrawn. Write to team@opengame.io if you need it back in.", retry: "never" }, "reenter_closed", 2],
      [409, { error: "jam_entry_review_open", message: "Another deployment of this game is already in review, so this entry stays withdrawn.", retry: "after-fix" }, "jam_entry_review_open", 2],
      [404, { error: "jam_entry_not_found", message: "This game has no withdrawn jam entry to put back.", retry: "never" }, "jam_entry_not_found", 2],
      [403, { error: "jam_entry_held", message: "Nothing changed. This account cannot enter the jam right now, so the entry stays withdrawn. Write to team@opengame.io if you think that is wrong.", retry: "never" }, "jam_entry_held", 3],
    ] as const) {
      server.answer = { status, body };
      const refused = await cli(server.origin, root)("jam", "reenter");
      assert.deepEqual([refused.code, refused.event.code, refused.event.message], [exit, code, body.message], code);
    }
    server.answer = { status: 404, body: { error: "not_found", message: "Not found." } };
    const older = await cli(server.origin, root)("jam", "reenter");
    assert.deepEqual([older.code, older.event.code], [5, "edit_unavailable"]);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

/* Sponsor tracks on an entry that already stands (20261130235500): every track named, each with
   the details given for it, and nothing sent for a pair that names a track not in --sponsor. */
test("jam sponsors sends every track named with its details, and refuses a stray pair before any request", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const last = cli(server.origin, root);
    const bare = await last("jam", "sponsors");
    assert.deepEqual([bare.code, bare.event.code], [2, "jam_answers_required"]);
    const stray = await last("jam", "sponsors", "--sponsor", "fal", "--sponsor-email", "meshy=a@b.co");
    assert.deepEqual([stray.code, stray.event.code], [2, "invalid_flag"]);
    const wrongPost = await last("jam", "sponsors", "--sponsor", "meshy", "--sponsor-post", "meshy=https://x.com/maker");
    assert.deepEqual([wrongPost.code, wrongPost.event.code], [2, "invalid_flag"]);
    const comma = await last("jam", "sponsors", "--sponsor", ",");
    assert.deepEqual([comma.code, comma.event.code], [2, "invalid_flag"], "a stray comma is not none");
    const misplaced = await last("jam", "withdraw", "--yes", "--sponsor", "fal");
    assert.deepEqual([misplaced.code, misplaced.event.code], [2, "unsupported_flag"]);
    assert.ok(!server.requests.some(r => r.method !== "GET"), "nothing is sent for a line that cannot be right");

    const out = await last("jam", "sponsors", "--sponsor", "Meshy,fal", "--sponsor-email", "meshy=Maker@Example.com",
      "--sponsor-post", "meshy=https://twitter.com/maker/status/1993000000000000001?s=20");
    assert.equal(out.code, 0);
    assert.deepEqual(out.event.data.sponsors, ["meshy", "fal"]);
    assert.match(out.event.data.message, /^The entry is in the sponsor tracks meshy, fal\./);
    const sent = server.requests.find(r => r.method === "PUT")!;
    assert.deepEqual(sent.body, { sponsors: { meshy: { accountEmail: "Maker@Example.com", postUrl: "https://x.com/maker/status/1993000000000000001" }, fal: {} } },
      "fal keeps what the entry holds, which is the server's to read");
    /* The endpoint asks for `submit` alone and a game read asks for `read` or `deploy`, so a
       read first would refuse a token made only to enter games (opengamehq/opengame#71). */
    assert.ok(!server.requests.some(r => r.method === "GET" && r.url.startsWith("/api/v1/games/")), "no read of the game before the sponsor tracks");
    const byPublicId = await last("jam", "sponsors", "--game", "tiderunner", "--sponsor", "fal");
    assert.deepEqual([byPublicId.code, byPublicId.event.code], [3, "game_not_found"], "a public id goes to the endpoint as it is, with no read first");
    assert.equal(server.requests.at(-1)!.url, "/api/v1/games/tiderunner/jam-entry/sponsors");

    const none = await last("jam", "sponsors", "--sponsor", "none", "--yes");
    assert.equal(none.code, 0);
    assert.deepEqual(server.requests.filter(r => r.method === "PUT").at(-1)!.body, { sponsors: {}, leave: true }, "--yes is what leaves a track");

    server.answer = { status: 409, body: { error: "invalid_jam_answers", message: "Best use of Meshy AI needs a model from Meshy AI in your game’s Made with list. Add it there first, then choose the track.", retry: "after-fix" } };
    const refused = await last("jam", "sponsors", "--sponsor", "meshy");
    assert.deepEqual([refused.code, refused.event.code], [2, "invalid_jam_answers"]);
    assert.match(refused.event.message, /Made with/);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

/* 13 Dec 2026 (20261213155249): an entrant moves the entry to another genre track, and the game's
   genre with it. The genre is the command's argument; opengame.json saying another genre is said,
   since the next deploy would file the game under it again. */
test("track sends the genre and subgenre named, and says when opengame.json states another genre", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const last = cli(server.origin, root);
    const missing = await last("jam", "track");
    assert.deepEqual([missing.code, missing.event.code], [2, "jam_answers_required"]);
    const stray = await last("jam", "withdraw", "rpg");
    assert.deepEqual([stray.code, stray.event.code], [2, "arguments"]);
    const misplaced = await last("jam", "reenter", "--subgenre", "jrpg");
    assert.deepEqual([misplaced.code, misplaced.event.code], [2, "unsupported_flag"]);
    assert.equal(server.requests.length, 0, "a refusal on this side sends nothing");

    const moved = await last("jam", "track", "RPG", "--subgenre", "action-rpg");
    assert.equal(moved.code, 0);
    assert.deepEqual(server.requests.at(-1), { method: "PUT", url: `/api/v1/games/${GAME}/jam-entry/track`, body: { track: "rpg", subgenre: "action-rpg" } });
    assert.deepEqual([moved.event.data.track, moved.event.data.subgenre, moved.event.data.action], ["rpg", "action-rpg", "track"]);

    await writeFile(join(root, "opengame.json"), JSON.stringify({ title: "Tide runner", genre: "action-adventure" }));
    const env: NodeJS.ProcessEnv = { ...process.env, OPENGAME_API_URL: server.origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1", OPENGAME_TEST_SKIP_LAUNCH_CHECK: "1" };
    const lines = (await run(process.execPath, [binary, "jam", "track", "rpg", "--jsonl"], { env, cwd: root })).stdout.trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(server.requests.at(-1)!.body, { track: "rpg" }, "no --subgenre leaves the subgenre to the server");
    const notice = lines.find(line => line.type === "notice" && line.code === "manifest_genre_differs");
    assert.match(notice?.message ?? "", /opengame\.json says "genre": "action-adventure"\. Change it to "rpg"/);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});
