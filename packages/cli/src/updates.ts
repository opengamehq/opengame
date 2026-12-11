import { EXIT, GAME_UPDATES_LIST_MAX, gameIdentifierSchema, gameUpdateApiPath, gameUpdateDeletedSchema, gameUpdateSavedSchema, gameUpdatesApiPath, gameUpdatesSchema, whenPacific, type GameUpdateEntry } from "@opengame/protocol";
import { LIMITS } from "@opengame/shared";
import { activeToken } from "./credentials";
import { linkedGameId, readGame } from "./games";
import { Api, ApiError } from "./http";
import { CliError, Output, agentMode, terminalText } from "./output";
import { confirm } from "./prompt";
import { forgetRead, lastRead, rememberReads } from "./update-reads";
import { notesFlag, titleFlag } from "./update-words";

type Flags = Record<string, string | boolean>;
type Action = "list" | "show" | "edit" | "post" | "delete";
const ACTIONS: readonly Action[] = ["list", "show", "edit", "post", "delete"];

/**
 * `opengame updates`: a game's Updates tab, its dev log, from a terminal, so a creator or their
 * coding agent never has to open the website to keep it. `list` and `show` read the owner's
 * list (`GET /api/v1/games/<id>/updates`), which carries each entry's id; `post`, `edit` and
 * `delete` send the same requests the tab's editor sends with a session.
 *
 * An entry is named by its id (the first eight characters, as the list prints them, are
 * enough) or by the version number the page prints beside it, such as 1.2. A post has no
 * number, so a post is named by its id.
 *
 * THE SERVER DECIDES. Whose game it is, whether the words are allowed (no links, and every
 * save is screened), how many posts a day, and what a delete does to a version (it stays and
 * loses its words) are all the server's; its refusals are printed in its own words. What this
 * file adds is that an edit keeps what it was not told to change: the API replaces the title
 * and the notes with what it is sent, so the CLI sends the entry's own for a field left out.
 *
 * AN EDIT NEVER GOES OVER WORDS NOBODY READ. `list` and `show` remember the revision of each
 * entry they print (`update-reads.ts`), and `edit` and `delete` send the one they last showed,
 * or `--revision`, or failing both the one this run read. An entry that has changed since is
 * refused, here when this run's own read already shows it and by the server
 * (`update_changed_since_read`) when it changed in between, and the refusal prints the words
 * it holds now and counts them as read, so running the same command again goes ahead on them.
 * `--force` sends no revision and replaces whatever is there.
 */
export async function updatesCommand(action: string | undefined, args: readonly string[], root: string, flags: Flags, output: Output) {
  const verb = (action ?? "list") as Action;
  if (!ACTIONS.includes(verb)) {
    throw new CliError("update_action_required", `opengame updates takes list, show, edit, post or delete, not ${terminalText(String(action))}. Run opengame updates --help.`, EXIT.input, { next: "opengame updates --help" });
  }
  const wanted = verb === "list" ? undefined : args[0];
  if ((verb === "show" || verb === "edit" || verb === "delete") && !wanted) {
    throw new CliError("update_required", `Name the update: opengame updates ${verb} <id or version>. opengame updates list prints them.`, EXIT.input, { next: "opengame updates list" });
  }
  const most = verb === "list" ? 1 : verb === "post" ? 0 : 1;
  if (args.length > most) throw new CliError("arguments", `opengame updates ${verb} takes ${most ? "one argument" : "no arguments"}. Run opengame updates --help.`, EXIT.input, { next: "opengame updates --help" });
  // `updates list <game>` names the game where the other actions take --game.
  const positionalGame = verb === "list" ? args[0] : undefined;
  if (positionalGame && typeof flags.game === "string") throw new CliError("ambiguous_game", "Name the game as an argument or with --game, not both.", EXIT.input);
  const editsWords = flags.title !== undefined || flags.notes !== undefined || flags["notes-file"] !== undefined || flags["clear-title"] !== undefined;
  if ((editsWords || flags.notify !== undefined) && verb !== "edit" && verb !== "post") {
    throw new CliError("unsupported_flag", `--title, --notes, --notes-file, --clear-title and --notify go with opengame updates edit or post, not ${verb}.`, EXIT.input, { next: "opengame updates --help" });
  }
  if (flags.yes !== undefined && verb !== "delete") throw new CliError("unsupported_flag", "--yes goes with opengame updates delete.", EXIT.input, { next: "opengame updates --help" });
  if ((flags.force !== undefined || flags.revision !== undefined) && verb !== "edit" && verb !== "delete") {
    throw new CliError("unsupported_flag", `--revision and --force go with opengame updates edit or delete, not ${verb}.`, EXIT.input, { next: "opengame updates --help" });
  }
  if (flags.force && flags.revision !== undefined) throw new CliError("conflicting_flags", "Use --revision or --force, not both.", EXIT.input);
  if (flags["clear-title"] && flags.title !== undefined) throw new CliError("conflicting_flags", "Use --title or --clear-title, not both.", EXIT.input);
  if (flags["clear-title"] && verb === "post") throw new CliError("unsupported_flag", "A new post has no title to clear. Leave out --title instead.", EXIT.input);
  // The words are read, and refused for length, before anything is asked of the server.
  const title = titleFlag(flags, "title");
  // Blank words are no title, which on an edit would save the old one and say "Saved".
  if (typeof flags.title === "string" && title === undefined) throw new CliError("invalid_flag", "Give --title a few words, or use --clear-title on edit to remove it.", EXIT.input);
  const notes = await notesFlag(flags);

  const api = new Api();
  try {
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
    const token = active.token;
    api.tokenSource = active.source;
    const requested = positionalGame ?? (typeof flags.game === "string" ? flags.game : undefined);
    // Reading the link needs no lock, so this works beside a running deploy.
    const id = requested ?? await linkedGameId(api, token, root);
    if (!id) throw new CliError("not_linked", `Run this in a linked folder, or name the game with opengame updates ${verb}${verb === "list" ? " <game>" : " --game <id>"}.`, EXIT.input, { next: "opengame games" });
    if (verb === "post" && !notes) throw new CliError("notes_required", "A post needs words: add --notes \"...\" or --notes-file <file>. --title is optional.", EXIT.input);
    /* The updates list is the first request, and its own answer names the game. A token with
       only submit or media may use every updates route but not the game read, which this
       command asked first until Greptile on opengamehq/opengame#137; the game's title is still
       read for the messages, and its public id stands in when that read is refused. */
    // Checked here as the game read did, so a mistyped --game is named rather than sent.
    if (!gameIdentifierSchema.safeParse(id).success) throw new CliError("invalid_game", "Use a game ID from opengame games with --game.", EXIT.input, { next: "opengame games" });
    const list = await readUpdates(api, token, id.toLowerCase());
    const game = { id: list.gameId, publicId: list.publicId, title: await readGame(api, token, list.gameId).then(found => found.title, () => list.publicId) };
    const gameFlag = requested ? ` --game ${requested}` : "";

    if (verb === "post") {
      const body = { title: title ?? null, body: notes, ...(flags.notify ? { notify: true } : {}) };
      const saved = await save(() => api.json(gameUpdatesApiPath(game.id), { token, method: "POST", body }));
      const url = list.url;
      output.emit({ type: "result", command: "updates", data: { action: verb, gameId: game.id, ...saved, url,
        message: `Posted on ${terminalText(game.title)}'s Updates tab as ${short(saved.id)}.${announced(saved.announced)}\n${url}` } });
      return;
    }

    if (verb === "list") {
      await rememberReads(api.origin, list.updates);
      output.emit({ type: "result", command: "updates", data: { action: verb, ...list, message: list.updates.length
        ? `${terminalText(game.title)}, newest first\n\n${list.updates.map(entryLine).join("\n")}${hiddenNote(list)}\n\nRead one with opengame updates show <id or version>, change one with opengame updates edit.\nOn the website: ${list.url}`
        : `${terminalText(game.title)} has no updates yet. Each version that goes live gets one; post between versions with opengame updates post --notes "...".` } });
      return;
    }

    const entry = pick(list.updates, wanted!, list.truncated === true);
    if (verb === "show") {
      await rememberReads(api.origin, [entry]);
      output.emit({ type: "result", command: "updates", data: { action: verb, gameId: list.gameId, publicId: list.publicId, url: list.url, update: entry, message: entryCard(entry) } });
      return;
    }

    if (verb === "edit") {
      if (!editsWords) throw new CliError("nothing_to_change", "Say what to change: --title, --clear-title, --notes or --notes-file. --notify goes with one of them.", EXIT.input, { next: `opengame updates edit ${short(entry.id)}${gameFlag} --notes "..."` });
      if (flags.notes !== undefined || flags["notes-file"] !== undefined) {
        if (!notes) throw new CliError("notes_required", entry.kind === "post" ? "A post needs words. To take it down, run opengame updates delete." : "Those notes are empty. To clear a version's notes, run opengame updates delete.", EXIT.input);
      }
      /* The API replaces both fields with what it is sent, so a field this command was not
         told to change is sent as the entry has it. */
      const body = { title: flags["clear-title"] ? null : title ?? entry.title, body: notes ?? entry.notes, ...(flags.notify ? { notify: true } : {}) };
      const revision = await expectedRevision(api, entry, flags, verb, gameFlag);
      const saved = await save(() => api.json(gameUpdateApiPath(game.id, entry.id, revision), { token, method: "PATCH", body }),
        () => changedSince(api, token, game.id, entry, verb, gameFlag, flags.revision !== undefined));
      await settleRead(api, token, game.id, entry, { title: body.title, notes: body.body });
      output.emit({ type: "result", command: "updates", data: { action: verb, gameId: list.gameId, ...saved, url: list.url,
        message: `Saved ${label(entry)}.${announced(saved.announced)}\n${list.url}` } });
      return;
    }

    /* delete: a post goes; a version's entry stays, since the version happened, and loses its
       words. A person answers the question; an agent or a script says --yes. An entry that
       changed since it was read is refused before anybody is asked. */
    const revision = await expectedRevision(api, entry, flags, verb, gameFlag);
    if (!flags.yes) {
      const person = !output.json && !agentMode() && Boolean(process.stdin.isTTY);
      const what = entry.kind === "post" ? `Delete ${label(entry)}?` : `Clear the title and notes of ${label(entry)}? The version stays on the tab with its date.`;
      if (!person) {
        throw new CliError("confirmation_required", `${what} Add --yes to confirm.`, EXIT.input, { next: `opengame updates delete ${short(entry.id)}${gameFlag} --yes` });
      }
      if (!await confirm(what)) throw new CliError("cancelled", "Cancelled. Nothing changed.", EXIT.input);
    }
    let raw: Record<string, unknown>;
    try { raw = await api.json(gameUpdateApiPath(game.id, entry.id, revision), { token, method: "DELETE" }); }
    catch (error) { throw await changedOr(error, () => changedSince(api, token, game.id, entry, verb, gameFlag, flags.revision !== undefined)); }
    const parsed = gameUpdateDeletedSchema.safeParse(raw);
    // Whatever the delete did, the read from before it stays, so nothing goes over words unseen.
    if (!parsed.success) { await rememberReads(api.origin, [entry]); throw new CliError("invalid_response", "The delete was sent, but its answer could not be read. Run opengame updates list to see the tab.", 5, { next: "opengame updates list" }); }
    /* A cleared version's revision moved with this command's own clear, so the read from before
       it would refuse the next edit as somebody else's change (Greptile on opengamehq/opengame#137). */
    if (parsed.data.outcome === "deleted") await forgetRead(api.origin, entry.id);
    else await settleRead(api, token, game.id, entry, { title: null, notes: null });
    output.emit({ type: "result", command: "updates", data: { action: verb, gameId: list.gameId, id: entry.id, outcome: parsed.data.outcome, url: list.url,
      message: parsed.data.outcome === "deleted" ? `Deleted ${label(entry)}.` : `Cleared the words on ${label(entry)}. The version stays on the tab with its date.` } });
  } finally { await api.close(); }
}

/**
 * What this machine counts as read of an entry after its own write. The save's answer carries no
 * revision, so the entry is read again, and that revision counts as read only when the entry holds
 * exactly the words this command wrote. If somebody changed it between the write and this read,
 * marking their words read would let the next edit go over them unseen (Greptile on
 * opengamehq/opengame#137). Then, or when the read fails, the revision from before the write is
 * kept as read: the entry has moved past it, so the next edit or delete is refused with the words
 * it holds now, and running it again goes ahead on them. Forgetting it instead let the next change
 * take its own read and go over those words without a word (Greptile on opengamehq/opengame#138).
 */
async function settleRead(api: Api, token: string, gameId: string, before: GameUpdateEntry, wrote: { title: string | null; notes: string | null }): Promise<void> {
  const now = (await readUpdates(api, token, gameId).catch(() => null))?.updates.find(row => row.id === before.id);
  await rememberReads(api.origin, [now && now.title === wrote.title && now.notes === wrote.notes ? now : before]);
}

async function readUpdates(api: Api, token: string, gameId: string) {
  let raw: Record<string, unknown>;
  /* A full list of long notes can pass the client's usual answer size, so this read takes
     what the server can send: the list's size, each entry's words at four bytes a character,
     and room for the rest of each row. */
  const most = GAME_UPDATES_LIST_MAX * ((LIMITS.gameUpdates.bodyMax + LIMITS.gameUpdates.titleMax) * 4 + 4096);
  try { raw = await api.json(gameUpdatesApiPath(gameId), { token, responseBytesMax: Math.max(most, LIMITS.platform.http.responseBytesMax) }); }
  catch (error) {
    /* A server from before this route answers GET with 405 (the path has only POST), or with
       the API's catch-all 404, which the client names as the whole API being absent. */
    if (error instanceof ApiError && (error.status === 405 || error.code === "api_unavailable")) {
      throw new CliError("updates_unavailable", `This OpenGame server does not list updates to the CLI yet. Use the Updates tab on your game's page: ${api.origin}/settings/games`, 5, { retry: "after-fix" });
    }
    throw error;
  }
  const parsed = gameUpdatesSchema.safeParse(raw);
  if (!parsed.success) throw new CliError("invalid_response", "The updates could not be read. Try again.", 5);
  return parsed.data;
}

async function save(send: () => Promise<Record<string, unknown>>, changed?: () => Promise<CliError>) {
  let raw: Record<string, unknown>;
  try { raw = await send(); }
  catch (error) { throw changed ? await changedOr(error, changed) : stillThere(error); }
  const parsed = gameUpdateSavedSchema.safeParse(raw);
  if (!parsed.success) throw new CliError("invalid_response", "The update was saved, but the answer could not be read. Run opengame updates list to see it.", 5, { next: "opengame updates list" });
  return parsed.data;
}

/**
 * The revision an edit or a delete sends: none with --force; otherwise --revision, or the one
 * `list` or `show` last printed of this entry on this machine, or this run's own read. When
 * this run's read already differs from the one asked for, the entry changed after it was read,
 * and nothing is sent.
 */
async function expectedRevision(api: Api, entry: GameUpdateEntry, flags: Flags, verb: "edit" | "delete", gameFlag: string): Promise<string | undefined> {
  if (flags.force) return undefined;
  if (flags.revision !== undefined && typeof flags.revision !== "string") throw new CliError("invalid_flag", "Give --revision the revision opengame updates show printed.", EXIT.input);
  const expected = (flags.revision as string | undefined) ?? await lastRead(api.origin, entry.id) ?? entry.revision;
  if (expected !== entry.revision) throw await changedError(api, entry, verb, gameFlag, flags.revision !== undefined);
  return expected;
}

/** The server's refusal of a stale change, with the words the entry holds now. */
async function changedOr(error: unknown, changed: () => Promise<CliError>): Promise<unknown> {
  return error instanceof ApiError && error.code === "update_changed_since_read" ? await changed() : stillThere(error);
}

async function changedSince(api: Api, token: string, gameId: string, entry: GameUpdateEntry, verb: "edit" | "delete", gameFlag: string, named = false): Promise<CliError> {
  const now = (await readUpdates(api, token, gameId).catch(() => null))?.updates.find(row => row.id === entry.id);
  /* The server has just said this run's read is stale, so when the entry cannot be read again
     that read is not printed as the words it holds now, nor counted as read (pre-review of the
     0.13.19 mirror). */
  if (!now) {
    return new CliError("update_changed_since_read",
      `${capital(label(entry))} changed after you last read it, on the website or from another tool, so nothing was ${verb === "edit" ? "saved" : "deleted"}, and what it says now could not be read. Run opengame updates show ${short(entry.id)}${gameFlag} to read it, then run this command again.`,
      EXIT.input, { next: `opengame updates show ${short(entry.id)}${gameFlag}` });
  }
  return changedError(api, now, verb, gameFlag, named);
}

/* Shows the entry as it is now, and counts that as read, so the same command run again goes
   ahead on these words; --force is for replacing them without reading. A command that named its
   revision sends that one again however often it runs, so it is told the new one to name
   (pre-review of the 0.13.19 mirror: "run the same command again" refused it every time). */
async function changedError(api: Api, now: GameUpdateEntry, verb: "edit" | "delete", gameFlag: string, named = false): Promise<CliError> {
  await rememberReads(api.origin, [now]);
  const again = named ? `Run it again with --revision ${now.revision}` : "Run the same command again";
  /* `next` is the read, which runs as it stands: the edit itself needs the words it was given,
     which only the caller has. */
  return new CliError("update_changed_since_read",
    `${capital(label(now))} changed after you last read it, on the website or from another tool, so nothing was ${verb === "edit" ? "saved" : "deleted"}. It reads now:\n\n${entryCard(now)}\n\n${again} to ${verb === "edit" ? "change" : "delete"} it as it is now, or add --force to replace it without reading.`,
    EXIT.input, { next: `opengame updates show ${short(now.id)}${gameFlag}` });
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The writes answer a missing entry, and a game that is not the caller's, with a bare
 * `not_found`, which the client reads as the API being absent. Here it is one or the other
 * gone between the list and the change, and the server's sentence says which. */
const NO_GAME = "There is no game of yours at this address.";
function stillThere(error: unknown): unknown {
  if (error instanceof ApiError && error.status === 404 && error.reason === "not_found") {
    if (error.data.message === NO_GAME) return new CliError("game_not_found", `${NO_GAME} Run opengame games to see yours.`, undefined, { next: "opengame games" });
    return new CliError("update_not_found", "There is no such update on this game. Run opengame updates list to see the tab.", EXIT.input, { next: "opengame updates list" });
  }
  return error;
}

const short = (id: string) => id.slice(0, 8);
const announced = (value: boolean | undefined) => value === undefined ? "" : value ? " Your followers and friends were told." : " It was not sent as news: only an update dated today with something to say is, once a day for a game.";

/* The release number the page prints: the list's `releaseName`, which the server writes with
   `releaseName` from the entry's stored MAJOR.MINOR.PATCH, by the same rule as every other
   surface ("1.2", or "1.2.1" once it has a patch). Read from the answer rather than worked out
   here, because @opengame/shared/game-version is not in the public package the CLI ships from.
   Never the internal version count, which the list also carries and nothing prints. */
const number = (entry: GameUpdateEntry) => entry.releaseName;

/** "version 1.2 (77777777)" or "the post 88888888". */
function label(entry: GameUpdateEntry): string {
  if (entry.kind === "post") return `the post ${short(entry.id)}`;
  const named = number(entry);
  return named ? `version ${named} (${short(entry.id)})` : `the version entry ${short(entry.id)}`;
}

/** Where the version numbers on the page come from, typed the ways a person writes them. */
function asRelease(typed: string): { major: number; minor: number; patch: number } | null {
  const match = /^v?(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?$/i.exec(typed);
  return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3] ?? 0) } : null;
}

/**
 * The entry a person or an agent named: a version number as the page prints it (1.2, 1.2.0
 * and v1.2 are one), a whole id, or the first eight or more characters of one. A prefix that
 * fits two is refused with both, rather than guessed.
 */
export function pick(updates: readonly GameUpdateEntry[], typed: string, truncated = false): GameUpdateEntry {
  const wanted = typed.trim().toLowerCase();
  const older = truncated ? ` The list holds the newest ${updates.length}; an older entry is edited on the game's page.` : "";
  const number = asRelease(wanted);
  if (number) {
    const found = updates.find(row => row.release && row.release.major === number.major && row.release.minor === number.minor && row.release.patch === number.patch);
    if (found) return found;
    throw new CliError("update_not_found", `No version of this game is numbered ${wanted.replace(/^v/, "")}.${older} Run opengame updates list to see them.`, EXIT.input, { next: "opengame updates list" });
  }
  if (!/^[0-9a-f-]{8,36}$/.test(wanted)) {
    throw new CliError("invalid_update", "Name an update by its version, such as 1.2, or by its id or the first eight characters opengame updates list prints.", EXIT.input, { next: "opengame updates list" });
  }
  const exact = updates.find(row => row.id === wanted);
  if (exact) return exact;
  const matches = updates.filter(row => row.id.startsWith(wanted));
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) throw new CliError("update_ambiguous", `More than one update starts with ${wanted}: ${matches.map(row => row.id).join(", ")}. Use more of the id.`, EXIT.input, { next: "opengame updates list" });
  throw new CliError("update_not_found", `No update of this game starts with ${wanted}.${older} Run opengame updates list to see them.`, EXIT.input, { next: "opengame updates list" });
}

/** The first line of the notes, cut to fit a list. */
function lead(notes: string | null): string {
  const first = (notes ?? "").split("\n").map(line => line.trim()).find(Boolean) ?? "";
  const text = terminalText(first).replace(/\s+/g, " ");
  return text.length > 96 ? `${text.slice(0, 93)}...` : text;
}

function heading(entry: GameUpdateEntry): string {
  const named = number(entry);
  const kind = entry.kind === "post" ? "Post" : named ? `Version ${named}` : "Version";
  const tags = [entry.editedAt ? "edited" : null, entry.shown ? null : "not on the page"].filter(Boolean);
  return `${short(entry.id)}  ${kind}  ${terminalText(whenPacific(entry.postedAt, { instant: true }))}${tags.length ? `  (${tags.join(", ")})` : ""}`;
}

/** One entry as the list prints it: the facts, then its title and the start of its notes. */
function entryLine(entry: GameUpdateEntry): string {
  const words = [entry.title ? terminalText(entry.title).replace(/\s+/g, " ") : null, lead(entry.notes) || null].filter(Boolean);
  return `${heading(entry)}\n    ${words.length ? words.join(": ") : "(no notes yet)"}`;
}

/** One entry whole, as `show` prints it. */
function entryCard(entry: GameUpdateEntry): string {
  const media = entry.media.length ? `\n\n${entry.media.length} ${entry.media.length === 1 ? "picture or video" : "pictures and videos"}${entry.media.some(item => !item.live) ? `, ${entry.media.filter(item => !item.live).length} still in their check or refused` : ""}.` : "";
  return `${heading(entry)}\nId: ${entry.id}\nRevision: ${terminalText(entry.revision)}${entry.versionId ? `\nPublished version: ${entry.versionId}` : ""}\n\n${entry.title ? `${terminalText(entry.title)}\n\n` : ""}${entry.notes ? terminalText(entry.notes) : "(no notes yet)"}${media}`;
}

function hiddenNote(list: { published: boolean; truncated?: boolean; updates: readonly GameUpdateEntry[] }): string {
  const older = list.truncated ? `\n\nThese are the newest ${list.updates.length}. Older entries are on the game's page.` : "";
  return hidden(list) + older;
}

function hidden(list: { published: boolean; updates: readonly GameUpdateEntry[] }): string {
  if (!list.published) return "\n\nThe game is not published, so players see none of these yet.";
  return list.updates.some(entry => !entry.shown) ? "\n\nEntries marked not on the page are versions the game page no longer shows." : "";
}
