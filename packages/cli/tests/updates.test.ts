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
import type { CreatorGame, GameUpdateEntry } from "@opengame/protocol";

/**
 * `opengame updates` against a stand-in server: which entry each name finds, what each action
 * sends, that an edit keeps what it was not told to change, and that a delete waits for --yes
 * from an agent and sends nothing without it.
 */
const run = promisify(execFile);
const binary = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
const GAME = "11111111-1111-4111-8111-111111111111";
const RELEASE = "aaaaaaaa-1111-4111-8111-111111111111";
const POST = "bbbbbbbb-2222-4222-8222-222222222222";
const TWIN = "bbbbbbbb-3333-4333-8333-333333333333";
const PATCHED = "cccccccc-4444-4444-8444-444444444444";
const VERSION = "dddddddd-5555-4555-8555-555555555555";
const token = "ogt_" + "a".repeat(16) + "_" + "b".repeat(43);
const game: CreatorGame = { id: GAME, publicId: "tiderunner", title: "Tide runner", visibility: "published", latestOperation: null };
const entry = (id: string, extra: Partial<GameUpdateEntry>): GameUpdateEntry => ({ id, kind: "post", release: null, releaseName: null, version: null, versionId: null,
  title: null, notes: "Thanks for playing.", postedAt: "2026-12-06T18:00:00.000Z", editedAt: null, revision: `r-${id.slice(0, 8)}`, shown: true, media: [], ...extra });

type Answer = { status: number; body: unknown };
type Sent = { method: string; url: string; body: unknown };
interface Fake { origin: string; requests: Sent[]; write: Answer | null; list: Answer | null; gameRead: Answer | null; updates: GameUpdateEntry[];
  /** Runs on each PATCH or DELETE before it is answered, as the page's own save would. */
  onWrite: ((sent: Sent) => void) | null; close(): Promise<void> }

const UPDATES = [
  entry(POST, {}),
  entry(TWIN, { notes: "Second post." }),
  entry(PATCHED, { kind: "release", release: { major: 1, minor: 2, patch: 1 }, releaseName: "1.2.1", version: 5, versionId: VERSION, notes: null, postedAt: "2026-12-05T18:00:00.000Z" }),
  entry(RELEASE, { kind: "release", release: { major: 1, minor: 2, patch: 0 }, releaseName: "1.2", version: 4, versionId: VERSION, title: "Calmer waves",
    notes: "- Fewer waves\n- Calmer shake", postedAt: "2026-12-04T18:00:00.000Z", editedAt: "2026-12-04T19:00:00.000Z" }),
];

async function fake(): Promise<Fake> {
  const state = { requests: [] as Sent[], write: null as Answer | null, list: null as Answer | null, gameRead: null as Answer | null,
    onWrite: null as ((sent: Sent) => void) | null, updates: UPDATES.map(row => ({ ...row })) };
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    let raw = "";
    for await (const chunk of req) raw += chunk;
    state.requests.push({ method: req.method!, url: req.url!, body: raw ? JSON.parse(raw) : null });
    res.setHeader("content-type", "application/json");
    const send = (answer: Answer) => { res.statusCode = answer.status; res.end(JSON.stringify(answer.body)); };
    if (req.method === "GET" && (req.url === `/api/v1/games/${GAME}` || req.url === "/api/v1/games/tiderunner")) return send(state.gameRead ?? { status: 200, body: { game } });
    if (req.method === "PATCH" || req.method === "DELETE") state.onWrite?.(state.requests.at(-1)!);
    // The list takes the game's id or its public id, as the route does (update-list.ts ownedGame).
    if (req.method === "GET" && (req.url === `/api/v1/games/${GAME}/updates` || req.url === "/api/v1/games/tiderunner/updates")) {
      return send(state.list ?? { status: 200, body: { apiVersion: "1", gameId: GAME, publicId: "tiderunner", published: true, url: "https://opengame.io/g/tiderunner#updates", updates: state.updates, truncated: false } });
    }
    if (req.method === "POST" && req.url === `/api/v1/games/${GAME}/updates`) return send(state.write ?? { status: 201, body: { id: "eeeeeeee-6666-4666-8666-666666666666", created: true } });
    if (req.method === "PATCH" && req.url?.startsWith(`/api/v1/games/${GAME}/updates/`)) return send(state.write ?? { status: 200, body: { id: new URL(req.url, "http://x").pathname.split("/").at(-1), created: false } });
    if (req.method === "DELETE" && req.url?.startsWith(`/api/v1/games/${GAME}/updates/`)) {
      return send(state.write ?? { status: 200, body: { outcome: new URL(req.url, "http://x").pathname.endsWith(RELEASE) ? "cleared" : "deleted" } });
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
  const root = await mkdtemp(join(tmpdir(), "og-updates-"));
  await writeFile(join(root, "opengame.json"), JSON.stringify({ title: "Tide runner" }));
  await mkdir(join(root, ".opengame"));
  await writeFile(join(root, ".opengame", "project.json"), JSON.stringify({ version: 1, origin, gameId: GAME }));
  return root;
}

/* One config folder per stand-in server, so the reads one test remembers are its own. */
const homes = new Map<string, string>();
async function home(origin: string) {
  if (!homes.has(origin)) homes.set(origin, await mkdtemp(join(tmpdir(), "og-updates-home-")));
  return homes.get(origin)!;
}

function cli(origin: string, cwd: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, OPENGAME_API_URL: origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1", OPENGAME_TEST_SKIP_LAUNCH_CHECK: "1" };
  const last = async (...args: string[]) => {
    env.XDG_CONFIG_HOME = await home(origin);
    try { return { code: 0, event: JSON.parse((await run(process.execPath, [binary, ...args, "--json"], { env, cwd })).stdout) }; }
    catch (error) {
      const failed = error as { code: number; stdout: string };
      return { code: failed.code, event: JSON.parse(failed.stdout) };
    }
  };
  return { last };
}
const writes = (server: Fake) => server.requests.filter(request => request.method !== "GET");
const path = (request: Sent) => new URL(request.url, "http://x").pathname.split("/").at(-1);
const sentRevision = (request: Sent) => new URL(request.url, "http://x").searchParams.get("revision");

test("list prints every entry newest first, with its id, number and the start of its notes", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const { last } = cli(server.origin, root);
    for (const args of [["updates"], ["updates", "list"]]) {
      const { code, event } = await last(...args);
      assert.equal(code, 0);
      assert.equal(event.command, "updates");
      assert.deepEqual(event.data.updates.map((row: GameUpdateEntry) => row.id), [POST, TWIN, PATCHED, RELEASE]);
      assert.match(event.data.message, /^Tide runner, newest first/);
      assert.match(event.data.message, /aaaaaaaa {2}Version 1\.2 {2}.*\(edited\)\n {4}Calmer waves: - Fewer waves/);
      assert.match(event.data.message, /cccccccc {2}Version 1\.2\.1 .*\n {4}\(no notes yet\)/);
      assert.match(event.data.message, /bbbbbbbb {2}Post /);
    }
    // The game as list's argument, from a folder that is not linked.
    const elsewhere = cli(server.origin, tmpdir());
    assert.equal((await elsewhere.last("updates", "list", "tiderunner")).event.data.gameId, GAME);
    assert.equal((await elsewhere.last("updates", "list", "--game", "tiderunner")).event.data.gameId, GAME);
    const unlinked = await elsewhere.last("updates", "list");
    assert.deepEqual([unlinked.code, unlinked.event.code], [2, "not_linked"]);
    const both = await elsewhere.last("updates", "list", "tiderunner", "--game", "tiderunner");
    assert.equal(both.event.code, "ambiguous_game");
    assert.deepEqual(writes(server), []);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("show finds an entry by version number or id, and refuses a prefix that fits two", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const { last } = cli(server.origin, root);
    for (const name of ["1.2", "1.2.0", "v1.2", "aaaaaaaa", RELEASE]) {
      const { code, event } = await last("updates", "show", name);
      assert.equal(code, 0, name);
      assert.equal(event.data.update.id, RELEASE, name);
    }
    const { event } = await last("updates", "show", "1.2");
    assert.match(event.data.message, /Calmer waves\n\n- Fewer waves\n- Calmer shake/);
    assert.equal((await last("updates", "show", "1.2.1")).event.data.update.id, PATCHED);
    const twins = await last("updates", "show", "bbbbbbbb");
    assert.deepEqual([twins.code, twins.event.code], [2, "update_ambiguous"]);
    const none = await last("updates", "show", "9.9");
    assert.deepEqual([none.code, none.event.code], [2, "update_not_found"]);
    const nothing = await last("updates", "show");
    assert.equal(nothing.event.code, "update_required");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("edit sends the entry's own title or notes for the field it was not told to change", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const { last } = cli(server.origin, root);
    assert.equal((await last("updates", "edit", "1.2", "--notes", "Waves are calmer now.")).code, 0);
    assert.equal((await last("updates", "edit", "1.2", "--title", "Calm")).code, 0);
    assert.equal((await last("updates", "edit", "1.2", "--clear-title")).code, 0);
    const file = join(root, "CHANGES.md");
    await writeFile(file, "\n- From a file\n");
    assert.equal((await last("updates", "edit", "1.2.1", "--notes-file", file, "--notify")).code, 0);
    assert.deepEqual(writes(server).map(request => [request.method, path(request), request.body]), [
      ["PATCH", RELEASE, { title: "Calmer waves", body: "Waves are calmer now." }],
      ["PATCH", RELEASE, { title: "Calm", body: "- Fewer waves\n- Calmer shake" }],
      ["PATCH", RELEASE, { title: null, body: "- Fewer waves\n- Calmer shake" }],
      ["PATCH", PATCHED, { title: null, body: "- From a file", notify: true }],
    ]);
    const nothing = await last("updates", "edit", "1.2");
    assert.deepEqual([nothing.code, nothing.event.code], [2, "nothing_to_change"]);
    const long = await last("updates", "edit", "1.2", "--title", "x".repeat(200));
    assert.equal(long.event.code, "title_too_long");
    // Blank words are refused rather than saving the old title and saying "Saved".
    assert.equal((await last("updates", "edit", "1.2", "--title", "   ")).event.code, "invalid_flag");
    // --notify alone changes nothing, so it is not an edit.
    assert.equal((await last("updates", "edit", "1.2", "--notify")).event.code, "nothing_to_change");
    assert.equal(writes(server).length, 4, "a refused edit sends nothing");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("post leaves a new post and needs notes; the server's refusal is printed in its words", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const { last } = cli(server.origin, root);
    const missing = await last("updates", "post", "--title", "Soon");
    assert.deepEqual([missing.code, missing.event.code], [2, "notes_required"]);
    const { code, event } = await last("updates", "post", "--title", "Boss rush", "--notes", "Next week.");
    assert.equal(code, 0);
    assert.equal(event.data.created, true);
    assert.match(event.data.message, /Posted on Tide runner's Updates tab as eeeeeeee\./);
    assert.deepEqual(writes(server).map(request => [request.method, request.body]), [["POST", { title: "Boss rush", body: "Next week." }]]);
    server.write = { status: 422, body: { error: "update_link", message: "Updates can't carry links." } };
    const refused = await last("updates", "post", "--notes", "Play at example.com");
    assert.equal(refused.event.code, "update_link");
    assert.match(refused.event.message, /Updates can't carry links\./);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("delete asks an agent for --yes and sends nothing until it has it", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const { last } = cli(server.origin, root);
    const asked = await last("updates", "delete", "1.2");
    assert.deepEqual([asked.code, asked.event.code], [2, "confirmation_required"]);
    assert.match(asked.event.message, /Clear the title and notes of version 1\.2/);
    assert.deepEqual(writes(server), []);
    const cleared = await last("updates", "delete", "1.2", "--yes");
    assert.equal(cleared.event.data.outcome, "cleared");
    assert.match(cleared.event.data.message, /The version stays on the tab/);
    const deleted = await last("updates", "delete", POST, "--yes");
    assert.equal(deleted.event.data.outcome, "deleted");
    assert.deepEqual(writes(server).map(request => [request.method, path(request)]), [["DELETE", RELEASE], ["DELETE", POST]]);
    // An entry that went between the list and the delete is named, not read as a missing API.
    server.write = { status: 404, body: { error: "not_found", message: "There is no such update on this game." } };
    const gone = await last("updates", "delete", TWIN, "--yes");
    assert.equal(gone.event.code, "update_not_found");
    // A game that went is named as the game, not the entry.
    server.write = { status: 404, body: { error: "not_found", message: "There is no game of yours at this address." } };
    assert.equal((await last("updates", "delete", TWIN, "--yes")).event.code, "game_not_found");
    // --yes belongs to delete alone.
    assert.equal((await last("updates", "show", "1.2", "--yes")).event.code, "unsupported_flag");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("edit and delete send the revision show last printed, and refuse an entry that changed since", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const { last } = cli(server.origin, root);
    // Read, then the entry changes on the website before the edit.
    assert.equal((await last("updates", "show", "1.2")).event.data.update.revision, "r-aaaaaaaa");
    server.updates = server.updates.map(row => row.id === RELEASE ? { ...row, notes: "Newer words from the page.", revision: "r-newer" } : row);
    const stale = await last("updates", "edit", "1.2", "--notes", "Older plan.");
    assert.deepEqual([stale.code, stale.event.code], [2, "update_changed_since_read"]);
    assert.match(stale.event.message, /changed after you last read it, on the website or from another tool, so nothing was saved\. It reads now:/);
    assert.match(stale.event.message, /Newer words from the page\./);
    assert.match(stale.event.message, /Run the same command again to change it as it is now, or add --force/);
    assert.equal(stale.event.next, "opengame updates show aaaaaaaa", "next is a command that runs as it stands");
    assert.deepEqual(writes(server), [], "nothing is sent for an entry this run already sees has changed");
    // The refusal showed the newer words, so the same command now goes ahead on them.
    assert.equal((await last("updates", "edit", "1.2", "--notes", "Older plan.")).code, 0);
    assert.deepEqual(writes(server).map(request => [request.method, path(request), sentRevision(request)]), [["PATCH", RELEASE, "r-newer"]]);
    // The same for delete, before anybody is asked.
    server.updates = server.updates.map(row => row.id === POST ? { ...row, notes: "Edited on the page.", revision: "r-post-2" } : row);
    assert.equal((await last("updates", "show", POST)).code, 0);
    server.updates = server.updates.map(row => row.id === POST ? { ...row, notes: "Edited again.", revision: "r-post-3" } : row);
    const gone = await last("updates", "delete", POST, "--yes");
    assert.equal(gone.event.code, "update_changed_since_read");
    assert.match(gone.event.message, /so nothing was deleted\. It reads now:[\s\S]*Edited again\./);
    // --force replaces it without a revision; --revision names one outright.
    assert.equal((await last("updates", "delete", POST, "--yes", "--force")).code, 0);
    assert.equal(sentRevision(writes(server).at(-1)!), null);
    const named = await last("updates", "edit", "1.2.1", "--notes", "x", "--revision", "r-older");
    assert.equal(named.event.code, "update_changed_since_read");
    assert.equal((await last("updates", "edit", "1.2.1", "--notes", "x", "--revision", "r-cccccccc")).code, 0);
    assert.equal(sentRevision(writes(server).at(-1)!), "r-cccccccc");
    assert.equal((await last("updates", "show", "1.2", "--force")).event.code, "unsupported_flag");
    assert.equal((await last("updates", "edit", "1.2", "--notes", "x", "--force", "--revision", "r")).event.code, "conflicting_flags");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("a change that lands between the read and the save is the server's refusal, with the newer words", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const { last } = cli(server.origin, root);
    server.write = { status: 409, body: { error: "update_changed_since_read", message: "This update changed after you read it, so nothing was saved. Read it again, then save." } };
    const refused = await last("updates", "edit", "1.2", "--notes", "Mine.");
    assert.deepEqual([refused.code, refused.event.code], [2, "update_changed_since_read"]);
    assert.match(refused.event.message, /It reads now:[\s\S]*Calmer waves/);
    assert.equal(sentRevision(writes(server)[0]!), "r-aaaaaaaa", "with no show before it, the edit sends its own read");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("a cut list says so, and a name it cannot find says where the older entries are", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    server.list = { status: 200, body: { apiVersion: "1", gameId: GAME, publicId: "tiderunner", published: true, url: "https://opengame.io/g/tiderunner#updates", updates: UPDATES, truncated: true } };
    const { last } = cli(server.origin, root);
    assert.match((await last("updates", "list")).event.data.message, /These are the newest 4\. Older entries are on the game's page\./);
    assert.match((await last("updates", "show", "0.1")).event.message, /The list holds the newest 4; an older entry is edited on the game's page\./);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

test("a server without the list says so and points at the page", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    server.list = { status: 405, body: {} };
    const { code, event } = await cli(server.origin, root).last("updates", "list");
    assert.deepEqual([code, event.code], [5, "updates_unavailable"]);
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

/* Greptile on opengamehq/opengame#137. A token with only submit or media may use every updates
   route but not the game read, which the command asked first; the list names the game itself. */
test("a token that cannot read the game still lists, posts and edits its updates", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    server.gameRead = { status: 403, body: { error: "insufficient_scope", message: "This token cannot read this game." } };
    const { last } = cli(server.origin, root);
    const list = await last("updates", "list");
    assert.equal(list.code, 0, JSON.stringify(list.event));
    assert.match(list.event.data.message, /^tiderunner, newest first/, "the public id stands in for the title");
    assert.equal((await last("updates", "post", "--notes", "Thanks for playing.")).code, 0);
    assert.equal((await last("updates", "edit", "1.2", "--notes", "Calmer.")).code, 0);
    assert.deepEqual(writes(server).map(request => request.method), ["POST", "PATCH"]);
    assert.equal((await last("updates", "list", "--game", "../x")).event.code, "invalid_game", "a mistyped game is named, not sent");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

/* Greptile on opengamehq/opengame#137: the re-read after a save counted whatever the entry held
   then as read. Only the words this command wrote count; otherwise the revision from before the
   write stays the one read, so the next edit is refused with the newer words (#138). */
test("after an edit only this command's own words count as read, and a cleared version is not its own conflict", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  const reads = async () => JSON.parse(await (await import("node:fs/promises")).readFile(join(await home(server.origin), "opengame", "update-reads.json"), "utf8")) as Record<string, { revision: string }>;
  const readOf = async (id: string) => Object.entries(await reads()).find(([name]) => name.endsWith(` ${id}`))?.[1].revision;
  try {
    const { last } = cli(server.origin, root);
    // The page saves exactly what was sent: that revision is this command's own, and kept.
    server.onWrite = sent => { server.updates = server.updates.map(row => row.id === RELEASE ? { ...row, notes: (sent.body as { body: string }).body, revision: "r-mine" } : row); };
    assert.equal((await last("updates", "edit", "1.2", "--notes", "Mine.")).code, 0);
    assert.equal(await readOf(RELEASE), "r-mine");
    // Somebody else saves between the write and the read: their words are not counted as read,
    // and the next edit is refused with them rather than going over them.
    server.onWrite = () => { server.updates = server.updates.map(row => row.id === RELEASE ? { ...row, notes: "Theirs.", revision: "r-theirs" } : row); };
    assert.equal((await last("updates", "edit", "1.2", "--notes", "Mine again.")).code, 0);
    assert.equal(await readOf(RELEASE), "r-mine", "the revision from before the write");
    server.onWrite = null;
    const refused = await last("updates", "edit", "1.2", "--notes", "Over theirs?");
    assert.deepEqual([refused.code, refused.event.code], [2, "update_changed_since_read"]);
    assert.match(refused.event.message, /Theirs\./);
    assert.equal(writes(server).length, 2, "nothing sent over their words");
    // A cleared version: its revision moved with this command's own clear, so the next edit goes ahead.
    server.onWrite = sent => { if (sent.method === "DELETE") server.updates = server.updates.map(row => row.id === RELEASE ? { ...row, title: null, notes: null, revision: "r-cleared" } : row); };
    assert.equal((await last("updates", "show", "1.2")).code, 0);
    assert.equal((await last("updates", "delete", "1.2", "--yes")).event.data.outcome, "cleared");
    assert.equal(await readOf(RELEASE), "r-cleared");
    server.onWrite = null;
    assert.equal((await last("updates", "edit", "1.2", "--notes", "Back.")).code, 0, "not refused as its own clear");
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});

/* Pre-review of the 0.13.19 mirror: a refused edit that named --revision was told to run the same
   command again, which sends the same stale revision for ever; it is told the new one. And when the
   server refuses as stale and the entry cannot be read again, this run's stale read is neither
   printed as the words it holds now nor counted as read. */
test("a refused --revision names the new one, and a refusal whose re-read fails says so", async () => {
  const server = await fake();
  const root = await linkedFolder(server.origin);
  try {
    const { last } = cli(server.origin, root);
    const named = await last("updates", "edit", "1.2", "--notes", "x", "--revision", "r-older");
    assert.equal(named.event.code, "update_changed_since_read");
    assert.match(named.event.message, /Run it again with --revision r-aaaaaaaa to change it/);
    // The server refuses as stale, and the list cannot be read again.
    server.write = { status: 409, body: { error: "update_changed_since_read", message: "This update changed since you read it." } };
    const list = server.list;
    let reads = 0;
    server.onWrite = () => { reads = server.requests.length; server.list = { status: 503, body: { error: "temporarily_unavailable", message: "Try again." } }; };
    const failed = await last("updates", "edit", "1.2", "--notes", "y", "--force");
    assert.equal(failed.event.code, "update_changed_since_read");
    assert.match(failed.event.message, /what it says now could not be read\. Run opengame updates show aaaaaaaa/);
    assert.doesNotMatch(failed.event.message, /It reads now/);
    assert.ok(reads > 0);
    server.list = list; server.write = null; server.onWrite = null;
  } finally { await server.close(); await rm(root, { recursive: true, force: true }); }
});
