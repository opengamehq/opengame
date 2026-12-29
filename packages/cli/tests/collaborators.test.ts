import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CreatorGame, GameCollaborators } from "@opengame/protocol";
import { cleanEnv, events, fakeApi, reply, spawnCli, tempDir, token } from "./shell";

/**
 * `opengame collaborators` and `opengame invitations` against a stand-in that keeps one game's list:
 * what each sends, what it prints, and that a command that cannot be right sends nothing. Who may
 * change the list is the server's and the database's (platform-collaborators-api.test.ts in the
 * web app, collaborators.cases.mjs).
 */
const GAME = "11111111-1111-4111-8111-111111111111";
const page = "https://opengame.io/settings/games/catsvsdogs";
const people = (over: Partial<GameCollaborators> = {}): GameCollaborators & { apiVersion: string } => ({ apiVersion: "1", gameId: GAME, publicId: "catsvsdogs", owner: { handle: "bloo", displayName: "Bloo" },
  collaborators: [{ handle: "fate", displayName: null, role: "admin", state: "active", locked: true, since: "2026-12-29T00:00:00Z" }, { handle: "ivan", displayName: null, role: "editor", state: "invited", locked: false, since: "2026-12-29T00:00:00Z" }],
  you: "owner", max: 8, url: page, ...over });
const invitation = { gameId: GAME, publicId: "catsvsdogs", title: "Cats vs. Dogs", role: "admin", by: "bloo" };
const game = (over: Partial<CreatorGame> = {}): CreatorGame => ({ id: GAME, publicId: "catsvsdogs", title: "Cats vs. Dogs", visibility: "published", latestOperation: null, publication: null, ...over });

interface Stand { you?: GameCollaborators["you"]; refuse?: [number, { error: string; message: string }]; older?: boolean }
async function world(stand: Stand = {}) {
  const api = await fakeApi((req, res, body) => {
    const url = req.url!, base = `/api/v1/games/${GAME}/collaborators`;
    if (url === "/api/v1/auth/me") return reply(res, 200, { apiVersion: "1", handle: "fate", ogNumber: 1, credential: { id: "a".repeat(16), scopes: ["read", "deploy", "submit"], gameId: null, origin: "device" } });
    if (url === "/api/v1/games") return reply(res, 200, { apiVersion: "1", nextCursor: null, games: [game({ id: "22222222-2222-4222-8222-222222222222", publicId: "tiderunner", title: "Tide runner", role: "owner" }),
      game({ role: "admin", owner: { handle: "bloo", displayName: null }, collaborators: [] })] });
    if (stand.older || (!url.startsWith(base) && !url.startsWith("/api/v1/account/invitations"))) return reply(res, 404, { error: "not_found", message: "Not found." });
    if (stand.refuse && req.method !== "GET") return reply(res, ...stand.refuse);
    if (url === "/api/v1/account/invitations") return reply(res, 200, { apiVersion: "1", invitations: [invitation] });
    if (url.startsWith("/api/v1/account/invitations/")) return reply(res, 200, { apiVersion: "1", ...invitation, by: undefined, accepted: JSON.parse(body).accept, url: "https://opengame.io/g/catsvsdogs" });
    if (req.method === "DELETE") { const removed = decodeURIComponent(url.slice(base.length + 1)); return reply(res, 200, { apiVersion: "1", gameId: GAME, publicId: "catsvsdogs", removed, left: removed === "fate" }); }
    return reply(res, req.method === "POST" ? 201 : 200, people({ you: stand.you ?? "owner" }));
  });
  const root = await tempDir("og-collaborators-");
  await mkdir(join(root.dir, ".opengame"));
  await writeFile(join(root.dir, ".opengame", "project.json"), JSON.stringify({ version: 1, origin: api.origin, gameId: GAME }));
  const cli = async (...args: string[]) => {
    const from = api.seen.length;
    const run = await spawnCli([...args, "--jsonl"], { cwd: root.dir, stdin: "closed", env: cleanEnv({ OPENGAME_API_URL: api.origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" }) });
    const sent = api.seen.slice(from).filter(one => /collaborators|invitations/.test(one.url)).map(one => [one.method, one.url.replace(`/api/v1/games/${GAME}`, "").replace("/api/v1/account", ""), one.body ? JSON.parse(one.body) : null]);
    return { code: run.code, last: events(run.stdout).at(-1)! as Record<string, any>, sent };
  };
  return { cli, close: async () => { await api.close(); await root.remove(); } };
}

test("the list names the owner, each person's role and who has not accepted yet", async () => {
  const { cli, close } = await world();
  try {
    for (const args of [["collaborators"], ["collaborators", "list"], ["collaborators", "--game", GAME]]) {
      const { code, last, sent } = await cli(...args);
      assert.equal(code, 0, last.message);
      assert.deepEqual(sent, [["GET", "/collaborators", null]]);
      assert.match(last.data.message, /@bloo {2}Owner\n {2}@fate {2}Admin, OpenGame admin\n {2}@ivan {2}Editor, invited/);
      assert.deepEqual([last.data.you, last.data.collaborators.length, last.data.max], ["owner", 2, 8]);
    }
  } finally { await close(); }
});

test("add invites as read-only unless a role is given, and says they are on it once they accept", async () => {
  const { cli, close } = await world();
  try {
    const plain = await cli("collaborators", "add", "@Sam");
    assert.deepEqual(plain.sent, [["POST", "/collaborators", { handle: "sam", role: "read-only" }]]);
    assert.match(plain.last.data.message, /Invited @sam as a read-only collaborator\..*once they accept/);
    assert.deepEqual((await cli("collaborators", "add", "sam", "--role", "admin")).sent[0]![2], { handle: "sam", role: "admin" });
  } finally { await close(); }
});

test("role, remove and leave each send one request, about one person", async () => {
  const { cli, close } = await world({ you: "admin" });
  try {
    const role = await cli("collaborators", "role", "@ivan", "read-only");
    assert.deepEqual(role.sent, [["PATCH", "/collaborators/ivan", { role: "read-only" }]]); assert.match(role.last.data.message, /@ivan is now invited as a read-only collaborator\. They are on the game once they accept/, "an unanswered invitation is not a role they hold");
    assert.match((await cli("collaborators", "role", "@fate", "admin")).last.data.message, /@fate is now an admin\. /);
    const removed = await cli("collaborators", "remove", "ivan");
    assert.deepEqual(removed.sent, [["DELETE", "/collaborators/ivan", null]]); assert.match(removed.last.data.message, /@ivan is off the game/);
    // Leaving is the caller's own handle, read from their account rather than asked for.
    const left = await cli("collaborators", "leave", "--yes");
    assert.deepEqual(left.sent, [["DELETE", "/collaborators/fate", null]]); assert.equal(left.last.data.left, true);
  } finally { await close(); }
});

test("a command that cannot be right sends nothing", async () => {
  const { cli, close } = await world();
  try {
    for (const [args, code] of [[["collaborators", "leave"], "confirmation_required"], [["collaborators", "add"], "arguments"], [["collaborators", "add", "sam", "--role", "owner"], "invalid_flag"],
      [["collaborators", "role", "sam"], "invalid_flag"], [["collaborators", "role", "sam", "--role", "admin"], "conflicting_flags"], [["collaborators", "remove", "sam", "ivan"], "arguments"], [["collaborators", "invite", "sam"], "arguments"],
      [["invitations", "accept"], "arguments"], [["invitations", "take", GAME], "arguments"]] as const) {
      const { code: exit, last, sent } = await cli(...args);
      assert.deepEqual([exit, last.code, sent], [2, code, []], args.join(" "));
    }
    // What to run next names the game they named, or it would leave the folder's own unasked.
    assert.equal((await cli("collaborators", "leave", "--game", "tiderunner")).last.next, "opengame collaborators leave --game tiderunner --yes");
    assert.equal((await cli("collaborators", "leave")).last.next, "opengame collaborators leave --yes");
  } finally { await close(); }
});

test("a refusal keeps the server's code and sentence, with the exit its row gives", async () => {
  for (const [status, error, exit] of [[409, "collaborator_already", 2], [409, "collaborators_full", 2], [404, "collaborator_no_account", 2], [403, "collaborator_locked", 3], [403, "collaborator_not_allowed", 3], [404, "game_not_found", 3]] as const) {
    const { cli, close } = await world({ refuse: [status, { error, message: `The server's own sentence about ${error}.` }] });
    try {
      const { code, last } = await cli("collaborators", "add", "sam");
      assert.deepEqual([code, last.code], [exit, error]);
      if (error !== "game_not_found") assert.match(last.message, /The server's own sentence/);
    } finally { await close(); }
  }
});

test("invitations are listed with who sent them, and answered by the game's id", async () => {
  const { cli, close } = await world();
  try {
    const list = await cli("invitations");
    assert.match(list.last.data.message, /catsvsdogs {2}Cats vs\. Dogs {2}Admin, from @bloo/); assert.deepEqual(list.last.data.invitations, [invitation]);
    const yes = await cli("invitations", "accept", "catsvsdogs");
    assert.deepEqual(yes.sent, [["POST", "/invitations/catsvsdogs", { accept: true }]]); assert.match(yes.last.data.message, /You are on Cats vs\. Dogs as an admin.*\n.*opengame link --game catsvsdogs/);
    const no = await cli("invitations", "decline", GAME);
    assert.deepEqual(no.sent, [["POST", `/invitations/${GAME}`, { accept: false }]]); assert.match(no.last.data.message, /^Declined/);
  } finally { await close(); }
});

test("games marks a game shared with this account with its role and its owner", async () => {
  const { cli, close } = await world();
  try {
    const { last } = await cli("games");
    assert.match(last.data.message, /tiderunner {2}Tide runner {2}\(published\)\n/);
    assert.match(last.data.message, /catsvsdogs {2}Cats vs\. Dogs {2}\(published\) {2}Admin on @bloo’s game/);
    assert.deepEqual(last.data.games.map((one: CreatorGame) => one.role), ["owner", "admin"]);
  } finally { await close(); }
});

test("a server from before collaborators is said as one", async () => {
  const { cli, close } = await world({ older: true });
  try { for (const args of [["collaborators"], ["invitations"]]) { const { code, last } = await cli(...args); assert.deepEqual([code, last.code], [5, "edit_unavailable"]); } }
  finally { await close(); }
});
