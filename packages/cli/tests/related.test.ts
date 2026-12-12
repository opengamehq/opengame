import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CreatorGame, RelatedGame, Submission } from "@opengame/protocol";
import { relatedHandle } from "@opengame/protocol";
import { relatedIdentifier, sameRelated } from "../src/related";
import { replyBootstrap, startupInformation } from "./bootstrap-fixture";
import { cleanEnv, events, fakeApi, manifest, reply, spawnCli, tempDir, token } from "./shell";

/**
 * Related games (8 Dec 2026): `opengame related`, the first deploy's link from opengame.json,
 * `opengame publish --related` and `opengame pull`, against a stand-in that keeps one account's
 * links the way the server does: an unordered pair, by game id, public id or slug. Who may link
 * what, the cap on both sides and the audit row are the database's, and its own tests hold them.
 * The first real use is the pair below: OG Warfare, new, linked to OG Snipes, live.
 */

const WARFARE = "11111111-1111-4111-8111-111111111111";
const SNIPES = "22222222-2222-4222-8222-222222222222";
const SHOTGUNS = "33333333-3333-4333-8333-333333333333";
const OPERATION = "44444444-4444-4444-8444-444444444444";
const own: RelatedGame[] = [
  { gameId: WARFARE, publicId: "warfare001", slug: "og-warfare", title: "OG Warfare", shown: false, url: "https://opengame.io/g/warfare001" },
  { gameId: SNIPES, publicId: "2evji5t7xw", slug: "og-snipes", title: "OG Snipes", shown: true, url: "https://opengame.io/g/2evji5t7xw" },
  { gameId: SHOTGUNS, publicId: "shotguns01", slug: "og-shotguns", title: "OG Shotguns", shown: false, url: "https://opengame.io/g/shotguns01" },
];

interface Stand {
  /** The games OG Warfare is linked to, by game id. */
  links: Set<string>;
  live: boolean;
  /** The route is not there: a server before 8 Dec 2026. */
  older?: boolean;
  /** The token may read and deploy, not submit. */
  deployOnly?: boolean;
  /** The token is pinned to OG Warfare: its read has no choices, and the server refuses its saves. */
  pinned?: boolean;
  /** A publish body with `related` is refused the way a server before the field refuses it. */
  publishOlder?: boolean;
  published?: boolean;
}

/** The related routes, answered as lib/platform/creator-related.ts answers them, for OG Warfare. */
function relatedRoute(stand: Stand, req: IncomingMessage, res: ServerResponse, body: string): boolean {
  if (req.url !== `/api/v1/games/${WARFARE}/related`) return false;
  if (stand.older) { reply(res, 404, { error: "not_found", message: "Not found." }); return true; }
  const answer = (extra: Record<string, unknown>) => ({ apiVersion: "1", gameId: WARFARE, publicId: "warfare001", live: stand.live,
    related: own.filter(game => stand.links.has(game.gameId)), max: 8, url: "https://opengame.io/settings/games/warfare001", ...extra });
  if (req.method === "GET") { reply(res, 200, answer(stand.pinned ? {} : { choices: own.filter(game => game.gameId !== WARFARE) })); return true; }
  if (req.method === "PUT") {
    if (stand.pinned) { reply(res, 403, { error: "forbidden", message: PINNED }); return true; }
    if (stand.deployOnly) { reply(res, 403, { error: "forbidden", message: "This credential cannot change a game’s related games. Use a token with the submit permission, or opengame login." }); return true; }
    const names = (JSON.parse(body) as { related: string[] }).related;
    /* As resolveOwnGames does: an address reduced to its slug, and refused when it names a creator
       other than this account (@fate). */
    const ids = names.map(name => {
      const handle = relatedHandle(name);
      if (handle !== null && handle !== "fate") return undefined;
      return own.find(game => [game.gameId, game.publicId, game.slug].includes(relatedIdentifier(name)))?.gameId;
    });
    if (ids.some(id => !id)) { reply(res, 400, { error: "invalid_related", message: "That is not one of your games. Nothing changed." }); return true; }
    const before = new Set(stand.links);
    stand.links = new Set(ids as string[]);
    const touched = own.filter(game => before.has(game.gameId) !== stand.links.has(game.gameId)).map(game => game.publicId);
    reply(res, 200, answer({ changed: ["warfare001", ...touched] }));
    return true;
  }
  return false;
}

const PINNED = "A token pinned to one game can't change related games, which show on other games' pages. Use opengame login, or a token not pinned to a game.";

const warfare = (stand: Stand): CreatorGame => ({ id: WARFARE, publicId: "warfare001", title: "OG Warfare", visibility: stand.live ? "published" : "draft", latestOperation: null });

async function standIn(stand: Stand) {
  const api = await fakeApi((req, res, body) => {
    if (relatedRoute(stand, req, res, body)) return;
    if (req.url === `/api/v1/games/${WARFARE}` || req.url === "/api/v1/games/warfare001") return reply(res, 200, { game: warfare(stand) });
  });
  return api;
}

async function linkedFolder(origin: string, file: Record<string, unknown> = { title: "OG Warfare" }) {
  const root = await tempDir("og-related-");
  await writeFile(join(root.dir, "opengame.json"), JSON.stringify(file));
  await mkdir(join(root.dir, ".opengame"));
  await writeFile(join(root.dir, ".opengame", "project.json"), JSON.stringify({ version: 1, origin, gameId: WARFARE }));
  return root;
}

async function cli(origin: string, cwd: string, ...args: string[]) {
  const run = await spawnCli([...args, "--jsonl"], { cwd, stdin: "closed", env: cleanEnv({ OPENGAME_API_URL: origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" }) });
  const all = events(run.stdout);
  return { code: run.code, last: all.at(-1)! as Record<string, any>, notices: all.filter(event => event.type === "notice") as Record<string, any>[], run };
}

const puts = (api: Awaited<ReturnType<typeof fakeApi>>) => api.seen.filter(seen => seen.method === "PUT" && seen.url.endsWith("/related")).map(seen => JSON.parse(seen.body).related);

test("a name is matched the way the server matches it: slug, public id, or an address on opengame.io", () => {
  assert.equal(relatedIdentifier("https://opengame.io/@fate/og-snipes"), "og-snipes");
  assert.equal(relatedIdentifier("https://opengame.io/g/2evji5t7xw"), "2evji5t7xw");
  assert.equal(relatedIdentifier("/g/2EVJI5T7XW"), "2evji5t7xw");
  assert.equal(relatedIdentifier("@fate/og-snipes"), "og-snipes");
  assert.equal(relatedIdentifier("  OG-Snipes "), "og-snipes");
  // A link has no order, and any of a game's names is the same game.
  assert.equal(sameRelated([own[1]!, own[2]!], own, ["og-shotguns", "2evji5t7xw"]), true);
  assert.equal(sameRelated([own[1]!], own, ["og-snipes", "og-shotguns"]), false);
  assert.equal(sameRelated([], own, ["nobody"]), false);
});

test("related with no action lists the links and the games it can link, and changes nothing", async () => {
  const stand: Stand = { links: new Set([SNIPES]), live: false };
  const api = await standIn(stand);
  const root = await linkedFolder(api.origin);
  try {
    const { code, last } = await cli(api.origin, root.dir, "related");
    assert.equal(code, 0, last.message);
    assert.deepEqual(last.data.related.map((game: RelatedGame) => game.slug), ["og-snipes"]);
    assert.match(last.data.message, /^Related games \(1 of 8\):\n {2}OG Snipes {2}og-snipes\n\nYour other games you can link:\n {2}OG Shotguns {2}og-shotguns {2}\(not live yet\)/);
    assert.match(last.data.message, /once it is live/);
    assert.deepEqual(puts(api), []);
  } finally { await api.close(); await root.remove(); }
});

test("a token pinned to one game lists the links, says why it cannot show the rest, and is refused a change in the server's words", async () => {
  const stand: Stand = { links: new Set([SNIPES]), live: true, pinned: true };
  const api = await standIn(stand);
  const root = await linkedFolder(api.origin);
  try {
    const listed = await cli(api.origin, root.dir, "related");
    assert.equal(listed.code, 0, listed.last.message);
    assert.match(listed.last.data.message, /^Related games \(1 of 8\):\n {2}OG Snipes {2}og-snipes\n\nThis token is pinned to one game, so it cannot list your other games/);
    assert.doesNotMatch(listed.last.data.message, /no other games/);
    const refused = await cli(api.origin, root.dir, "related", "add", "og-shotguns");
    assert.deepEqual([refused.code, refused.last.code, refused.last.message], [3, "forbidden", PINNED]);
    // Nothing named is linked, and without the account's games a name cannot be told from a typo.
    const none = await cli(api.origin, root.dir, "related", "remove", "og-shotguns");
    assert.equal(none.code, 0, none.last.message);
    assert.match(none.last.data.message, /^Already related to OG Snipes, so nothing changed\./);
  } finally { await api.close(); await root.remove(); }
});

test("add, remove and set send the whole set, by any name the creator types", async () => {
  const stand: Stand = { links: new Set(), live: false };
  const api = await standIn(stand);
  const root = await linkedFolder(api.origin);
  try {
    const added = await cli(api.origin, root.dir, "related", "add", "https://opengame.io/@fate/og-snipes");
    assert.equal(added.code, 0, added.last.message);
    assert.match(added.last.data.message, /^Linked OG Snipes\. They show on this game's page once it is live, and it on theirs\./);
    assert.deepEqual(added.last.data.added, ["2evji5t7xw"]);
    // Already there: nothing is sent.
    const again = await cli(api.origin, root.dir, "related", "add", "og-snipes");
    assert.match(again.last.data.message, /^Already related to OG Snipes, so nothing changed\./);
    const set = await cli(api.origin, root.dir, "related", "set", "og-snipes", "shotguns01");
    assert.equal(set.code, 0, set.last.message);
    const removed = await cli(api.origin, root.dir, "related", "remove", "/g/2evji5t7xw");
    assert.equal(removed.code, 0, removed.last.message);
    assert.match(removed.last.data.message, /^Unlinked OG Snipes\./);
    // An address that names a creator goes as typed, and the server checks the handle.
    assert.deepEqual(puts(api), [["https://opengame.io/@fate/og-snipes"], [SNIPES, SHOTGUNS], [SHOTGUNS]]);
    // A name that is none of the account's games is a typo, said before anything is sent.
    const typo = await cli(api.origin, root.dir, "related", "remove", "og-snpies");
    assert.deepEqual([typo.code, typo.last.code], [2, "invalid_related"]);
    assert.match(typo.last.message, /“og-snpies” is not one of your games/);
    // A name the server cannot find is sent as typed, so its refusal names it.
    const unknown = await cli(api.origin, root.dir, "related", "add", "Somebody-Elses");
    assert.deepEqual([unknown.code, unknown.last.code], [2, "invalid_related"]);
    assert.deepEqual(puts(api).at(-1), [SHOTGUNS, "Somebody-Elses"]);
    assert.equal(puts(api).length, 4);
    // Somebody else's address is never read as this account's game of the same slug (review of
    // #2868): the CLI sends it as typed and the server refuses it.
    const theirs = await cli(api.origin, root.dir, "related", "add", "https://opengame.io/@someone-else/og-snipes");
    assert.deepEqual([theirs.code, theirs.last.code], [2, "invalid_related"]);
    assert.deepEqual(puts(api).at(-1), [SHOTGUNS, "https://opengame.io/@someone-else/og-snipes"]);
    const notOurs = await cli(api.origin, root.dir, "related", "remove", "@someone-else/shotguns01");
    assert.deepEqual([notOurs.code, notOurs.last.code], [2, "invalid_related"]);
    assert.equal(puts(api).length, 5);
    // More than a game may have is refused here.
    const many = await cli(api.origin, root.dir, "related", "set", ...Array.from({ length: 9 }, (_, i) => `game-${i}`));
    assert.deepEqual([many.code, many.last.code], [2, "invalid_related"]);
    assert.equal(puts(api).length, 5);
  } finally { await api.close(); await root.remove(); }
});

test("clearing a live game's related games asks first, and an agent says --yes", async () => {
  const stand: Stand = { links: new Set([SNIPES]), live: true };
  const api = await standIn(stand);
  const root = await linkedFolder(api.origin);
  try {
    const refused = await cli(api.origin, root.dir, "related", "clear");
    assert.deepEqual([refused.code, refused.last.code, refused.last.next], [2, "confirmation_required", "opengame related clear --yes"]);
    assert.match(refused.last.message, /takes it off the pages of OG Snipes now/);
    assert.deepEqual(puts(api), []);
    const cleared = await cli(api.origin, root.dir, "related", "clear", "--yes");
    assert.equal(cleared.code, 0, cleared.last.message);
    assert.match(cleared.last.data.message, /^Unlinked OG Snipes\. Players see the change now\.\nNo related games now\./);
    assert.deepEqual(puts(api), [[]]);
    const wrong = await cli(api.origin, root.dir, "related", "link", "og-snipes");
    assert.deepEqual([wrong.code, wrong.last.code], [2, "arguments"]);
  } finally { await api.close(); await root.remove(); }
});

test("--sync makes the website match opengame.json, and a file with no list changes nothing", async () => {
  const stand: Stand = { links: new Set([SHOTGUNS]), live: true };
  const api = await standIn(stand);
  const root = await linkedFolder(api.origin, { title: "OG Warfare", related: ["https://opengame.io/@fate/og-snipes"] });
  const bare = await linkedFolder(api.origin);
  try {
    const synced = await cli(api.origin, root.dir, "related", "--sync");
    assert.equal(synced.code, 0, synced.last.message);
    assert.match(synced.last.data.message, /^Linked OG Snipes\. Unlinked OG Shotguns\. Players see the change now\./);
    assert.deepEqual(puts(api), [["https://opengame.io/@fate/og-snipes"]]);
    const nothing = await cli(api.origin, bare.dir, "related", "--sync");
    assert.equal(nothing.code, 0);
    assert.match(nothing.last.data.message, /^opengame\.json lists no related games, so nothing changed\./);
    assert.deepEqual(puts(api), [["https://opengame.io/@fate/og-snipes"]]);
    await writeFile(join(bare.dir, "opengame.json"), JSON.stringify({ title: "OG Warfare", related: Array.from({ length: 9 }, (_, i) => `game-${i}`) }));
    const tooMany = await cli(api.origin, bare.dir, "related", "--sync");
    assert.deepEqual([tooMany.code, tooMany.last.code], [1, "manifest_invalid"]);
  } finally { await api.close(); await root.remove(); await bare.remove(); }
});

test("an older server and a token without submit each say what to do", async () => {
  const older = await standIn({ links: new Set(), live: false, older: true });
  const deployOnly = await standIn({ links: new Set(), live: false, deployOnly: true });
  const a = await linkedFolder(older.origin), b = await linkedFolder(deployOnly.origin);
  try {
    const old = await cli(older.origin, a.dir, "related", "add", "og-snipes");
    assert.deepEqual([old.code, old.last.code], [5, "edit_unavailable"]);
    assert.match(old.last.message, /Do it on the Details tab: .*\/settings\/games\/warfare001$/);
    const forbidden = await cli(deployOnly.origin, b.dir, "related", "add", "og-snipes");
    assert.deepEqual([forbidden.code, forbidden.last.code], [3, "forbidden"]);
  } finally { await older.close(); await deployOnly.close(); await a.remove(); await b.remove(); }
});

/** A deploy stand-in: the related routes above, and a create, upload and confirm that name OG
 * Warfare as the game, the way a first deploy's operation does once the game exists. */
async function deployStand(stand: Stand) {
  let origin = "";
  const api = await fakeApi((req, res, body) => {
    if (replyBootstrap(req, res, token)) return;
    if (relatedRoute(stand, req, res, body)) return;
    if (req.url === "/api/v1/limits") return reply(res, 200, startupInformation());
    if (req.url === "/storage") { res.end(); return; }
    const op = (state: string) => ({ id: OPERATION, state, gameId: WARFARE, releaseId: null, error: null });
    if (req.url === `/api/v1/operations/${OPERATION}/upload` && req.method === "PUT") return reply(res, 200, { operation: op("queued") });
    if (req.url === "/api/v1/deploys" && req.method === "POST") {
      const size = JSON.parse(body).byteSize;
      return reply(res, 200, { operation: op("uploading"), upload: { url: `${origin}/storage`, headers: { "content-type": "application/zip", "content-length": String(size), "if-none-match": "*" } } });
    }
  });
  origin = api.origin;
  return api;
}

async function deploy(stand: Stand, file: Record<string, unknown>) {
  const api = await deployStand(stand);
  const root = await tempDir("og-related-deploy-");
  try {
    await writeFile(join(root.dir, "opengame.json"), JSON.stringify(file));
    await writeFile(join(root.dir, "index.html"), "<!doctype html><title>OG Warfare</title>");
    const run = await spawnCli(["deploy", root.dir, "--jsonl"], { stdin: "closed", env: cleanEnv({ OPENGAME_API_URL: api.origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" }) });
    const all = events(run.stdout);
    const sent = api.seen.find(seen => seen.url === "/api/v1/deploys");
    return { code: run.code, last: all.at(-1)! as Record<string, any>, notices: all.filter(event => event.type === "notice") as Record<string, any>[],
      related: api.seen.filter(seen => seen.url.endsWith("/related")), manifest: sent ? JSON.parse(sent.body).manifest : null, puts: puts(api), run };
  } finally { await api.close(); await root.remove(); }
}

test("the first deploy of a new game links the games opengame.json lists, and never sends them with the build", async () => {
  const stand: Stand = { links: new Set(), live: false };
  const done = await deploy(stand, { ...manifest, title: "OG Warfare", related: ["og-snipes"] });
  assert.equal(done.code, 0, done.run.stdout + done.run.stderr);
  assert.equal(done.last.type, "result");
  assert.equal("related" in done.manifest, false, "withoutCover takes it out of the request");
  assert.deepEqual(done.puts, [[SNIPES]]);
  assert.match(done.notices.find(notice => notice.code === "related_linked")?.message ?? "", /^Linked OG Snipes, as opengame\.json lists\./);
  assert.deepEqual([...stand.links], [SNIPES]);
});

test("a deploy never changes a live game's links: a list that differs is said, with the command that applies it", async () => {
  const stand: Stand = { links: new Set([SHOTGUNS]), live: true };
  const done = await deploy(stand, { ...manifest, related: ["og-snipes"] });
  assert.equal(done.code, 0, done.run.stdout + done.run.stderr);
  assert.deepEqual(done.puts, []);
  assert.match(done.notices.find(notice => notice.code === "related_differs")?.message ?? "", /opengame related --sync/);
  // The same list as the website's, by another of its names, says nothing.
  const same = await deploy({ links: new Set([SNIPES]), live: true }, { ...manifest, related: ["2evji5t7xw"] });
  assert.deepEqual([same.puts, same.notices.filter(notice => String(notice.code).startsWith("related_"))], [[], []]);
});

test("a deploy-only token, a pinned token or an older server leaves the deploy as it was, with one line on how to link them", async () => {
  const stands: [Stand, RegExp][] = [
    [{ links: new Set(), live: false, deployOnly: true }, /not linked yet\. This credential cannot change a game’s related games\. .* Then run opengame related --sync/],
    [{ links: new Set(), live: false, pinned: true }, /not linked yet\. A token pinned to one game can't change related games, .* Then run opengame related --sync/],
    [{ links: new Set(), live: false, older: true }, /cannot link them from the CLI/],
  ];
  for (const [stand, said] of stands) {
    const done = await deploy(stand, { ...manifest, related: ["og-snipes"] });
    assert.equal(done.code, 0, done.run.stdout + done.run.stderr);
    assert.equal(done.last.type, "result");
    const lines = done.notices.filter(notice => notice.code === "related_not_linked");
    assert.equal(lines.length, 1);
    assert.match(lines[0]!.message, said);
  }
  // A file with no list asks nothing about related games.
  const plain = await deploy({ links: new Set(), live: false }, manifest);
  assert.deepEqual(plain.related, []);
});

const submission = (state: Submission["state"]): Submission => ({
  id: "55555555-5555-4555-8555-555555555555", ref: "SUB-2001", state, releaseId: "66666666-6666-4666-8666-666666666666", gameId: WARFARE, gamePublicId: "warfare001",
  submittedAt: "2026-12-08T00:00:00Z", certifiedAt: null, jam: null, certifyUrl: null, gameUrl: "http://127.0.0.1/g/warfare001", queuePosition: null, outcome: null,
  live: state === "published" ? { url: "http://127.0.0.1/g/warfare001", listed: true } : null, replacedBy: null, replayed: false, existing: false, hold: null,
});

async function publish(stand: Stand, file: Record<string, unknown>, ...args: string[]) {
  const api = await fakeApi((req, res, body) => {
    if (relatedRoute(stand, req, res, body)) return;
    if (req.url === `/api/v1/games/${WARFARE}`) {
      return reply(res, 200, { game: { ...warfare(stand), latestOperation: { id: OPERATION, gameId: WARFARE, state: "ready", releaseId: submission("review").releaseId, error: null },
        submission: submission(stand.published ? "published" : "awaiting_details") } });
    }
    if (req.method === "POST" && req.url === `/api/v1/submissions/${submission("review").id}/publish`) {
      if (stand.publishOlder && "related" in JSON.parse(body)) return reply(res, 400, { error: "invalid_request", message: "The details could not be read. Check the command’s flags and run it again. Nothing was published." });
      stand.published = true;
      return reply(res, 200, { submission: submission("published") });
    }
  });
  const root = await linkedFolder(api.origin, file);
  try {
    const run = await spawnCli(["publish", root.dir, ...args, "--jsonl"], { stdin: "closed", env: cleanEnv({ OPENGAME_API_URL: api.origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" }) });
    const all = events(run.stdout);
    return { code: run.code, last: all.at(-1)! as Record<string, any>, notices: all.filter(event => event.type === "notice") as Record<string, any>[], run,
      bodies: api.seen.filter(seen => seen.method === "POST").map(seen => JSON.parse(seen.body)) };
  } finally { await api.close(); await root.remove(); }
}

test("publish sends --related, or else the folder's opengame.json list, with the details", async () => {
  const flagged = await publish({ links: new Set(), live: false }, { title: "OG Warfare", related: ["og-shotguns"] }, "--related", "og-snipes, https://opengame.io/g/shotguns01");
  assert.equal(flagged.code, 0, flagged.run.stdout + flagged.run.stderr);
  assert.deepEqual(flagged.bodies.map(body => body.related), [["og-snipes", "https://opengame.io/g/shotguns01"]]);
  const fromFile = await publish({ links: new Set(), live: false }, { title: "OG Warfare", related: ["og-snipes"] });
  assert.equal(fromFile.code, 0, fromFile.run.stdout + fromFile.run.stderr);
  assert.deepEqual(fromFile.bodies.map(body => body.related), [[SNIPES]]);
  const none = await publish({ links: new Set(), live: false }, { title: "OG Warfare" });
  assert.deepEqual(none.bodies.map(body => "related" in body), [false]);
});

/* Review of the first version: publish sent the file's list whenever it had one, and the server
   saves it as the whole set, so an update of a live game whose creator had changed its links on
   the Details tab had them put back by the file. The deploy's rule holds for publish too. */
test("publish without --related never replaces links set on the website, and says when the file differs", async () => {
  for (const stand of [{ links: new Set([SHOTGUNS]), live: true }, { links: new Set([SHOTGUNS]), live: false }] as Stand[]) {
    const done = await publish(stand, { title: "OG Warfare", related: ["og-snipes"] });
    assert.equal(done.code, 0, done.run.stdout + done.run.stderr);
    assert.deepEqual(done.bodies.map(body => "related" in body), [false]);
    assert.match(done.notices.find(notice => notice.code === "related_differs")?.message ?? "", /^opengame\.json lists different related games from the website's\. Publishing leaves them as they are; run opengame related --sync/);
    assert.deepEqual([...stand.links], [SHOTGUNS]);
  }
  // The same games by another name say nothing and send nothing.
  const same = await publish({ links: new Set([SNIPES]), live: true }, { title: "OG Warfare", related: ["2evji5t7xw"] });
  assert.deepEqual([same.bodies.map(body => "related" in body), same.notices.filter(notice => String(notice.code).startsWith("related_"))], [[false], []]);
  // A pinned token's publish goes on without the file's list, with one line on how to link them.
  const pinned = await publish({ links: new Set(), live: false, pinned: true }, { title: "OG Warfare", related: ["og-snipes"] });
  assert.equal(pinned.code, 0, pinned.run.stdout + pinned.run.stderr);
  assert.deepEqual(pinned.bodies.map(body => "related" in body), [false]);
  assert.match(pinned.notices.find(notice => notice.code === "related_not_linked")?.message ?? "", /pinned to one game/);
  // An explicit --related is the creator's ask, and is sent whatever the website has.
  const asked = await publish({ links: new Set([SHOTGUNS]), live: true }, { title: "OG Warfare", related: ["og-snipes"] }, "--related", "og-snipes");
  assert.deepEqual(asked.bodies.map(body => body.related), [["og-snipes"]]);
});

test("an older server's refusal of related publishes without the file's list, and stops for a --related it was asked", async () => {
  const fromFile = await publish({ links: new Set(), live: false, publishOlder: true }, { title: "OG Warfare", related: ["og-snipes"] });
  assert.equal(fromFile.code, 0, fromFile.run.stdout + fromFile.run.stderr);
  assert.deepEqual(fromFile.bodies.map(body => "related" in body), [true, false]);
  assert.match(fromFile.notices.find(notice => notice.code === "related_not_linked")?.message ?? "", /Link them on the Details tab/);
  const flagged = await publish({ links: new Set(), live: false, publishOlder: true }, { title: "OG Warfare" }, "--related", "og-snipes");
  assert.deepEqual([flagged.code, flagged.last.code], [5, "edit_unavailable"]);
  assert.match(flagged.last.message, /nothing was published/);
  assert.equal(flagged.bodies.length, 1);
});

test("pull writes the website's related games into opengame.json as slugs, and keeps a list that names the same games", async () => {
  const stand: Stand = { links: new Set([SNIPES]), live: false };
  const api = await fakeApi((req, res, body) => {
    if (relatedRoute(stand, req, res, body)) return;
    if (req.url === `/api/v1/games/${WARFARE}`) return reply(res, 200, { game: warfare(stand) });
    if (req.url === `/api/v1/games/${WARFARE}/metadata`) {
      return reply(res, 200, { gameId: WARFARE, revision: 2, metadata: { title: "OG Warfare", description: manifest.description, genre: manifest.genre, controls: manifest.controls },
        controllerSupport: false, compatibility: {}, cover: null });
    }
  });
  const root = await linkedFolder(api.origin, { ...manifest, title: "OG Warfare" });
  try {
    const pulled = await cli(api.origin, root.dir, "pull");
    assert.equal(pulled.code, 0, pulled.run.stdout + pulled.run.stderr);
    assert.deepEqual(pulled.last.data.changes, ["related"]);
    assert.deepEqual(JSON.parse(await readFile(join(root.dir, "opengame.json"), "utf8")).related, ["og-snipes"]);
    await writeFile(join(root.dir, "opengame.json"), JSON.stringify({ ...manifest, title: "OG Warfare", related: ["2evji5t7xw"] }));
    const same = await cli(api.origin, root.dir, "pull");
    assert.deepEqual(same.last.data.changes, []);
    assert.deepEqual(JSON.parse(await readFile(join(root.dir, "opengame.json"), "utf8")).related, ["2evji5t7xw"]);
    // A website with no links leaves the file's list for the first deploy or --sync to apply.
    stand.links.clear();
    const kept = await cli(api.origin, root.dir, "pull");
    assert.deepEqual(kept.last.data.changes, []);
    assert.deepEqual(JSON.parse(await readFile(join(root.dir, "opengame.json"), "utf8")).related, ["2evji5t7xw"]);
  } finally { await api.close(); await root.remove(); }
});

test("init never writes a related list", async () => {
  const root = await tempDir("og-related-init-");
  try {
    await writeFile(join(root.dir, "index.html"), "<!doctype html><title>OG Shotguns</title>");
    const run = await spawnCli(["init", root.dir, "--title", "OG Shotguns", "--json"], { stdin: "closed", env: cleanEnv() });
    assert.equal(run.code, 0, run.stdout + run.stderr);
    assert.equal("related" in JSON.parse(await readFile(join(root.dir, "opengame.json"), "utf8")), false);
  } finally { await root.remove(); }
});
