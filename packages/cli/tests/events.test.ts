import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { categoryLines, choiceHint, choiceNote, eventLines, eventListLines, openLines, prizeLine, sameCommand, shellWord, themeText } from "../src/events";
import { ANSWERS, FULL, TREE, asking, choiceOf, enteredAnswer, eventsPath, gameId, judging, live, plain, release, run, waiting } from "./events-fixture";
import { replyBootstrap, startupInformation } from "./bootstrap-fixture";
import { cleanEnv, events, fakeApi, manifest, reply, spawnCli, tempDir, token } from "./shell";

/* Jams and fests with nobody at the terminal: what is printed, what is refused before anything is
   published, and what is entered. events-terminal.test.ts has a person answering. */

/* --- what is printed ------------------------------------------------------ */

test("opengame jams lists open events first, a teaser by its name and date only, then the closed ones", () => {
  const lines = eventListLines([judging, asking], [{ kind: "fest", number: 8, name: "Next Fest", startsAt: "2027-02-01T17:00:00.000Z", phase: "teaser" }]);
  const text = lines.join("\n");
  assert.ok(text.indexOf("Night Fest") < text.indexOf("Next Fest") && text.indexOf("Next Fest") < text.indexOf("Marker Jam"), text);
  assert.match(text, /^Night Fest \(night\) {2}Open until 1 Feb(?: 2027)?, 9:00am PT$/m);
  assert.match(text, /Theme {11}MARKER-THEME\. --theme-ok to enter/);
  assert.match(text, /Genres {10}Racing and sports, Shooter and survival/);
  assert.match(text, /Asks for {8}Lamp and Shade\. opengame jams night lists them/);
  assert.match(text, /Prizes {10}\$900: two places and one \$100 award/);
  assert.match(text, /Your entries {4}1 of 2 used/);
  const teaser = lines.findIndex(line => line.startsWith("Next Fest"));
  assert.match(lines[teaser]!, /^Next Fest {2}Opens 1 Feb(?: 2027)?, 9:00am PT$/);
  assert.equal(lines[teaser + 1], "", "a teaser is one line");
  assert.match(text, /^Marker Jam \(jam-9\) {2}Being judged$/m);
  assert.deepEqual(eventListLines([], []), ["No jam or fest is running right now. Publishing goes to the marketplace: opengame deploy --publish."]);
});

test("one event prints its genres and categories by key, with the flags, and the commands that enter it", () => {
  const text = eventLines(asking).join("\n");
  assert.match(text, /^Night Fest {2}Open until 1 Feb(?: 2027)?, 9:00am PT\. Rules: https:\/\/opengame\.io\/fest\/night\/rules/);
  assert.match(text, /Theme \(confirm with --theme-ok\)\n {2}MARKER-THEME\n {2}MARKER-BRIEF\. A second sentence of it\./);
  assert.match(text, /Genres it takes .*--genre\)\n {2}racing-sports +Racing and sports\n {2}shooter-survival +Shooter and survival/);
  assert.match(text, TREE);
  assert.match(text, /Yours: 1 of 2 used \(Moonlock\)/);
  assert.match(text, / {2}opengame deploy --publish --jam night --theme-ok --category <key> --subcategory <key>\n.*\n {2}opengame jam enter --jam night --theme-ok --category <key> --subcategory <key>$/);
  const simple = eventLines(plain).join("\n");
  assert.doesNotMatch(simple, /--category|Genres/);
  assert.match(simple, /opengame jam enter --jam night --theme-ok$/);
  assert.match(eventLines({ ...asking, entriesUsed: 2, entriesLeft: 0 }).join("\n"), /first withdraw one:\n {2}opengame jam withdraw --jam night --game <id>$/);
  assert.doesNotMatch(eventLines({ ...judging, category: asking.category }).join("\n"), /opengame (jam enter|deploy)/, "a closed event offers no way in");
  assert.equal(prizeLine({ ...plain, prizePoolCents: null }), null);
});

test("the question's lines say what an event asks, and why one cannot be picked", () => {
  assert.equal(choiceHint(choiceOf(plain)), "entry 2 of 2 · asks you to confirm the theme");
  assert.equal(choiceHint(choiceOf(asking)), "entry 2 of 2 · asks you to confirm the theme · asks for the lamp");
  assert.equal(choiceHint(choiceOf({ ...plain, requiresThemeConfirmation: false })), "entry 2 of 2 · takes no game entered in another event");
  assert.equal(choiceHint(choiceOf(asking, { pickable: false, refusal: "genre_not_in_event" })), "takes Racing and sports, Shooter and survival");
  assert.equal(choiceHint(choiceOf(plain, { pickable: false, refusal: "kind_not_in_jam" })), "takes games and worlds");
  assert.match(choiceNote(choiceOf(plain)), /^Entries close 1 Feb(?: 2027)?, 9:00am PT\. Rules: /);
  const [closed, open] = openLines([choiceOf(judging, { graceUntil: "2026-12-20T08:00:00.000Z", receivedAt: "2026-12-19T07:58:00.000Z" }), choiceOf(plain)]);
  assert.match(closed!, /Marker Jam\s+jam\s+closed, eligible to confirm until 20 Dec(?: 2026)?, 12:00am PT {3}received 18 Dec/);
  assert.match(open!, /theme: MARKER-THEME$/);
  assert.equal(themeText({ title: "MARKER-THEME.", brief: "MARKER-BRIEF." }), "MARKER-THEME: MARKER-BRIEF.");
  assert.equal(categoryLines(asking.category!).length, 6);
});

test("the command to run next keeps everything else that was typed, quoted for a shell", () => {
  assert.equal(sameCommand("opengame deploy", null, { publish: true, json: true, jam: "night", category: "x", notes: "It's faster", timeout: "30" }), "opengame deploy --publish --notes 'It'\\''s faster' --timeout 30");
});

/* --- refused before anything is published --------------------------------- */

test("jams <key> reads the event, and a server that sends no genres or category still works", async () => {
  const { genres: _g, category: _c, ...older } = asking;
  const shown = await run(["jams", "night"], { event: older });
  assert.equal(shown.code, 0, shown.out);
  assert.doesNotMatch(shown.message, /--category|Genres/);
  const entered = await run(["publish", "--jam", "night", "--theme-ok"], { event: older });
  assert.equal(entered.code, 0, entered.out);
  assert.deepEqual(entered.sent, [{ themeConfirmed: true }]);
});

test("a missing --theme-ok is refused with the theme and the command; with it, the game is published and entered", async () => {
  const refused = await run(["publish", "--jam", "night"], { event: plain, game: waiting });
  assert.equal(refused.code, 2, refused.out);
  assert.equal(refused.last.code, "theme_confirmation_required");
  assert.match(refused.message, /\n {2}MARKER-THEME: MARKER-BRIEF\. A second sentence of it\.\nNothing was published\.\nRun: opengame publish --jam night --theme-ok$/);
  assert.equal(refused.last.next, "opengame jams night", "next runs as it stands, so it never says the game fits for the creator");
  assert.deepEqual(refused.wrote, []);
  const passed = await run(["publish", "--jam", "night", "--theme-ok"], { event: plain, game: waiting });
  assert.equal(passed.code, 0, passed.out);
  assert.equal(passed.wrote.length, 2, "published, then entered");
  assert.match(passed.wrote[0]!, /\/publish$/);
  assert.match(passed.message, /SUB-1455: published\.[\s\S]*Entered in Night Fest\. 2 of 2 entries used/);
  assert.equal(((passed.last.data as Record<string, unknown>).entry as Record<string, unknown>).entered, true);
});

test("a missing or wrong category is refused with the whole list; both answers on it pass", async () => {
  const theme = ["publish", "--jam", "night", "--theme-ok"];
  for (const [flags, said, run_] of [
    [[], /Night Fest asks which of its categories a game is in, and --category does not say/, "--category <key> --subcategory <key>"],
    [["--category", "candle", "--subcategory", "wax"], /--category candle is not one Night Fest lists/, "--category <key> --subcategory <key>"],
  ] as const) {
    const refused = await run([...theme, ...flags], { game: waiting });
    assert.equal(refused.code, 2, refused.out);
    assert.equal(refused.last.code, "category_required");
    assert.match(refused.message, said);
    assert.match(refused.message, TREE);
    assert.ok(refused.message.endsWith(`Nothing was published.\nRun: opengame publish --jam night --theme-ok ${run_}`), refused.message);
    assert.equal(refused.last.next, "opengame jams night", "next runs as it stands, so it never holds a blank");
    assert.deepEqual(refused.wrote, []);
  }
  for (const [flags, said] of [
    [["--category", "lantern"], /asks for the shade under Lantern, and --subcategory does not say/],
    [["--category", "lantern", "--subcategory", "oil"], /--subcategory oil is not on Night Fest's list for the shade under Lantern/],
  ] as const) {
    const refused = await run([...theme, ...flags], { game: waiting });
    assert.equal(refused.last.code, "category_required", refused.out);
    assert.match(refused.message, said);
    assert.match(refused.message, / {4}paper +Paper\n {4}glass +Glass\n/);
    assert.match(refused.message, /Run: opengame publish --jam night --theme-ok --category lantern --subcategory <key>$/);
    assert.deepEqual(refused.wrote, []);
  }
  const passed = await run(["publish", ...FULL], { game: waiting });
  assert.equal(passed.code, 0, passed.out);
  assert.deepEqual(passed.sent, [ANSWERS]);
  assert.match(passed.message, /Category: Lantern, Paper\.$/);
});

test("everything an event is owed is said at once, not one refusal at a time", async () => {
  const refused = await run(["publish", "--jam", "night"]);
  assert.equal(refused.last.code, "theme_confirmation_required");
  assert.match(refused.message, /MARKER-THEME/);
  assert.match(refused.message, TREE);
});

test("an event that is closed, paused, full or shut to team accounts is refused before publishing", async () => {
  const cases: [EventSummary, string, RegExp, number][] = [
    [{ ...asking, phase: "judging", acceptingEntries: false }, "event_not_open", /it is being judged/, 2],
    [{ ...asking, acceptingEntries: false }, "entries_paused", /are paused/, 5],
    [{ ...asking, acceptingEntries: false, entriesUsed: null, entriesLeft: null }, "team_not_in_jam", /Team and admin accounts/, 2],
    [{ ...asking, entriesUsed: 2, entriesLeft: 0 }, "at_entry_limit", /Moonlock: opengame jam withdraw --jam night --game 2222/, 2],
  ];
  for (const [event, code, said, exit] of cases) {
    const refused = await run(["publish", ...FULL], { event, game: waiting });
    assert.equal(refused.last.code, code, refused.out);
    assert.equal(refused.code, exit, refused.out);
    assert.match(refused.message, said);
    assert.match(refused.message, /Nothing was published\./);
    assert.deepEqual(refused.wrote, []);
  }
  // Closed, but this build arrived before the close, so the server still takes it.
  const closed = { ...asking, phase: "judging" as const, acceptingEntries: false };
  const graced = await run(["publish", ...FULL], { event: closed, choices: [choiceOf(closed, { graceUntil: "2027-02-02T17:00:00.000Z" })] });
  assert.equal(graced.code, 0, graced.out);
  assert.deepEqual(graced.sent, [ANSWERS]);
});

test("a genre the event does not take is refused when it is known, and left to the server when it is not", async () => {
  const off = await run(["publish", ...FULL, "--genre", "puzzle-casual"], { game: waiting });
  assert.equal(off.last.code, "genre_not_in_event", off.out);
  assert.match(off.message, /takes these genres: Racing and sports \(racing-sports\), Shooter and survival \(shooter-survival\)\./);
  assert.match(off.message, /run: opengame publish --genre <genre> --jam night --theme-ok --category lantern --subcategory paper$/);
  assert.deepEqual(off.wrote, []);
  const on = await run(["publish", ...FULL, "--genre", "racing-sports"], { game: waiting });
  assert.equal(on.code, 0, on.out);
  // A live game's genre is the server's answer.
  const filed = await run(["publish", ...FULL], { choices: [choiceOf(asking, { pickable: false, refusal: "genre_not_in_event" })] });
  assert.equal(filed.last.code, "genre_not_in_event", filed.out);
  assert.match(filed.message, /run: opengame details --genre <genre>\. No update is needed\. Then run the same command again\.$/);
  assert.deepEqual(filed.wrote, []);
  // A game from before the event opened is said before anything is published, and never as a full entry list.
  const before = await run(["publish", ...FULL], { choices: [choiceOf(asking, { pickable: false, refusal: "game_before_event" })] });
  assert.equal(before.last.code, "game_before_event", before.out);
  assert.match(before.message, /was uploaded to OpenGame before then\. It takes only new games\. Nothing was published\./);
  assert.deepEqual(before.wrote, []);
  // On Auto the server files it under a stand-in until review answers, so its refusal is not believed yet.
  const auto = await run(["publish", ...FULL], { game: waiting, genre: "auto", choices: [choiceOf(asking, { pickable: false, refusal: "genre_not_in_event" })] });
  assert.equal(auto.code, 0, auto.out);
  // The website may have changed what the file says, so the file alone does not refuse a linked game.
  const edited = await run(["publish", ...FULL], { game: waiting, genre: "puzzle-casual", choices: [choiceOf(asking)] });
  assert.equal(edited.code, 0, edited.out);
});

test("deploy --publish --jam refuses before it uploads anything, and names its own command", async () => {
  const missing = await run(["deploy", "--publish", "--jam", "night", "--theme-ok", "--patch"], { linked: false, genre: "shooter-survival" });
  assert.equal(missing.last.code, "category_required", missing.out);
  assert.match(missing.message, /Run: opengame deploy --publish --patch --jam night --theme-ok --category <key> --subcategory <key>$/);
  assert.deepEqual(missing.wrote, []);
  const genre = await run(["deploy", "--publish", ...FULL], { linked: false, genre: "puzzle-casual" });
  assert.equal(genre.last.code, "genre_not_in_event", genre.out);
  assert.match(genre.message, /in opengame\.json/);
  assert.deepEqual(genre.wrote, []);
  // The call that passes goes on to ask for its upload, which this server does not have.
  const passed = await run(["deploy", "--publish", ...FULL], { linked: false, genre: "shooter-survival" });
  const read = passed.seen.findIndex(item => item.url === "/api/v1/jams/night");
  assert.ok(read >= 0 && passed.seen.length > read + 1, passed.out);
  assert.equal(passed.last.code, "api_unavailable", passed.out);
  const stray = await run(["deploy", "--jam", "night"], { genre: "shooter-survival" });
  assert.equal(stray.last.code, "conflicting_flags");
  assert.match(stray.message, /goes with --publish/);
});

/* The command an event's page prints, from an empty folder to the entry. */
/** `deploy --publish --jam` from an empty folder, against a server whose checks end or never do. */
async function deployed(checks: "ready" | "checking", extra: string[] = [], follow = false) {
  const operation = "77777777-7777-4777-8777-777777777777";
  const op = (state: string) => ({ id: operation, state, gameId: state === "ready" ? gameId : null, releaseId: state === "ready" ? release : null, error: null });
  let origin = "", published = false;
  const api = await fakeApi((req, res, body) => {
    if (replyBootstrap(req, res, token)) return;
    const at = `${req.method} ${req.url}`;
    if (at === "GET /api/v1/jams/night") return reply(res, 200, { apiVersion: "1", event: asking });
    if (at === "GET /api/v1/limits") return reply(res, 200, startupInformation());
    if (req.url === "/storage") { res.end(); return; }
    if (at === "POST /api/v1/deploys") return reply(res, 200, { operation: op("uploading"), upload: { url: `${origin}/storage`, headers: { "content-type": "application/zip", "content-length": String(JSON.parse(body).byteSize), "if-none-match": "*" } } });
    if (at === `PUT /api/v1/operations/${operation}/upload`) return reply(res, 200, { operation: op(checks) });
    if (at === `GET /api/v1/operations/${operation}`) return reply(res, 200, { operation: op(checks) });
    if (at === `GET /api/v1/games/${gameId}`) return reply(res, 200, { game: published ? live : waiting });
    if (req.method === "POST" && req.url!.endsWith("/publish")) { published = true; return reply(res, 200, { submission: live.submission }); }
    if (at === `POST ${eventsPath}/night`) return reply(res, 200, enteredAnswer(true));
  });
  origin = api.origin;
  const root = await tempDir("og-events-deploy-");
  try {
    await writeFile(join(root.dir, "opengame.json"), JSON.stringify(manifest));
    await writeFile(join(root.dir, "index.html"), "<!doctype html><title>Night shift</title>");
    const done = await spawnCli(["deploy", "--publish", ...extra, ...FULL, "--json"], { stdin: "closed", cwd: root.dir, env: cleanEnv({ OPENGAME_API_URL: origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" }) });
    if (!follow) return { done, seen: api.seen, then: null };
    // The checks end, and the command it gave is run as it stands.
    checks = "ready";
    const next = String(events(done.stdout).at(-1)!.next).split(" ").slice(1);
    const then = await spawnCli([...next, "--json"], { stdin: "closed", cwd: root.dir, env: cleanEnv({ OPENGAME_API_URL: origin, OPENGAME_TOKEN: token, NO_PROXY: "127.0.0.1" }) });
    return { done, seen: api.seen, then };
  } finally { await api.close(); await root.remove(); }
}

test("deploy --publish --jam uploads, waits for review, publishes, and enters the event", async () => {
  const { done, seen } = await deployed("ready");
  assert.equal(done.code, 0, done.stdout + done.stderr);
  const wrote = seen.filter(item => item.method === "POST" && item.url.startsWith("/api/v1/")).map(item => item.url.split("/").at(-1));
  assert.deepEqual(wrote.slice(-2), ["publish", "night"], "entered last, once it is live");
  assert.ok(seen.findIndex(item => item.url === "/api/v1/jams/night") < seen.findIndex(item => item.url === "/api/v1/deploys"), "the event was checked before the upload");
  assert.deepEqual(JSON.parse(seen.at(-1)!.body), ANSWERS);
  assert.match(String((events(done.stdout).at(-1)!.data as Record<string, unknown>).message), /published\.[\s\S]*Entered in Night Fest\..*Category: Lantern, Paper\.$/);
});

/* Mutation: leave `next` as opengame status --watch, which follows the checks and enters nothing. Red. */
test("a deploy whose checks outlast the wait says how to go on to the event", async () => {
  const { done, seen, then } = await deployed("checking", ["--timeout", "2"], true);
  const last = events(done.stdout).at(-1)!;
  assert.equal(last.code, "checks_pending", done.stdout + done.stderr);
  assert.equal(last.next, "opengame publish --wait --jam night --theme-ok --category lantern --subcategory paper");
  assert.equal(then!.code, 0, then!.stdout + then!.stderr);
  assert.equal(seen.filter(item => item.method === "POST" && item.url === "/api/v1/deploys").length, 1, "the game was uploaded once");
  assert.deepEqual(JSON.parse(seen.at(-1)!.body), ANSWERS, "and entered");
});

test("a value in a printed command is quoted for the shell it will be run in", () => {
  assert.equal(shellWord("It's $5", "linux"), "'It'\\''s $5'");
  assert.equal(shellWord("two words", "win32"), '"two words"');
  assert.equal(shellWord("It's $5", "win32"), "'It''s $5'", "PowerShell expands $ inside double quotes");
  assert.equal(shellWord("C:\\my games\\", "win32"), '"C:\\my games\\\\"', "a last backslash cannot escape the quote");
});

test("flags that contradict each other are refused before any request", async () => {
  for (const flags of [["--theme-ok"], ["--category", "lantern"], ["--jam", "night", "--no-jam"], ["--jam", "night", "--track", "rpg"], ["--jam", "night", "--unlisted"]]) {
    const refused = await run(["publish", ...flags]);
    assert.equal(refused.code, 2, `${flags.join(" ")}: ${refused.out}`);
    assert.equal(refused.seen.length, 0, flags.join(" "));
  }
  const nothing = await run(["publish", ...FULL], { event: plain });
  assert.equal(nothing.code, 2, nothing.out);
  assert.match(nothing.message, /asks for no category[\s\S]*Run: opengame publish --jam night --theme-ok$/);
});

/* --- after a publish ------------------------------------------------------ */

test("an entry the server refuses says the game is published, why it was not entered, and the command to try", async () => {
  const refused = await run(["publish", ...FULL], { game: waiting, enter: [409, { error: "genre_not_in_event", message: "Night Fest takes these genres: Racing and sports." }] });
  assert.equal(refused.code, 2, refused.out);
  assert.equal(refused.last.code, "genre_not_in_event");
  assert.match(refused.message, /^SUB-1455: published\..*It was not entered in Night Fest: Night Fest takes these genres/);
  assert.equal(refused.last.next, "opengame jam enter --game paperboat1 --jam night --theme-ok --category lantern --subcategory paper");
});

test("with no --jam and nobody to ask, nothing is entered and a notice names the event; --no-jam skips it", async () => {
  const told = await run(["publish"], { choices: [choiceOf(asking)] });
  assert.equal(told.code, 0, told.out);
  const notice = String(told.all.find(item => item.code === "event_not_entered")?.message);
  assert.match(notice, /^Night Fest is open until 1 Feb(?: 2027)?, 9:00am PT\. Paper Boat Rapids was not entered\./);
  assert.match(notice, /opengame jam enter --game paperboat1 --jam night --theme-ok --category <key> --subcategory <key>/);
  assert.match(notice, /To publish without this notice: --no-jam$/);
  assert.deepEqual(told.wrote, []);
  const quiet = await run(["publish", "--no-jam"], { choices: [choiceOf(asking)] });
  assert.equal(quiet.all.find(item => item.code === "event_not_entered"), undefined);
  assert.equal(quiet.seen.some(item => item.url === eventsPath), false);
});

/* --- a game that is already live ------------------------------------------ */

test("jam enter enters a live game without a deploy, and refuses what is missing or not live", async () => {
  const done = await run(["jam", "enter", ...FULL]);
  assert.equal(done.code, 0, done.out);
  assert.deepEqual(done.wrote, [`POST ${eventsPath}/night`]);
  assert.deepEqual(done.sent, [ANSWERS]);
  const missing = await run(["jam", "enter", "--jam", "night", "--game", gameId]);
  assert.match(missing.message, new RegExp(`Nothing changed\\.\\nRun: opengame jam enter --game ${gameId} --jam night --theme-ok --category <key> --subcategory <key>$`));
  assert.deepEqual(missing.wrote, []);
  const unnamed = await run(["jam", "enter"]);
  assert.equal(unnamed.code, 2);
  assert.equal(unnamed.seen.length, 0);
  const early = await run(["jam", "enter", "--jam", "night"], { game: waiting });
  assert.equal(early.last.code, "game_not_live", early.out);
  assert.deepEqual(early.wrote, []);
});

test("jam enter on a game already in the event changes its category, and owes nothing else", async () => {
  const standing = [choiceOf(asking, { enteredEntryId: "e1", pickable: false, entriesUsed: 2, entriesLeft: 0 })];
  const full = { ...asking, entriesUsed: 2, entriesLeft: 0 };
  const moved = await run(["jam", "enter", "--jam", "night", "--category", "torch", "--subcategory", "oil"], { event: full, choices: standing });
  assert.equal(moved.code, 0, moved.out);
  assert.deepEqual(moved.sent, [{ themeConfirmed: false, category: "torch", subcategory: "oil" }]);
  assert.match(moved.message, /^Paper Boat Rapids is entered in Night Fest under Torch, Oil now\./);
  const half = await run(["jam", "enter", "--jam", "night", "--category", "torch"], { event: full, choices: standing });
  assert.equal(half.last.code, "category_required", half.out);
  assert.deepEqual(half.wrote, []);
});

test("jam withdraw --jam asks for --yes, then withdraws from that event; without --jam it is the jam's own route", async () => {
  const ask = await run(["jam", "withdraw", "--jam", "night"]);
  assert.equal(ask.last.code, "confirmation_required", ask.out);
  assert.equal(ask.last.next, "opengame jam withdraw --jam night --yes");
  assert.deepEqual(ask.wrote, []);
  const done = await run(["jam", "withdraw", "--jam", "night", "--yes"]);
  assert.equal(done.code, 0, done.out);
  assert.deepEqual(done.wrote, [`DELETE ${eventsPath}/night`]);
  const old = await run(["jam", "withdraw", "--yes"]);
  assert.equal(old.wrote.length, 1);
  assert.doesNotMatch(old.wrote[0]!, /\/events\//);
});

/* Greptile on the public mirror, 28 Dec 2026: both of these used to publish the game and only then
   say it could not be entered. Mutation: drop either refusal from checkEntry. Red. */
test("a kind the event does not take, and an account it does not take, are refused before publishing", async () => {
  for (const [refusal, code, said] of [["kind_not_in_jam", "kind_not_in_jam", /Night Fest takes games and worlds\./], ["barred", "team_not_in_jam", /Team and admin accounts cannot enter Night Fest\./]] as const) {
    const refused = await run(["publish", ...FULL], { game: waiting, choices: [choiceOf(asking, { pickable: false, refusal })] });
    assert.equal(refused.last.code, code, refused.out);
    assert.match(refused.message, said);
    assert.match(refused.message, /Nothing was published\./);
    assert.deepEqual(refused.wrote, []);
  }
  // The game as it stands is in the event already: an update keeps its entry whatever the list says.
  const standing = await run(["publish", ...FULL], { game: waiting, choices: [choiceOf(asking, { pickable: false, refusal: "kind_not_in_jam", enteredEntryId: "e1" })] });
  assert.equal(standing.code, 0, standing.out);
});

test("a subcategory under none of the event's categories is refused by name, with no category given", async () => {
  const refused = await run(["publish", "--jam", "night", "--theme-ok", "--subcategory", "velvet"], { game: waiting });
  assert.equal(refused.last.code, "category_required", refused.out);
  assert.match(refused.message, /--subcategory velvet is not one Night Fest lists\./);
  assert.match(refused.message, TREE);
  assert.deepEqual(refused.wrote, []);
});

/* Greptile on the public mirror, 29 Dec 2026: the next command a waiting publish gave named no event,
   so running it published the game and entered nothing. Mutation: drop withEntry. Red. */
test("a publish that has to be run again keeps the game, the event and every answer in the command it gives", async () => {
  const inReview = { ...waiting, submission: { ...waiting.submission!, state: "review" as const } };
  const held = await run(["publish", "--game", gameId, "--title", "Paper Boat", ...FULL], { game: inReview, linked: false });
  assert.equal(held.last.code, "review_pending", held.out);
  assert.equal(held.last.next, `opengame publish --game ${gameId} --title 'Paper Boat' --wait --jam night --theme-ok --category lantern --subcategory paper`);
  assert.doesNotMatch(held.message, /Run opengame publish --wait/, "the advice without the event is gone, not beside it");
  assert.match(held.message, /It is not entered in Night Fest yet\. To publish it and enter it: opengame publish /);
  assert.deepEqual(held.sent, []);
  const plainly = await run(["publish", "--no-jam"], { game: inReview });
  assert.equal(plainly.last.next, "opengame publish --wait", "a publish with no event says what it always said");
});

/* Mutation: say "It was not entered" for every failure. Red. */
test("an entry nobody can be sure of is never called refused, and the command to make sure is given", async () => {
  for (const [answer, code] of [[[502, { error: "bad_gateway" }], null], [[200, { apiVersion: "1", entered: "yes" }], "invalid_response"]] as const) {
    const done = await run(["publish", ...FULL], { game: waiting, enter: [answer[0], answer[1]] });
    assert.notEqual(done.code, 0, done.out);
    if (code) assert.equal(done.last.code, code);
    assert.match(done.message, /SUB-1455: published\./, "the publish is said first");
    assert.doesNotMatch(done.message, /was not entered/);
    assert.match(done.message, code ? /was entered in Night Fest, but the answer could not be read/ : /did not say whether it was entered in Night Fest[\s\S]*opengame jam enter --game paperboat1 --jam night --theme-ok --category lantern --subcategory paper/);
  }
});

/* An adversarial review of the whole feature, 29 Dec 2026, found each of these on the built CLI.
   Every test names what used to happen; undoing its fix turns it red. */
const wrongGenre = [choiceOf(asking, { pickable: false, refusal: "genre_not_in_event" as const })];

test("a waiting release filed under another genre is never published on the strength of an edited file", async () => {
  const edited = await run(["publish", ...FULL], { game: waiting, genre: "racing-sports", choices: wrongGenre });
  assert.equal(edited.last.code, "genre_not_in_event", edited.out);
  assert.match(edited.message, /To publish it as Racing & sports, run: opengame publish --genre racing-sports --jam night --theme-ok --category lantern --subcategory paper$/);
  assert.deepEqual(edited.wrote, []);
  const named = await run(["publish", ...FULL, "--genre", "racing-sports"], { game: waiting, genre: "racing-sports", choices: wrongGenre });
  assert.equal(named.code, 0, named.out);
});

test("an unlisted game is refused before it is published, and never told to go public by itself", async () => {
  const hidden = await run(["publish", ...FULL], { game: waiting, listing: "unlisted" });
  assert.equal(hidden.last.code, "unlisted_not_in_jam", hidden.out);
  assert.equal(hidden.last.next, `opengame listing --game ${gameId}`, "next only looks; making it public is the creator's");
  assert.deepEqual(hidden.wrote, []);
  assert.equal((await run(["publish", ...FULL], { game: waiting, listing: "public" })).code, 0);
});

test("an update of a live game on Auto is refused before the upload when its live genre is not taken", async () => {
  const update = await run(["deploy", "--publish", ...FULL], { genre: "auto", choices: wrongGenre });
  assert.equal(update.last.code, "genre_not_in_event", update.out);
  assert.deepEqual(update.wrote, []);
});

test("jam enter on a game that is not live names that game in the command it gives", async () => {
  const early = await run(["jam", "enter", "--game", gameId, ...FULL], { game: waiting, linked: false });
  assert.equal(early.last.code, "game_not_live", early.out);
  assert.match(early.message, new RegExp(`opengame publish --game ${gameId} --jam night`));
  assert.equal(early.last.next, "opengame games");
});

test("a server that cannot say whether the game may enter stops the command before it publishes", async () => {
  const down = await run(["publish", ...FULL], { game: waiting, choicesAnswer: [503, { error: "temporarily_unavailable", message: "Try again." }] });
  assert.equal(down.code, 5, down.out);
  assert.deepEqual(down.wrote, []);
  const older = await run(["publish", ...FULL], { game: waiting, choicesAnswer: [403, { error: "forbidden", message: "No." }] });
  assert.equal(older.code, 0, "a token that may not ask still publishes, and the server decides");
});

test("a game already entered goes on updating after the close and through a pause, with its category as it was", async () => {
  const closed = { ...asking, phase: "judging" as const, acceptingEntries: false };
  const after = await run(["publish", ...FULL], { event: closed, game: waiting, choices: [choiceOf(closed, { enteredEntryId: "e1", pickable: false, graceUntil: "2027-02-02T17:00:00.000Z" })] });
  assert.equal(after.code, 0, after.out);
  assert.deepEqual(after.sent, [{ themeConfirmed: true }], "no category is sent once entries have closed");
  assert.ok(after.all.some(item => item.code === "category_settled"));
  const paused = { ...asking, acceptingEntries: false };
  assert.equal((await run(["publish", ...FULL], { event: paused, game: waiting, choices: [choiceOf(paused, { enteredEntryId: "e1", pickable: false })] })).code, 0);
});

test("a refusal about an entry that stands says it stands", async () => {
  const limited = await run(["publish", ...FULL], { game: waiting, choices: [choiceOf(asking, { enteredEntryId: "e1", pickable: false })], enter: [429, { error: "rate_limited", message: "Too many requests." }] });
  assert.match(limited.message, /It is still entered in Night Fest, as it was:/);
  assert.doesNotMatch(limited.message, /not entered/);
});

test("a banner that cannot be saved does not cost the entry", async () => {
  for (const status of [409, 503]) {
    const done = await run(["publish", ...FULL, "--banner-style", "classic"], { details: [status, { error: status === 409 ? "conflict" : "temporarily_unavailable", message: "Not now." }] });
    assert.notEqual(done.code, 0, done.out);
    assert.deepEqual(done.sent, [ANSWERS], "entered all the same");
    assert.ok(done.all.some(item => item.code === "event_entered"), done.out);
    assert.match(done.message, /The banner style was not saved/);
    assert.doesNotMatch(done.message, /not entered/);
    assert.match(String(done.last.next), /^opengame details --game /);
  }
});

test("a failure the server says never to retry is not offered as one to retry", async () => {
  const fatal = await run(["publish", ...FULL], { game: waiting, enter: [500, { error: "internal_error", retry: "never", requestId: "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f" }] });
  assert.equal(fatal.last.retry, "never", fatal.out);
  assert.equal(fatal.last.next, "opengame jams night");
});

test("a jam that keeps its own form still answers it in --json, and a form that fails is an error", async () => {
  const jam = { ...plain, kind: "jam" as const };
  assert.equal((await run(["jams", "night"], { event: jam })).code, 0, "no form is no error");
  const failed = await run(["jams", "night"], { event: jam, form: [503, { error: "temporarily_unavailable", message: "Try again." }] });
  assert.equal(failed.code, 5, failed.out);
  const row = { slug: "night", name: "Night", state: "open", acceptingEntries: true, startsAt: null, endsAt: null, rulesUrl: "https://opengame.io/rules", tracks: [] };
  const form = { formVersion: 1, jam: { ...row, entriesPerCreator: 3, termsVersion: "2026-09-27" }, track: { flag: "--track", label: "Genre track", options: [{ value: "rpg", label: "RPG" }] },
    models: { flag: "--models", label: "Models used", min: 1, options: [{ value: "claude", label: "Claude", provider: "Anthropic" }] },
    sponsors: { flag: "--sponsor", label: "Sponsor tracks", options: [] }, evidence: { flagPrefix: "--evidence-", label: "What it did" } };
  const whole = await run(["jams", "night"], { event: jam, form: [200, { form }] });
  assert.equal(((whole.last.data as Record<string, unknown>).form as typeof form).track.flag, "--track", whole.out);
  assert.ok((whole.last.data as Record<string, unknown>).event);
});

/* A review of the fixes above, 29 Dec 2026. */
test("a returned release and a release that is not the newest both keep the event in what to run next", async () => {
  const returned = { ...waiting, submission: { ...waiting.submission!, state: "returned" as const } };
  const back = await run(["publish", ...FULL], { game: returned });
  assert.equal(back.last.code, "release_returned", back.out);
  assert.equal(back.last.next, "opengame deploy --publish --jam night --theme-ok --category lantern --subcategory paper");
});

test("a genre corrected by a deploy still being checked is not refused for the release before it", async () => {
  const checking = { ...waiting, latestOperation: { id: "77777777-7777-4777-8777-777777777777", state: "checking", releaseId: null, createdAt: "2027-01-05T00:00:00.000Z" } } as unknown as typeof waiting;
  const held = await run(["publish", ...FULL], { game: checking, genre: "racing-sports", choices: wrongGenre });
  assert.notEqual(held.last.code, "genre_not_in_event", held.out);
  const elsewhere = await run(["publish", "--game", gameId, ...FULL], { game: waiting, linked: false, choices: wrongGenre });
  assert.equal(elsewhere.last.code, "genre_not_in_event", elsewhere.out);
  assert.match(elsewhere.message, /If that is wrong, run: opengame publish --game .* --genre <genre> --jam night/);
  assert.deepEqual(elsewhere.wrote, []);
});

test("a team account still reads a jam whose form it may not", async () => {
  const seen = await run(["jams", "night"], { event: { ...plain, kind: "jam" }, form: [403, { error: "team_not_in_jam", message: "Team and admin accounts never enter a jam." }] });
  assert.equal(seen.code, 0, seen.out);
});

test("jam enter asked to change a category after the close is refused, where a publish only says so", async () => {
  const closed = { ...asking, phase: "judging" as const, acceptingEntries: false };
  const late = await run(["jam", "enter", "--jam", "night", "--category", "torch", "--subcategory", "oil"], { event: closed, choices: [choiceOf(closed, { enteredEntryId: "e1", pickable: false, graceUntil: "2027-02-02T17:00:00.000Z" })] });
  assert.equal(late.last.code, "event_not_open", late.out);
  assert.match(late.message, /Nothing changed\./);
  assert.deepEqual(late.sent, []);
});
