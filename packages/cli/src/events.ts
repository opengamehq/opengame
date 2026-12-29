import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { EXIT, dollars, errorSentence, eventApiPath, eventSummarySchema, eventWhen, gameEventChoicesSchema, gameEventEntryApiPath, gameEventEntrySchema, gameEventsApiPath,
  type EventCategoryQuestion, type EventSummary, type EventTeaser, type GameEventChoice, type GameEventEntry } from "@opengame/protocol";
import { genreLabel } from "@opengame/shared";
import { eventKindRefusal, eventKindsPhrase } from "@opengame/shared/game-kinds";
import { folderArgument, withoutBom } from "./files";
import { readGame } from "./games";
import { Api, ApiError } from "./http";
import { provisionalFields } from "./init";
import { readListing } from "./listing";
import { CliError, Output, agentMode, terminalText } from "./output";
import { choose, type PromptOption } from "./prompt";

type Flags = Record<string, string | boolean>;

/**
 * Jams and fests in the terminal: the list and one event, entering with
 * `--jam <key> --theme-ok --category <key> --subcategory <key>`, and the question after a
 * publish that named none.
 *
 * A game goes to the marketplace first, always. Entering an event is a second step on a live
 * game, through the server's one rule for it (`POST /api/v1/games/{id}/events/{key}`), so a
 * refusal there never takes the game back. Everything this can tell beforehand is checked before
 * anything is published, because an entry refused after a review costs the creator the review.
 *
 * A person at a terminal is asked for what they left out, and every question opens on the answer
 * that enters nothing. With nobody to ask, nothing is entered without the flags.
 *
 * Nothing here knows any event: every name, theme, genre, category and date is the server's.
 */

const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const count = (n: number) => words[n] ?? String(n);
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;
const capital = (text: string) => `${text[0]!.toUpperCase()}${text.slice(1)}`;
const names = (list: readonly { name: string }[]) => list.map(item => terminalText(item.name)).join(", ");
/** Whether somebody is there to answer a question. */
const personHere = (output: Output) => !output.json && !agentMode() && Boolean(process.stdin.isTTY);

/** "Title: brief", the theme in its own words, as the question, the notice and the refusal print it. */
export const themeText = (theme: { title: string; brief: string }) => theme.brief
  ? `${terminalText(theme.title).replace(/[\s.:]+$/, "")}: ${terminalText(theme.brief)}` : terminalText(theme.title);

/** "$900: two places and one $100 award", or what the event shows of it. */
export function prizeLine(event: Pick<EventSummary, "prizePoolCents" | "prizes" | "awards">): string | null {
  if (event.prizePoolCents === null) return null;
  const parts: string[] = [];
  if (event.prizes?.length) parts.push(plural(event.prizes.length, "place", "places"));
  const awards = event.awards ?? [];
  if (awards.length) {
    const same = awards.every(award => award.prizeCents === awards[0]!.prizeCents);
    parts.push(same ? `${count(awards.length)} ${dollars(awards[0]!.prizeCents)} ${awards.length === 1 ? "award" : "awards"}` : plural(awards.length, "award", "awards"));
  }
  return parts.length ? `${dollars(event.prizePoolCents)}: ${parts.join(" and ")}` : dollars(event.prizePoolCents);
}

/** Where an event stands, in its pages' words: "Open until 1 Feb, 9:00am PT". */
export function eventWindow(event: Pick<EventSummary, "phase" | "endsAt">): string {
  if (event.phase === "open") return `Open until ${eventWhen(event.endsAt)}`;
  return event.phase === "judging" ? "Being judged" : "Winners announced";
}

/* ---------------------------------------------------------------------------
 * opengame jams
 * ------------------------------------------------------------------------- */

const row = (label: string, value: string) => `  ${label.padEnd(16)}${value}`;

/** `opengame jams`: open events first, then the ones about to start, then the rest. */
export function eventListLines(events: EventSummary[], teasers: EventTeaser[]): string[] {
  if (!events.length && !teasers.length) return ["No jam or fest is running right now. Publishing goes to the marketplace: opengame deploy --publish."];
  const block = (event: EventSummary) => {
    const open = event.phase === "open";
    const lines = [`${terminalText(event.name)} (${event.key})  ${eventWindow(event)}`, row("Kind", event.kind)];
    if (event.theme) lines.push(row("Theme", `${terminalText(event.theme.title)}${event.requiresThemeConfirmation && open ? ". --theme-ok to enter" : ""}`));
    if (event.genres) lines.push(row("Genres", names(event.genres)));
    if (event.category && open) lines.push(row("Asks for", `${terminalText(event.category.label)} and ${terminalText(event.category.subLabel)}. opengame jams ${event.key} lists them`));
    const prizes = prizeLine(event);
    if (prizes) lines.push(row("Prizes", prizes));
    if (event.winnersBy && event.phase !== "announced") lines.push(row("Winners by", eventWhen(event.winnersBy, { time: false })));
    if (open && event.entriesUsed !== null && event.entriesPerCreator !== null) lines.push(row("Your entries", `${event.entriesUsed} of ${event.entriesPerCreator} used`));
    if (event.rulesUrl) lines.push(row("Rules", event.rulesUrl));
    return lines;
  };
  const blocks = [
    ...events.filter(event => event.phase === "open").map(block),
    ...teasers.map(teaser => [`${terminalText(teaser.name)}  Opens ${eventWhen(teaser.startsAt)}`]),
    ...events.filter(event => event.phase !== "open").map(block),
  ];
  return blocks.flatMap((lines, index) => index ? ["", ...lines] : lines);
}

/** The event's categories with the choices inside each, by the key each flag takes. */
export function categoryLines(asked: EventCategoryQuestion): string[] {
  const width = Math.max(...asked.options.flatMap(option => [option.key.length, ...option.options.map(inside => inside.key.length + 2)])) + 2;
  return [
    `${terminalText(asked.label)} (--category), then ${terminalText(asked.subLabel)} (--subcategory)`,
    ...asked.options.flatMap(option => [`  ${option.key.padEnd(width)}${terminalText(option.name)}`, ...option.options.map(inside => `    ${inside.key.padEnd(width - 2)}${terminalText(inside.name)}`)]),
  ];
}

/** `opengame jams <key>`: one event in full, and what this account can do next. */
export function eventLines(event: EventSummary): string[] {
  const lines = [`${terminalText(event.name)}  ${eventWindow(event)}.${event.rulesUrl ? ` Rules: ${event.rulesUrl}` : ""}`];
  if (event.theme) {
    lines.push("", event.requiresThemeConfirmation ? "Theme (confirm with --theme-ok)" : "Theme", `  ${terminalText(event.theme.title)}`);
    if (event.theme.brief) lines.push(`  ${terminalText(event.theme.brief)}`);
  }
  if (event.genres) {
    const width = Math.max(...event.genres.map(genre => genre.key.length)) + 2;
    lines.push("", "Genres it takes (\"genre\" in opengame.json, or --genre)", ...event.genres.map(genre => `  ${genre.key.padEnd(width)}${terminalText(genre.name)}`));
  }
  if (event.category) lines.push("", ...categoryLines(event.category));
  for (const [kind, title] of [["theme", "Genre tracks"], ["sponsor", "Sponsor tracks"]] as const) {
    const tracks = event.tracks.filter(track => track.kind === kind);
    if (tracks.length) lines.push("", title, `  ${tracks.map(track => terminalText(track.key)).join(", ")}`);
  }
  if (event.prizePoolCents !== null) {
    lines.push("", "Prizes", event.prizes?.length ? `  ${event.prizes.map(place => `${terminalText(place.label)} ${dollars(place.amountCents)}`).join("   ")}` : `  ${dollars(event.prizePoolCents)}`);
    const width = Math.max(0, ...(event.awards ?? []).map(award => terminalText(award.name).length)) + 4;
    for (const award of event.awards ?? []) lines.push(`  ${terminalText(award.name).padEnd(width)}${dollars(award.prizeCents).padEnd(7)}${award.blurb ? terminalText(award.blurb) : ""}`.trimEnd());
    const tail = [event.prizesPerPerson === 1 ? "One prize per person." : null, event.winnersBy ? `Winners by ${eventWhen(event.winnersBy, { time: false })}.` : null].filter(Boolean);
    if (tail.length) lines.push(`  ${tail.join(" ")}`);
  }
  if (event.entriesPerCreator !== null) {
    lines.push("", "Entries", `  ${event.entriesPerCreator} per person. Takes ${eventKindsPhrase(event.entryKinds)}.`);
    if (event.entriesUsed !== null) {
      const titles = event.entered.map(game => terminalText(game.title));
      lines.push(`  Yours: ${event.entriesUsed} of ${event.entriesPerCreator} used${titles.length ? ` (${titles.join(", ")})` : ""}`);
    }
  }
  if (event.acceptingEntries) {
    const flags = entryFlags(event, {});
    if (event.entriesLeft === 0) lines.push("", "To enter another game, first withdraw one:", `  opengame jam withdraw --jam ${event.key} --game <id>`);
    else lines.push("", "To enter a game as you publish it:", `  opengame deploy --publish ${flags}`, "To enter one that is already live:", `  opengame jam enter ${flags}`);
  }
  return lines;
}

/** Reads one event by anything `--jam` takes, as the server resolves it. */
export async function readEvent(api: Api, token: string, key: string): Promise<EventSummary> {
  let raw: Record<string, unknown>;
  try { raw = await api.json(eventApiPath(key), { token }); }
  catch (error) {
    if (error instanceof ApiError && error.code === "event_not_found") {
      throw new CliError("event_not_found", `There is no open jam or fest called ${terminalText(key)}. Run opengame jams to see the ones that are.`, EXIT.input, { next: "opengame jams" });
    }
    if (error instanceof ApiError && error.code === "api_unavailable") {
      throw new CliError("events_unavailable", "This OpenGame server cannot enter a game in a jam or fest from the CLI yet. Enter it on the game's page.", 5, { retry: "after-fix" });
    }
    throw error;
  }
  const parsed = eventSummarySchema.safeParse(raw.event);
  if (!parsed.success) throw new CliError("invalid_response", "The event could not be read. Run opengame upgrade, then try again.", 5);
  return parsed.data;
}

/* ---------------------------------------------------------------------------
 * The flags
 * ------------------------------------------------------------------------- */

/** What the command line said about the event to enter. */
export interface EventWish { key: string; themeOk: boolean; category?: string; subcategory?: string }
/** What the server is sent, once every answer it needs is there. */
interface EntryAnswers { themeConfirmed: boolean; category?: string; subcategory?: string }

export const EVENT_FLAGS = ["jam", "theme-ok", "category", "subcategory"] as const;

/** The event flags, read before anything is sent, so a contradiction costs nothing. */
export function eventFlag(flags: Flags): EventWish | null {
  const lone = (["theme-ok", "category", "subcategory"] as const).find(name => flags[name] !== undefined);
  if (flags.jam === undefined) {
    if (lone) throw new CliError("invalid_flag", `--${lone} answers the event named with --jam. Add --jam <key>, from opengame jams.`, EXIT.input, { next: "opengame jams" });
    return null;
  }
  if (typeof flags.jam !== "string" || !flags.jam.trim()) throw new CliError("invalid_flag", "Name the event with --jam, as opengame jams lists it.", EXIT.input, { next: "opengame jams" });
  if (flags["no-jam"]) throw new CliError("conflicting_flags", "Use --jam to enter an event or --no-jam to publish without entering one, not both.", EXIT.input);
  const old = ["track", "models", "sponsor", "sponsor-email", "sponsor-post"].find(name => flags[name] !== undefined);
  if (old) throw new CliError("conflicting_flags", `Use --jam to enter an event, or --${old} for Game Jam #1's own form, not both.`, EXIT.input);
  const said = (name: "category" | "subcategory") => typeof flags[name] === "string" ? { [name]: (flags[name] as string).trim().toLowerCase() } : {};
  return { key: flags.jam.trim().toLowerCase(), themeOk: Boolean(flags["theme-ok"]), ...said("category"), ...said("subcategory") };
}

/**
 * `--jam <key>` and the answers it needs, with `<key>` where only the creator can say. `theme` false
 * leaves `--theme-ok` out: a command somebody may run as it stands never carries a word the
 * creator has not given.
 */
function entryFlags(event: EventSummary, answers: { category?: string; subcategory?: string }, theme = true): string {
  return [`--jam ${event.key}`, ...(event.requiresThemeConfirmation && theme ? ["--theme-ok"] : []),
    ...(event.category ? [`--category ${answers.category ?? "<key>"}`, `--subcategory ${answers.subcategory ?? "<key>"}`] : [])].join(" ");
}

/** The event's flags as this entry was answered. A game already in the event may have been asked
 * for nothing, and then the event's key alone is the whole answer. */
const answeredFlags = ({ event, answers }: ReadyEntry): string => [`--jam ${event.key}`, ...(event.requiresThemeConfirmation && answers.themeConfirmed ? ["--theme-ok"] : []),
  ...(answers.category && answers.subcategory ? [`--category ${answers.category} --subcategory ${answers.subcategory}`] : [])].join(" ");

/** Errors of a step that runs once the game is live, such as its banner's. The publish and the entry
 * are both done by then (publishGame's `enter`), so there is nothing to run again for either. */
export const afterTheGameIsLive = new WeakSet<object>();

/**
 * A publish that stopped to be run again later, said with the entry still in it. The publish
 * names its own next command, which knows of no event, so running that published the game and
 * entered nothing (Greptile on the public mirror, 29 Dec 2026). `commands` are the ones to go on with,
 * without their event flags. Any other error is given back as it was.
 */
export function withEntry(error: unknown, ready: ReadyEntry | null, commands: { again: string; newest?: string; redeploy: string }): unknown {
  if (!ready || !(error instanceof CliError) || afterTheGameIsLive.has(error)) return error;
  /* What moves each refusal on: the same publish later, the newest release in place of the one
     --release named, or a fixed build of a game review returned. */
  const command = error.code === "release_returned" ? commands.redeploy
    : error.code === "release_not_waiting" && error.next === "opengame publish" ? commands.newest ?? commands.again
    : error.retry === "later" ? commands.again : null;
  if (command === null) return error;
  const again = entryCommand(command, ready), name = terminalText(ready.event.name);
  // Its own advice is the same command without the event, so it is replaced and not said twice.
  const said = error.message.replace(/ Run opengame publish --wait to publish it the moment it passes(?: review)?\./, "").replace(/ Run opengame publish without --release to publish that one\./, "");
  return new CliError(error.code, `${said}${said.includes("\n") ? "\n" : " "}${ready.entered ? `To keep it in ${name} with these answers` : `It is not entered in ${name} yet. To publish it and enter it`}${command === commands.redeploy ? ", once it is fixed" : ""}: ${again}`, error.exitCode,
    { ...(error.retry ? { retry: error.retry } : {}), next: again, ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
      ...(error.finding ? { finding: error.finding } : {}), ...(error.details ? { details: error.details } : {}) });
}

export const shellWord = (value: string, platform: NodeJS.Platform = process.platform) => /^[A-Za-z0-9._/@:=,+-]+$/.test(value) ? value
  /* files.ts's rule for a Windows folder: PowerShell expands $ and ` inside double quotes, and ends
     the string at a double quote, so a value with one of those takes single quotes. A backslash at
     the end would escape the closing quote. */
  : platform === "win32" ? /[$`"]/.test(value) ? `'${value.replace(/'/g, "''")}'` : `"${value.replace(/\\+$/, "$&$&")}"` : `'${value.replace(/'/g, "'\\''")}'`;

/** The command somebody ran, without its event and output flags, so a refusal can print the one
 * to run next with everything else they had already said still in it. */
export function sameCommand(command: string, root: string | null, flags: Flags): string {
  const folder = root === null ? "." : folderArgument(root);
  const left = new Set<string>([...EVENT_FLAGS, "no-jam", "json", "jsonl", "human"]);
  return [command, ...(folder === "." ? [] : [folder]), ...Object.entries(flags).filter(([name]) => !left.has(name)).map(([name, value]) =>
    typeof value !== "string" ? `--${name}` : `--${name}${value.startsWith("-") ? "=" : " "}${shellWord(value)}`)].join(" ");
}

/* ---------------------------------------------------------------------------
 * Before anything is published
 * ------------------------------------------------------------------------- */

/** What the CLI knows of the genre a game is filed under. `sure` is one nothing on the website can
 * have changed: a flag, or a folder with no game yet. `release` is what the file says beside a
 * release already uploaded, which keeps the genre it was deployed with until a publish names
 * another; null when the folder here is not that game's. `auto` leaves it to review. */
export type KnownGenre = { slug: string; from: "flag" | "file"; sure: boolean } | { slug: string | null; from: "release"; sure: false } | "auto" | "live" | null;

/** The genre this folder's opengame.json gives, `auto` when review chooses it (a value an older
 * init guessed included), or null when the file says nothing readable. */
export async function folderGenre(root: string): Promise<string | null> {
  try {
    const manifest = JSON.parse(withoutBom(await readFile(join(root, "opengame.json"), "utf8"))) as { genre?: unknown };
    if (typeof manifest.genre !== "string" || !manifest.genre.trim() || (await provisionalFields(root, manifest)).includes("genre")) return "auto";
    return manifest.genre.trim().toLowerCase();
  } catch { return null; }
}

/** The kind this folder's opengame.json states, or null when it states none. */
export async function folderKind(root: string): Promise<string | null> {
  try {
    const { kind } = JSON.parse(withoutBom(await readFile(join(root, "opengame.json"), "utf8"))) as { kind?: unknown };
    return typeof kind === "string" && kind.trim() ? kind.trim().toLowerCase() : null;
  } catch { return null; }
}

/** The game's title for a sentence, or "This game" when the token may enter games but not read them. */
export const gameTitle = (api: Api, token: string, gameId: string): Promise<string> => readGame(api, token, gameId).then(game => terminalText(game.title), () => "This game");

/** What this game could go into now, as the server says it, or null from one that does not say: an
 * older server, or a token that may not ask. Before a publish (`must`), a server that could not
 * answer just now stops the command, because going on would publish the game and only then learn
 * that the event refuses it. */
async function choicesFor(api: Api, token: string, gameId: string, must = false): Promise<GameEventChoice[] | null> {
  let raw: Record<string, unknown>;
  try { raw = await api.json(gameEventsApiPath(gameId), { token }); }
  catch (error) {
    if (must && error instanceof CliError && (!(error instanceof ApiError) || error.status >= 500 || error.status === 429)) throw error;
    return null;
  }
  return gameEventChoicesSchema.safeParse(raw).data?.choices ?? null;
}

/** Whether the game is unlisted, which no event takes. False when the server or the token will not
 * say; a server that could not answer just now stops the command, as above. */
async function isUnlisted(api: Api, token: string, gameId: string): Promise<boolean> {
  try { return (await readListing(api, token, gameId)).listing === "unlisted"; }
  catch (error) {
    if (error instanceof CliError && (error.code === "network" || (error instanceof ApiError && (error.status >= 500 || error.status === 429)))) throw error;
    return false;
  }
}

export interface EntryCheck {
  wish: EventWish;
  /** The game, when it exists already. A first deploy has none. */
  gameId: string | null;
  /** Its title, or "this game". */
  title: string;
  genre: KnownGenre;
  /** The kind a deploy is about to make it, when its file says. Without one the server's answer for
   * the game as it stands is the one that counts. */
  kind?: string | null;
  /** The command being run, from `sameCommand`. */
  command: string;
  /** What did not happen, said by every refusal. */
  nothing: "Nothing was published." | "Nothing changed.";
  /** False when the command enters a game without publishing it, and the game is not live. */
  live?: boolean;
}

/** An event the game may enter, with every answer it asks for. */
export interface ReadyEntry { event: EventSummary; answers: EntryAnswers; entered: boolean }

/**
 * The checks `--jam` can make before a publish: the event takes entries, this account and game may
 * go in, the theme is confirmed, and both category answers are on the event's list. The server
 * checks all of it again when it enters the game, and is the one that decides.
 *
 * A game that already stands in the event owes no answer: an update published with the same flags
 * keeps its entry, and one that names a category changes it.
 */
export async function checkEntry(api: Api, token: string, check: EntryCheck, output: Output): Promise<ReadyEntry> {
  const { wish, nothing } = check;
  const event = await readEvent(api, token, wish.key);
  const name = terminalText(event.name);
  const choice = check.gameId === null ? null : (await choicesFor(api, token, check.gameId, true))?.find(item => item.event.key === event.key) ?? null;
  const entered = choice ? choice.enteredEntryId !== null : event.entered.some(game => game.gameId === check.gameId);
  const refuse = (code: string, message: string, exit: number = EXIT.input) => new CliError(code, `${message} ${nothing}`, exit, { next: "opengame jams" });

  if (check.live === false && !entered) {
    throw new CliError("game_not_live", `${check.title} is not live yet, and only a live game can be entered this way. ${nothing} To publish it and enter it together, run opengame publish --game ${check.gameId} --jam ${event.key} with the same answers.`, EXIT.input, { next: "opengame games" });
  }
  /* A game already in the event keeps its place whatever the event does next, so an update of it is
     never held for a close or a pause. Once entries have closed its category is settled too, and
     the server refuses another, so the one in the flags is left out and said. */
  if (entered && event.phase !== "open") {
    // Changing it is all that `jam enter` was asked to do, so there it is a refusal.
    if (nothing === "Nothing changed." && (wish.category !== undefined || wish.subcategory !== undefined)) throw refuse("event_not_open", `Entries to ${name} have closed, so this game stays under the category it was entered with.`);
    if (wish.category !== undefined || wish.subcategory !== undefined) output.emit({ type: "notice", code: "category_settled", message: `Entries to ${name} have closed, so this game stays under the category it was entered with.` });
    return { event, answers: { themeConfirmed: wish.themeOk }, entered };
  }
  // A closed event can still take a build that reached OpenGame before the close (`graceUntil`).
  if (!entered && !event.acceptingEntries && !(choice?.graceUntil && choice.pickable)) {
    if (event.phase !== "open") throw refuse("event_not_open", `${name} is not taking entries: ${event.phase === "judging" ? "it is being judged" : "its winners are announced"}.`);
    if (event.entriesUsed === null) throw refuse("team_not_in_jam", `Team and admin accounts cannot enter ${name}.`);
    throw refuse("entries_paused", `Entries to ${name} are paused for now. Try again later.`, EXIT.server);
  }
  // Before the limit, as the server asks it: withdrawing another game would not let this one in.
  if (!entered && choice?.refusal === "game_before_event") {
    throw refuse("game_before_event", `${name} opened ${eventWhen(event.startsAt)}, and ${check.title === "this game" ? "this game" : check.title} was uploaded to OpenGame before then. It takes only new games.`);
  }
  if (!entered && (choice ? choice.refusal === "at_entry_limit" : event.entriesLeft === 0)) {
    const standing = event.entered.map(game => `\n  ${terminalText(game.title)}: opengame jam withdraw --jam ${event.key} --game ${game.gameId}`).join("");
    throw new CliError("at_entry_limit", `You have used every entry ${name} gives one person. ${nothing} To enter this game, withdraw another first:${standing}`, EXIT.input, { next: `opengame jams ${event.key}` });
  }
  if (!entered && choice?.refusal === "event_cross_entry_refused") throw refuse("event_cross_entry_refused", errorSentence("event_cross_entry_refused", "cli")!);
  if (!entered && choice?.refusal === "barred") throw refuse("team_not_in_jam", `Team and admin accounts cannot enter ${name}.`);
  const kinds: readonly string[] | null = event.entryKinds;
  if (!entered && (check.kind ? kinds !== null && !kinds.includes(check.kind) : choice?.refusal === "kind_not_in_jam")) {
    throw refuse("kind_not_in_jam", eventKindRefusal(kinds ?? undefined, { name }));
  }
  if (!entered) checkGenre(event, choice, check);
  if (!entered && check.gameId !== null && await isUnlisted(api, token, check.gameId)) {
    throw new CliError("unlisted_not_in_jam", `${check.title === "this game" ? "This game" : check.title} is unlisted, and ${name} takes only public games. ${nothing} If the creator wants it public, run opengame listing public --game ${check.gameId}, then this again.`, EXIT.input, { next: `opengame listing --game ${check.gameId}` });
  }

  const asked = event.category;
  if (!asked && (wish.category !== undefined || wish.subcategory !== undefined)) {
    const again = `${check.command} ${entryFlags(event, {}, wish.themeOk)}`;
    throw new CliError("invalid_flag", `${name} asks for no category, so leave out --category and --subcategory. ${nothing}\nRun: ${again}`, EXIT.input, { next: again });
  }
  const picked = asked?.options.find(option => option.key === wish.category);
  const inside = picked?.options.find(option => option.key === wish.subcategory);
  const owesTheme = event.requiresThemeConfirmation && !wish.themeOk && !entered;
  const owesCategory = asked !== null && !(picked && inside) && (!entered || wish.category !== undefined || wish.subcategory !== undefined);
  // An answer that is on no list is refused for anybody; one that was left out is asked of a person.
  // A second answer with no first is wrong already when it is under none of the event's categories.
  const nowhere = asked !== null && wish.subcategory !== undefined && !asked.options.some(option => option.options.some(each => each.key === wish.subcategory));
  const wrong = asked !== null && (wish.category !== undefined && !picked || picked !== undefined && wish.subcategory !== undefined && !inside || nowhere);
  const settled = (): EntryAnswers => ({ themeConfirmed: wish.themeOk, ...(picked && inside ? { category: picked.key, subcategory: inside.key } : {}) });
  if (!owesTheme && !owesCategory) return { event, answers: settled(), entered };

  if (!wrong && personHere(output)) {
    const answers = await askAnswers(event, { ...wish, askTheme: owesTheme, askCategory: owesCategory, nothing }, check.title, output);
    if (answers) return { event, answers, entered };
    throw new CliError("cancelled", nothing === "Nothing changed." ? "Cancelled. Nothing changed." : `Cancelled. ${nothing} To publish without entering ${name}: ${check.command} --no-jam`, EXIT.input);
  }

  const lines: string[] = [];
  if (owesTheme) lines.push(`${name} only takes games that fit its theme. Check with the creator that this one does, then add --theme-ok.`, ...(event.theme ? [`  ${themeText(event.theme)}`] : []));
  if (owesCategory && asked) {
    if (picked) {
      const what = `the ${terminalText(asked.subLabel).toLowerCase()} under ${terminalText(picked.name)}`;
      lines.push(wish.subcategory === undefined ? `${name} asks for ${what}, and --subcategory does not say.` : `--subcategory ${terminalText(wish.subcategory)} is not on ${name}'s list for ${what}.`,
        ...categoryLines({ ...asked, options: [picked] }));
    } else {
      lines.push(wish.category === undefined ? nowhere ? `--subcategory ${terminalText(wish.subcategory!)} is not one ${name} lists.` : `${name} asks which of its categories a game is in, and --category does not say.` : `--category ${terminalText(wish.category)} is not one ${name} lists.`, ...categoryLines(asked));
    }
  }
  const again = `${check.command} ${entryFlags(event, { ...(picked ? { category: picked.key } : {}), ...(inside ? { subcategory: inside.key } : {}) })}`;
  lines.push(nothing, `Run: ${again}`);
  /* `next` is run as it stands, so it is the event and never the finished command: whether the game
     fits the theme and which category it is in are the creator's to say, and a command with
     either in it would say so for them. */
  throw new CliError(owesTheme ? "theme_confirmation_required" : "category_required", lines.join("\n"), EXIT.input, { next: `opengame jams ${event.key}` });
}

/**
 * Refuses a game whose genre is known and is not one the event takes. Known means a flag or a file
 * that states it with no game on OpenGame to say otherwise; a live game's genre is the server's
 * answer. A linked game's file can be behind an edit made on the website, so it is refused only
 * when the server agrees, and one on Auto has no genre until review gives it one.
 */
function checkGenre(event: EventSummary, choice: GameEventChoice | null, { genre, command, nothing, wish, gameId }: EntryCheck): void {
  if (!event.genres || genre === null || genre === "auto") return;
  const refused = choice?.refusal === "genre_not_in_event";
  const taken = genre !== "live" && event.genres.some(each => each.key === genre.slug);
  // A live game's genre and a waiting release's are what the server filed, so its answer decides.
  if (genre === "live" || genre.from === "release" ? !refused : taken || !(genre.sure || refused)) return;
  const flags = entryFlags(event, wish, wish.themeOk);
  const label = genre === "live" ? null : genreLabel(genre.slug ?? "") ?? genre.slug;
  let filed: string, fix: string;
  if (genre === "live") {
    filed = "This game is filed under a genre it does not take.";
    fix = `If that is wrong, run: opengame details${command.includes(" --game ") ? ` --game ${gameId}` : ""} --genre <genre>. No update is needed. Then run the same command again.`;
  } else if (genre.from === "release") {
    /* The file cannot change a release that is already uploaded, and a publish does not send it:
       told to edit the file and run this again, a creator published under the old genre. */
    filed = `The release waiting to be published is filed under a genre it does not take${taken ? `, though opengame.json now says ${label}` : ""}.`;
    fix = taken ? `To publish it as ${label}, run: ${command} --genre ${genre.slug} ${flags}` : `If that is wrong, run: ${command} --genre <genre> ${flags}`;
  } else {
    filed = `This game is filed under ${label}${genre.from === "file" ? " in opengame.json" : ", as --genre says"}.`;
    fix = genre.from === "file" ? "If that is wrong, change \"genre\" in opengame.json, then run the same command again."
      : `If that is wrong, run: ${command.replace(/ --genre[ =]\S+/, "")} --genre <genre> ${flags}`;
  }
  throw new CliError("genre_not_in_event", `${terminalText(event.name)} takes these genres: ${event.genres.map(each => `${terminalText(each.name)} (${each.key})`).join(", ")}. ${filed} ${nothing} ${fix}`,
    EXIT.input, { next: `opengame jams ${event.key}` });
}

const LEAVE = "";

/**
 * The questions a person is asked for an event: the theme, then the category, then the choice
 * inside it, each only when it is owed. Every one opens on the row that enters nothing, so Enter
 * never claims a fit nobody checked or files a game under whichever category came first. Null when
 * they leave it.
 */
async function askAnswers(event: EventSummary, wish: { category?: string; subcategory?: string; themeOk?: boolean; askTheme: boolean; askCategory: boolean; nothing?: string }, title: string, output: Output): Promise<EntryAnswers | null> {
  const name = terminalText(event.name);
  const leave: PromptOption = { value: LEAVE, label: `Do not enter ${name}` };
  if (wish.askTheme) {
    /* Printed above the question and left there, never cut to the terminal's width as a menu's own
       rows are: this is the text being agreed to. */
    output.emit({ type: "notice", code: "event_theme", message: [...(event.theme ? [`${name} has a theme. ${themeText(event.theme)}`] : []), ...(event.rulesUrl ? [`Rules: ${event.rulesUrl}`] : [])].join("\n") || `${name} has a theme.` });
    const fits = await choose(`Does ${title} fit the theme?`, [{ ...leave, label: `No, do not enter ${name}` }, { value: "yes", label: "Yes, it fits" }], 0, { help: "next time: --theme-ok" });
    if (fits !== "yes") return null;
  }
  // Only what was asked and answered here, or said with --theme-ok, is ever sent as their word.
  const answers: EntryAnswers = { themeConfirmed: event.requiresThemeConfirmation && (wish.askTheme || Boolean(wish.themeOk)) };
  const asked = event.category;
  if (!wish.askCategory || !asked) return { ...answers, ...(wish.category && wish.subcategory ? { category: wish.category, subcategory: wish.subcategory } : {}) };
  const pick = (label: string, options: readonly { key: string; name: string }[], flag: string) =>
    choose(`Choose the ${label} for ${title}`, [leave, ...options.map(option => ({ value: option.key, label: terminalText(option.name) }))], 0, { help: `next time: --${flag} <key>` });
  const category = wish.category ?? await pick(terminalText(asked.label).toLowerCase(), asked.options, "category");
  const inside = asked.options.find(option => option.key === category);
  if (!inside) return null;
  // Given with no --category, it could not be checked until now.
  const given = inside.options.find(option => option.key === wish.subcategory)?.key;
  /* They typed one, and it belongs to another category. Asking again would file the game under a
     choice other than the one they gave, so it is said and nothing goes ahead. */
  if (wish.subcategory !== undefined && !given) {
    throw new CliError("category_required", [`--subcategory ${terminalText(wish.subcategory)} is not on ${name}'s list for the ${terminalText(asked.subLabel).toLowerCase()} under ${terminalText(inside.name)}.${wish.nothing ? ` ${wish.nothing}` : ""}`,
      ...categoryLines({ ...asked, options: [inside] })].join("\n"), EXIT.input, { next: `opengame jams ${event.key}` });
  }
  const subcategory = given ?? await pick(`${terminalText(asked.subLabel).toLowerCase()} under ${terminalText(inside.name)}`, inside.options, "subcategory");
  return subcategory === LEAVE ? null : { ...answers, category, subcategory };
}

/* ---------------------------------------------------------------------------
 * Entering
 * ------------------------------------------------------------------------- */

/** Enters the game, and says where it now stands with the category it was entered under. */
export async function enterGame(api: Api, token: string, gameId: string, ready: ReadyEntry, title: string): Promise<GameEventEntry> {
  const { event, answers } = ready;
  let raw: Record<string, unknown>;
  try { raw = await api.json(gameEventEntryApiPath(gameId, event.key), { token, method: "POST", body: answers }); }
  catch (error) {
    if (error instanceof ApiError && error.code === "api_unavailable") throw new CliError("events_unavailable", "This OpenGame server cannot enter a game from the CLI yet. Enter it on the game's Events tab.", 5, { retry: "after-fix" });
    throw error;
  }
  const parsed = gameEventEntrySchema.safeParse(raw);
  if (!parsed.success) throw new CliError("invalid_response", `The game was entered in ${terminalText(event.name)}, but the answer could not be read. Run opengame jams ${event.key} to see your entries.`, 5, { next: `opengame jams ${event.key}` });
  const category = event.category?.options.find(option => option.key === answers.category);
  const inside = category?.options.find(option => option.key === answers.subcategory);
  const under = category && inside ? `${terminalText(category.name)}, ${terminalText(inside.name)}` : null;
  const message = ready.entered
    ? under ? `${title} is entered in ${terminalText(event.name)} under ${under} now.` : `${title} is already entered in ${terminalText(event.name)}.`
    : `${terminalText(parsed.data.message)}${under ? ` Category: ${under}.` : ""}`;
  return { ...parsed.data, message };
}

/** Takes the game out of the event. It stays live, and the entry can be used again. */
export async function leaveEvent(api: Api, token: string, gameId: string, key: string): Promise<GameEventEntry> {
  let raw: Record<string, unknown>;
  try { raw = await api.json(gameEventEntryApiPath(gameId, key), { token, method: "DELETE" }); }
  catch (error) {
    if (error instanceof ApiError && error.code === "api_unavailable") throw new CliError("events_unavailable", "This OpenGame server cannot withdraw a game from the CLI yet. Use the game's Events tab.", 5, { retry: "after-fix" });
    throw error;
  }
  const parsed = gameEventEntrySchema.safeParse(raw);
  if (!parsed.success) throw new CliError("invalid_response", `The game was withdrawn, but the answer could not be read. Run opengame jams ${key} to see your entries.`, 5, { next: `opengame jams ${key}` });
  return parsed.data;
}

/* ---------------------------------------------------------------------------
 * After a publish
 * ------------------------------------------------------------------------- */

/** The line a choice reads in the question: "entry 2 of 2 · asks you to confirm the theme". */
export function choiceHint(choice: GameEventChoice): string {
  const { event } = choice;
  const per = event.entriesPerCreator;
  const why = choice.refusal === "event_cross_entry_refused" ? "takes no game entered in another event"
    : choice.refusal === "at_entry_limit" ? `${choice.entriesUsed} of ${per ?? choice.entriesUsed} entries used`
    : choice.refusal === "entries_paused" ? "entries are paused"
    : choice.refusal === "kind_not_in_jam" ? `takes ${eventKindsPhrase(event.entryKinds)}`
    : choice.refusal === "game_before_event" ? "takes only games uploaded after it opened"
    : choice.refusal === "genre_not_in_event" ? event.genres ? `takes ${names(event.genres)}` : "does not take this game's genre" : null;
  if (why) return why;
  /* Said before the pick, so nobody learns it from a refusal: entering here rules the game out
     of every other event, and an event that takes cross entries says nothing. */
  return [choice.graceUntil ? `confirm by ${eventWhen(choice.graceUntil)}` : null, per === null ? null : `entry ${choice.entriesUsed + 1} of ${per}`,
    event.requiresThemeConfirmation ? "asks you to confirm the theme" : null, event.category ? `asks for the ${terminalText(event.category.label).toLowerCase()}` : null,
    event.requiresThemeConfirmation || event.category || event.allowsCrossEntry ? null : "takes no game entered in another event"].filter(Boolean).join(" · ");
}

/** The line under a highlighted event: when it stops taking this build, and where its rules are. */
export function choiceNote(choice: GameEventChoice): string {
  const when = choice.graceUntil ? `Can take this build until ${eventWhen(choice.graceUntil)}.` : `Entries close ${eventWhen(choice.event.endsAt)}.`;
  return choice.event.rulesUrl ? `${when} Rules: ${choice.event.rulesUrl}` : when;
}

/** The open events, one line each, as the question's preface. */
export function openLines(list: GameEventChoice[]): string[] {
  const nameWidth = Math.max(...list.map(choice => terminalText(choice.event.name).length)) + 3;
  return list.map(({ event, graceUntil, receivedAt }) => {
    /* A grace row says when its build arrived, since that is why a closed event can still take it.
       Its prize and theme are no longer the question, so they give way. */
    const rest = graceUntil ? [`closed, eligible to confirm until ${eventWhen(graceUntil)}`, receivedAt ? `received ${eventWhen(receivedAt)}` : null]
      : [`entries close ${eventWhen(event.endsAt)}`, event.prizePoolCents === null ? null : dollars(event.prizePoolCents), event.theme ? `theme: ${terminalText(event.theme.title)}` : "no theme"];
    return `  ${terminalText(event.name).padEnd(nameWidth)}${event.kind.padEnd(7)}${rest.filter(Boolean).join("   ")}`;
  });
}

/** `command` with this entry's own answers on the end. */
export const entryCommand = (command: string, ready: ReadyEntry): string => `${command} ${answeredFlags(ready)}`;

/** Enters a game that is live when a later step of its publish failed, and says where it stands. */
export async function enterNow(api: Api, token: string, live: Finished, flags: Flags, output: Output, ready: ReadyEntry): Promise<{ entered: boolean; message: string }> {
  const done = await afterPublish(api, token, live, flags, output, ready);
  return { entered: done.entry !== undefined, message: done.entry?.message ?? done.message };
}

interface Finished { done: boolean; message: string; next: string | null; submission: { gameId: string; gamePublicId: string }; live: { listed: boolean } | null; entry?: GameEventEntry }

/**
 * What a publish does about events once it has finished: enters the one `--jam` named, or asks a
 * person, or tells anybody else what is open and the command that enters it. The game is live
 * whatever happens here, so a refusal opens with the publish's own sentence and its address.
 */
export async function afterPublish<T extends Finished>(api: Api, token: string, published: T, flags: Flags, output: Output, ready: ReadyEntry | null): Promise<T> {
  const { gameId, gamePublicId } = published.submission;
  // Read only once there is an event to name the game in, so an ordinary publish asks nothing more.
  let title = "This game";
  const nameGame = async () => { title = await gameTitle(api, token, gameId); };
  const enterCommand = (event: EventSummary, answers: { category?: string; subcategory?: string } = {}) => `opengame jam enter --game ${gamePublicId} ${entryFlags(event, answers)}`;
  const enter = async (entry: ReadyEntry, said: string) => {
    try { return await enterGame(api, token, gameId, entry, title); }
    catch (error) {
      if (!(error instanceof CliError)) throw error;
      const next = error.next ?? `opengame jam enter --game ${gamePublicId} ${answeredFlags(entry)}`;
      const name = terminalText(entry.event.name);
      const kept = { next, ...(error.retry ? { retry: error.retry } : {}), ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}) };
      /* Entered, and only the answer could not be read: its own sentence says so. */
      if (error.code === "invalid_response") throw new CliError(error.code, `${said} ${error.message}`, error.exitCode, kept);
      /* No answer came, or the server failed on its way to one, so the entry may stand. Entering
         again answers the same entry, so it is safe to try. */
      if (error.code === "network" || (error instanceof ApiError && error.status >= 500)) {
        if (error.retry === "never") {
          const look = `opengame jams ${entry.event.key}`;
          throw new CliError(error.code, `${said} OpenGame did not say whether it was entered in ${name}: ${error.message} To see whether it was: ${look}`, error.exitCode, { retry: "never", next: look });
        }
        throw new CliError(error.code, `${said} OpenGame did not say whether it was entered in ${name}: ${error.message} Run this to make sure; it never enters a game twice: ${next}`, error.exitCode, { ...kept, retry: "later" });
      }
      const stands = entry.entered ? `It is still entered in ${name}, as it was:` : `It was not entered in ${name}:`;
      throw new CliError(error.code, `${said} ${stands} ${error.message}${error.next ? "" : ` To try again: ${next}`}`, error.exitCode,
        kept);
    }
  };
  if (ready) {
    // Not live yet, so there is nothing to enter: said, since --jam asked for it.
    if (!published.done) return { ...published, message: `${published.message}\nNot entered in ${terminalText(ready.event.name)} yet. Once the game is live, this enters it: opengame publish --game ${gamePublicId} --wait ${answeredFlags(ready)}`,
      next: `opengame publish --game ${gamePublicId} --wait ${answeredFlags(ready)}` };
    await nameGame();
    const entry = await enter(ready, published.message);
    return { ...published, entry, message: `${published.message}\n${entry.message}` };
  }
  // Events list only public games, so an unlisted one has nothing to be asked about.
  if (flags["no-jam"] || !published.done || published.live?.listed === false) return published;
  const all = await choicesFor(api, token, gameId) ?? [];
  const open = all.filter(choice => !choice.enteredEntryId), standing = all.filter(choice => choice.enteredEntryId).map(choice => terminalText(choice.event.name));
  const pickable = open.filter(choice => choice.pickable);
  const person = personHere(output);
  if (!(person ? open : pickable).length) return published;
  await nameGame();
  if (!person) {
    output.emit({ type: "notice", code: "event_not_entered", message: [...pickable.flatMap(choice => {
      const { event } = choice;
      return [
        `${terminalText(event.name)} ${choice.graceUntil ? `can still take this build until ${eventWhen(choice.graceUntil)}` : `is open until ${eventWhen(event.endsAt)}`}. ${title} was not entered.`,
        ...(event.theme ? [`Theme: ${themeText(event.theme)}`] : []),
        ...(event.category ? [`It asks for a category. To see them: opengame jams ${event.key}`] : []),
        `If the creator wants to enter it: ${enterCommand(event)}`,
        ...(event.rulesUrl ? [`Rules: ${event.rulesUrl}`] : []),
      ];
    }), "To publish without this notice: --no-jam"].join("\n") });
    return published;
  }
  const graced = open.filter(choice => choice.graceUntil).length, running = open.length - graced;
  const lead = graced && running ? `${capital(plural(running, "event is", "events are"))} open, and ${plural(graced, "closed event", "closed events")} can still take this build:`
    : graced ? `${capital(plural(graced, "closed event", "closed events"))} can still take this build:` : `${capital(plural(running, "event is", "events are"))} open:`;
  output.emit({ type: "notice", code: "events_open", message: [published.message, "", lead, ...openLines(open)].join("\n") });
  // An update can already stand in one event while another is open, and it keeps that entry.
  const only = { ...published, message: standing.length ? `${title} stays entered in ${new Intl.ListFormat("en").format(standing)}.` : `${title} is in the marketplace only.` };
  if (!pickable.length) return only;
  let entry: ReadyEntry;
  try {
    const key = await choose(`Enter ${title} in ${standing.length ? "another" : "an"} event?`, [{ value: LEAVE, label: standing.length ? "No other event" : "Marketplace only" },
      ...pickable.map(choice => ({ value: choice.event.key, label: terminalText(choice.event.name), hint: choiceHint(choice), note: choiceNote(choice) }))], 0, { help: "next time: --jam <key>, or --no-jam" });
    const event = pickable.find(choice => choice.event.key === key)?.event;
    const answers = event ? await askAnswers(event, { askTheme: event.requiresThemeConfirmation, askCategory: event.category !== null }, title, output) : null;
    if (!event || !answers) return only;
    entry = { event, answers, entered: false };
  } catch (error) {
    // Ctrl-C here leaves the question, not the publish, which has already happened.
    if (error instanceof CliError && error.code === "cancelled") return only;
    throw error;
  }
  const done = await enter(entry, published.message);
  return { ...published, entry: done, message: done.message };
}
