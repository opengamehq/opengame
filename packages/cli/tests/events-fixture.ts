import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CreatorGame, EventSummary, GameEventChoice, Submission } from "@opengame/protocol";
import { binary, cleanEnv, events, fakeApi, manifest, node, reply, spawnCli, tempDir, token, ttyWrap } from "./shell";

/**
 * An event, a game and a server for events.test.ts and events-terminal.test.ts. Every name, theme, genre list and category here is invented, and
 * stays so: a real event's never go into this repository before the event opens.
 */

export const gameId = "11111111-1111-4111-8111-111111111111";
export const release = "44444444-4444-4444-8444-444444444444";
export const eventsPath = `/api/v1/games/${gameId}/events`;

export const plain: EventSummary = {
  key: "night", kind: "fest", number: 7, name: "Night Fest", urlName: "night", phase: "open", acceptingEntries: true,
  startsAt: "2027-01-04T17:00:00.000Z", endsAt: "2027-02-01T17:00:00.000Z", winnersBy: "2027-02-15T17:00:00.000Z",
  theme: { title: "MARKER-THEME", brief: "MARKER-BRIEF. A second sentence of it." }, requiresThemeConfirmation: true,
  prizePoolCents: 90_000, prizes: [{ rank: 1, label: "1st", amountCents: 50_000 }, { rank: 2, label: "2nd", amountCents: 30_000 }],
  awards: [{ key: "a", name: "Marker award", blurb: null, prizeCents: 10_000, measure: "judged", hashtags: [] }],
  prizesPerPerson: 1, entriesPerCreator: 2, entriesUsed: 1, entriesLeft: 1, entered: [{ gameId: "22222222-2222-4222-8222-222222222222", title: "Moonlock" }],
  allowsCrossEntry: false, entryKinds: ["game", "world"], genres: null, category: null,
  url: "https://opengame.io/fest/night", rulesUrl: "https://opengame.io/fest/night/rules", tracks: [], judges: null,
};
/** The same event, limiting its genres and asking for a category. */
export const asking: EventSummary = {
  ...plain, genres: [{ key: "racing-sports", name: "Racing and sports" }, { key: "shooter-survival", name: "Shooter and survival" }],
  category: { label: "Lamp", subLabel: "Shade", options: [
    { key: "lantern", name: "Lantern", options: [{ key: "paper", name: "Paper" }, { key: "glass", name: "Glass" }] },
    { key: "torch", name: "Torch", options: [{ key: "oil", name: "Oil" }] },
  ] },
};
export const TREE = /Lamp \(--category\), then Shade \(--subcategory\)\n {2}lantern +Lantern\n {4}paper +Paper\n {4}glass +Glass\n {2}torch +Torch\n {4}oil +Oil/;
export const judging: EventSummary = { ...plain, key: "jam-9", kind: "jam", number: 9, name: "Marker Jam", urlName: null, phase: "judging", acceptingEntries: false,
  theme: null, requiresThemeConfirmation: false, prizePoolCents: null, prizes: null, awards: null, entriesUsed: 0, entriesLeft: 2, entered: [] };
export const choiceOf = (event: EventSummary, more: Partial<GameEventChoice> = {}): GameEventChoice =>
  ({ event, pickable: true, refusal: null, entriesUsed: 1, entriesLeft: 1, enteredEntryId: null, graceUntil: null, receivedAt: null, ...more });

const submission = (state: Submission["state"]): Submission => ({
  id: "55555555-5555-4555-8555-555555555555", ref: "SUB-1455", state, releaseId: release, gameId, gamePublicId: "paperboat1", submittedAt: "2026-11-18T00:00:00Z", certifiedAt: null, jam: null,
  certifyUrl: null, gameUrl: "http://127.0.0.1/g/paperboat1", queuePosition: null, outcome: null,
  live: state === "published" ? { url: "http://127.0.0.1/g/paperboat1", listed: true } : null, replacedBy: null, replayed: false, existing: false, hold: null,
});
export const live: CreatorGame = { id: gameId, publicId: "paperboat1", title: "Paper Boat Rapids", visibility: "published", latestOperation: null,
  publication: { state: "published", releaseId: release, url: "http://127.0.0.1/g/paperboat1", listed: true, version: 3, release: "1.0" }, submission: submission("published") };
export const waiting: CreatorGame = { ...live, visibility: "draft", publication: null, submission: submission("awaiting_details") } as CreatorGame;
export const enteredAnswer = (entered: boolean) => ({ apiVersion: "1", gameId, entryId: "e1", entered, event: { key: "night", name: "Night Fest", endsAt: plain.endsAt, rulesUrl: plain.rulesUrl },
  entriesUsed: entered ? 2 : 1, entriesPerCreator: 2, url: plain.url, message: entered ? `Entered in Night Fest. 2 of 2 entries used. Rules: ${plain.rulesUrl}` : "Withdrew Paper Boat Rapids from Night Fest. It stays live in the marketplace." });

interface World { event?: EventSummary | Record<string, unknown>; game?: CreatorGame; choices?: GameEventChoice[] | null; genre?: string; linked?: boolean; enter?: [number, unknown];
  /** What the game's events, its listing, its details and the jam's own form answer, when a test says. */
  choicesAnswer?: [number, unknown]; listing?: "public" | "unlisted"; details?: [number, unknown]; form?: [number, unknown] }

async function world({ event = asking, game = live, choices = null, genre, linked = true, enter = [200, enteredAnswer(true)], choicesAnswer, listing, details, form }: World) {
  let now = game;
  const api = await fakeApi((req, res) => {
    if (req.url === "/api/v1/jams/night") return reply(res, 200, { apiVersion: "1", event });
    if (req.url === `/api/v1/games/${gameId}`) return reply(res, 200, { game: now });
    if (req.url === eventsPath && choicesAnswer) return reply(res, choicesAnswer[0], choicesAnswer[1]);
    if (req.url === `/api/v1/games/${gameId}/listing` && listing) return reply(res, 200, { apiVersion: "1", gameId, publicId: "paperboat1", listing, listed: listing === "public", visibility: "draft", changed: false, url: "http://127.0.0.1/g/paperboat1", message: "As it stands." });
    if (req.url === `/api/v1/games/${gameId}/details` && req.method === "PATCH" && details) return reply(res, details[0], details[1]);
    if (req.url === "/api/v1/jams/night/form" && form) return reply(res, form[0], form[1]);
    if (req.url === eventsPath && choices) return reply(res, 200, { apiVersion: "1", gameId, choices });
    if (req.url === `${eventsPath}/night`) return req.method === "DELETE" ? reply(res, 200, enteredAnswer(false)) : reply(res, enter[0], enter[1]);
    if (req.url?.endsWith("/publish") && req.method === "POST") { now = live; return reply(res, 200, { submission: submission("published") }); }
  });
  const root = await tempDir("og-events-");
  if (linked) { await mkdir(join(root.dir, ".opengame")); await writeFile(join(root.dir, ".opengame/project.json"), JSON.stringify({ version: 1, origin: api.origin, gameId })); }
  if (genre) { await writeFile(join(root.dir, "opengame.json"), JSON.stringify({ ...manifest, genre })); await writeFile(join(root.dir, "index.html"), "<!doctype html><title>x</title>"); }
  return { api, root, env: cleanEnv({ OPENGAME_API_URL: api.origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1", NO_COLOR: "1" }), close: async () => { await api.close(); await root.remove(); } };
}

/** One command with nobody at the terminal, the way an agent runs it. */
export async function run(args: string[], setup: World = {}) {
  const place = await world(setup);
  try {
    const done = await spawnCli([...args, "--json"], { env: place.env, cwd: place.root.dir });
    const all = events(done.stdout), last = all.at(-1)!;
    return { code: done.code, all, last, message: String(last.message ?? (last.data as Record<string, unknown> | undefined)?.message), out: done.stdout + done.stderr, seen: place.api.seen,
      wrote: place.api.seen.filter(item => item.method !== "GET").map(item => `${item.method} ${item.url}`),
      sent: place.api.seen.filter(item => item.url === `${eventsPath}/night` && item.method === "POST").map(item => JSON.parse(item.body)) };
  } finally { await place.close(); }
}

/** One command in a terminal: each answer is typed when its question is on screen. */
export async function type(args: string[], answers: [string, string][], setup: World = {}) {
  const place = await world(setup);
  const [command, argv] = ttyWrap([node, binary, ...args, "--human"]);
  const child = spawn(command, argv, { env: place.env, cwd: place.root.dir, stdio: ["pipe", "pipe", "pipe"] });
  let out = "", from = 0;
  const left = [...answers];
  child.stdout.on("data", chunk => {
    out += chunk;
    const at = left.length ? out.indexOf(left[0]![0], from) : -1;
    // The whole menu, its help line included, is drawn before anything is typed at it.
    if (at >= 0 && out.indexOf("Enter to choose", at) >= 0) { from = out.length; child.stdin.write(left.shift()![1]); }
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 20_000);
  try {
    const [code] = await once(child, "close") as [number | null];
    assert.deepEqual(left, [], `these questions were never asked:\n${out}`);
    return { code, out: out.replace(/\r\n/g, "\n"), sent: place.api.seen.filter(item => item.url === `${eventsPath}/night` && item.method === "POST").map(item => JSON.parse(item.body)),
      wrote: place.api.seen.filter(item => item.method !== "GET") };
  } finally { clearTimeout(timer); child.stdin.destroy(); await place.close(); }
}
export const DOWN = "\x1b[B", ENTER = "\r";
export const FULL = ["--jam", "night", "--theme-ok", "--category", "lantern", "--subcategory", "paper"];
export const ANSWERS = { themeConfirmed: true, category: "lantern", subcategory: "paper" };
