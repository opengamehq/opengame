import { readFile } from "node:fs/promises";
import path from "node:path";
import { EXIT, gameIdentifierSchema, gameJamEntryApiPath, gameJamEntrySchema, gameJamSponsorsApiPath, gameJamSponsorsSchema, gameJamTrackApiPath, gameJamTrackSchema } from "@opengame/protocol";
import { activeToken } from "./credentials";
import { checkEntry, enterGame, eventFlag, gameTitle, leaveEvent, readEvent, sameCommand, type EventWish } from "./events";
import { linkedGameId, readGame } from "./games";
import { Api, ApiError } from "./http";
import { CliError, Output, agentMode, terminalText } from "./output";
import { confirm } from "./prompt";
import { sponsorEmailsFlag, sponsorPostsFlag } from "./publish";

type Flags = Record<string, string | boolean>;

/**
 * `opengame jam withdraw` and `opengame jam reenter`: Withdraw and Re-enter on the website's
 * jam entries page, for the linked game or `--game`. `opengame jam sponsors` is the game's Jam
 * panel's Sponsor tracks: which sponsor tracks the standing entry is in, with what each asks.
 * `opengame jam track <genre>` is its Genre track: the genre track the entry is in, and the
 * game's genre with it, until the jam closes (20261213155249). The server finds the game's entry and
 * runs the page's own functions, so the kickoff, the entry allowance and the account checks
 * refuse here exactly as there, in the same words.
 *
 * Withdrawing frees the place and stops the entry's review, so a person is asked first and
 * an agent says --yes. Putting it back is how a mistaken withdrawal is undone, and is not
 * asked about.
 *
 * With `--jam <key>`, `enter`, `reenter` and `withdraw` are about that jam or fest instead, on a
 * game that is already live: the game's Events tab. `enter` on a game standing in it already
 * changes its category. Without it, each does what it always did for Game Jam #1.
 */
export async function jamEntryCommand(action: string | undefined, root: string, flags: Flags, output: Output, value?: string) {
  if (action !== "enter" && action !== "withdraw" && action !== "reenter" && action !== "sponsors" && action !== "track") {
    throw new CliError("jam_action_required", "Say what to do with the linked game's jam entry: opengame jam enter, opengame jam withdraw, opengame jam reenter, opengame jam sponsors, or opengame jam track.", EXIT.input, { next: "opengame jam --help" });
  }
  if (action !== "track" && value !== undefined) {
    throw new CliError("arguments", `opengame jam ${action} takes no argument. Name the game with --game.`, EXIT.input, { next: "opengame jam --help" });
  }
  if (action !== "track" && flags.subgenre !== undefined) {
    throw new CliError("unsupported_flag", `opengame jam ${action} does not use --subgenre. It is for opengame jam track.`, EXIT.input, { next: "opengame jam --help" });
  }
  /* Read before any request, so a missing genre costs nothing. */
  const track = action === "track" ? trackBody(value, flags) : null;
  const sponsorFlags = ["sponsor", "sponsor-email", "sponsor-post"].filter(name => flags[name] !== undefined);
  if (action !== "sponsors" && sponsorFlags.length) {
    throw new CliError("unsupported_flag", `opengame jam ${action} does not use ${sponsorFlags.map(f => `--${f}`).join(", ")}. Those are for opengame jam sponsors.`, EXIT.input, { next: "opengame jam --help" });
  }
  const wish = eventFlag(flags);
  if (action === "enter" && !wish) throw new CliError("jam_answers_required", "Name the jam or fest to enter with --jam. opengame jams lists the open ones.", EXIT.input, { next: "opengame jams" });
  const stray = (action === "sponsors" || action === "track" ? ["jam"] : action === "withdraw" ? ["theme-ok", "category", "subcategory"] : []).find(name => flags[name] !== undefined);
  if (stray) throw new CliError("unsupported_flag", `opengame jam ${action} does not use --${stray}.`, EXIT.input, { next: "opengame jam --help" });
  /* Read before any request, so a typo in a pair costs nothing. */
  const sponsors = action === "sponsors" ? sponsorsBody(flags) : null;
  const api = new Api();
  try {
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
    const token = active.token;
    api.tokenSource = active.source;
    const requested = typeof flags.game === "string" ? flags.game : undefined;
    const id = requested ?? await linkedGameId(api, token, root);
    if (!id) throw new CliError("not_linked", `Run this in a linked folder, or name the game with opengame jam ${action} --game <id>.`);

    /* Straight to the endpoint, with no read of the game first: these endpoints take either
       identifier and ask for the `submit` scope alone, and reading the game asks for `read` or
       `deploy`, so a token made only to enter games was refused before it reached the routes
       it may use (Greptile on opengamehq/opengame#71). Only a withdrawal still to be confirmed
       reads the game, for its title, and says "this game" when the token may not read it. */
    if (!gameIdentifierSchema.safeParse(id).success) throw new CliError("invalid_game", "Use a game ID from opengame games with --game.", undefined, { next: "opengame games" });
    const game = id.toLowerCase();
    if (wish && (action === "enter" || action === "reenter" || action === "withdraw")) {
      const done = await (action === "withdraw" ? leaveNamed : enterNamed)(api, token, game, wish, action, flags, output)
        .catch((error: unknown) => { throw notAvailable(error); });
      output.emit({ type: "result", command: "jam", data: { ...done, action, message: `${terminalText(done.message)}\n${done.url}` } });
      return;
    }
    if (action === "enter") return; // Never reached: enter is refused above without --jam.
    if (action === "track") {
      let raw: Record<string, unknown>;
      try { raw = await api.json(gameJamTrackApiPath(game), { token, method: "PUT", body: track }); }
      catch (error) {
        if (error instanceof ApiError && error.code === "api_unavailable") {
          throw new CliError("edit_unavailable", `This OpenGame server cannot change a jam entry's genre track from the CLI yet. Use your game's Jam panel: ${api.origin}/jam/entries`, 5, { retry: "after-fix" });
        }
        throw notAvailable(error);
      }
      const parsed = gameJamTrackSchema.safeParse(raw);
      if (!parsed.success) throw new CliError("invalid_response", "The genre track was changed, but the answer could not be read. Check the game's page.", 5);
      const done = parsed.data;
      /* A genre opengame.json states goes onto the game with the next deploy, which would file it
         under the old one again while the entry stays in the new track. Said, not rewritten: the
         file is the creator's. */
      const stated = requested ? null : await statedGenre(root);
      if (stated && stated !== done.track) {
        output.emit({ type: "notice", code: "manifest_genre_differs", message: `opengame.json says "genre": "${terminalText(stated)}". Change it to "${terminalText(done.track)}" (or "auto"), or your next deploy files the game under ${terminalText(stated)} again.` });
      }
      output.emit({ type: "result", command: "jam", data: { ...done, action, message: `${terminalText(done.message)}\n${done.url}` } });
      return;
    }
    if (action === "sponsors") {
      let raw: Record<string, unknown>;
      try { raw = await api.json(gameJamSponsorsApiPath(game), { token, method: "PUT", body: { sponsors, ...(flags.yes ? { leave: true } : {}) } }); }
      catch (error) {
        if (error instanceof ApiError && error.code === "api_unavailable") {
          throw new CliError("edit_unavailable", `This OpenGame server cannot change a jam entry's sponsor tracks from the CLI yet. Use your jam entries page: ${api.origin}/jam/entries`, 5, { retry: "after-fix" });
        }
        throw notAvailable(error);
      }
      const parsed = gameJamSponsorsSchema.safeParse(raw);
      if (!parsed.success) throw new CliError("invalid_response", "The sponsor tracks were changed, but the answer could not be read. Check the game's page.", 5);
      const done = parsed.data;
      output.emit({ type: "result", command: "jam", data: { ...done, action, message: `${terminalText(done.message)}\n${done.url}` } });
      return;
    }

    if (action === "withdraw" && !flags.yes) {
      const person = !output.json && !agentMode() && Boolean(process.stdin.isTTY);
      const title = await readGame(api, token, id).then(read => terminalText(read.title), () => "this game");
      if (!person) {
        throw new CliError("confirmation_required", `Withdrawing takes ${title} out of the jam and stops its review. Add --yes to withdraw it.`,
          EXIT.input, { next: `opengame jam withdraw${requested ? ` --game ${requested}` : ""} --yes` });
      }
      if (!await confirm(`Withdraw ${title} from the jam? Its place is freed, and opengame jam reenter puts it back while the jam is open.`)) {
        throw new CliError("cancelled", "Cancelled. Nothing changed.", EXIT.input);
      }
    }

    let raw: Record<string, unknown>;
    try { raw = await api.json(gameJamEntryApiPath(game, action), { token, method: "POST" }); }
    catch (error) {
      if (error instanceof ApiError && error.code === "api_unavailable") {
        throw new CliError("edit_unavailable", `This OpenGame server cannot change a jam entry from the CLI yet. Use your jam entries page: ${api.origin}/jam/entries`, 5, { retry: "after-fix" });
      }
      throw notAvailable(error);
    }
    const parsed = gameJamEntrySchema.safeParse(raw);
    if (!parsed.success) throw new CliError("invalid_response", "The entry was changed, but the answer could not be read. Check your jam entries page.", 5);
    const done = parsed.data;
    output.emit({ type: "result", command: "jam", data: { ...done, action, message: `${terminalText(done.message)}\n${done.url}` } });
  } finally { await api.close(); }
}

/** Enters a live game in the event --jam names, or changes the category it stands under. */
async function enterNamed(api: Api, token: string, id: string, wish: EventWish, action: string, flags: Flags, output: Output) {
  /* The game is read for its title, its id and whether it is live, and entered without them when
     the token may enter games and not read them. */
  const read = await readGame(api, token, id).catch(error => { if (error instanceof CliError && error.exitCode === EXIT.auth) return null; throw error; });
  const title = read ? terminalText(read.title) : "This game";
  const command = sameCommand(`opengame jam ${action}`, null, flags);
  const ready = await checkEntry(api, token, { wish, gameId: read?.id ?? id, title, genre: "live", command, nothing: "Nothing changed.",
    ...(read ? { live: read.publication?.state === "published" } : {}) }, output);
  return enterGame(api, token, read?.id ?? id, ready, title);
}

/** Takes the game out of the event --jam names, once a person or --yes has said so. */
async function leaveNamed(api: Api, token: string, id: string, wish: EventWish, _action: string, flags: Flags, output: Output) {
  const event = await readEvent(api, token, wish.key);
  if (!flags.yes) {
    const name = terminalText(event.name), title = await gameTitle(api, token, id);
    if (output.json || agentMode() || !process.stdin.isTTY) {
      throw new CliError("confirmation_required", `Withdrawing takes ${title} out of ${name}. It stays live in the marketplace. Add --yes to withdraw it.`,
        EXIT.input, { next: `${sameCommand("opengame jam withdraw", null, flags)} --jam ${event.key} --yes` });
    }
    if (!await confirm(`Withdraw ${title} from ${name}? It stays live in the marketplace, and you can enter it again while ${name} is open.`)) throw new CliError("cancelled", "Cancelled. Nothing changed.", EXIT.input);
  }
  return leaveEvent(api, token, id, event.key);
}

/** The server's game_not_found, said as readGame says it, since no read runs first now. */
function notAvailable(error: unknown): unknown {
  if (error instanceof ApiError && error.reason === "game_not_found") return new CliError("game_not_found", "This game is not available to your account or token. Run opengame games to see available games.", 3);
  return error;
}

/**
 * The body `opengame jam sponsors` sends: every track named with --sponsor, each with the email
 * and post the other two flags give it. `--sponsor none` names none. A detail left out is the
 * one the entry already holds for that track, which only the server can read, so a track newly
 * added without its email is refused there, in a sentence naming it. A track the entry holds and
 * the list leaves out is left only with --yes; without it the server names it and changes
 * nothing, since `--sponsor meshy` is easily typed to mean "add meshy".
 */
function sponsorsBody(flags: Flags): Record<string, { accountEmail?: string; postUrl?: string }> {
  if (typeof flags.sponsor !== "string") {
    throw new CliError("jam_answers_required", "Name every sponsor track the entry should be in with --sponsor, separated by commas, or --sponsor none to leave them all. opengame jams <slug> lists them.", EXIT.input, { next: "opengame jam --help" });
  }
  const keys = flags.sponsor.trim().toLowerCase() === "none" ? [] : [...new Set(flags.sponsor.split(",").map(key => key.trim().toLowerCase()).filter(Boolean))];
  /* An empty variable or a stray comma is not "none": leaving every track is said in words. */
  if (!keys.length && flags.sponsor.trim().toLowerCase() !== "none") {
    throw new CliError("invalid_flag", "Name the sponsor tracks with --sponsor, separated by commas, or --sponsor none to leave them all.", EXIT.input);
  }
  const emails = sponsorEmailsFlag(flags["sponsor-email"]), posts = sponsorPostsFlag(flags["sponsor-post"]);
  const stray = [...Object.keys(emails), ...Object.keys(posts)].map(key => key.toLowerCase()).filter(key => !keys.includes(key));
  if (stray.length) throw new CliError("invalid_flag", `Add ${stray[0]} to --sponsor before giving its details.`, EXIT.input);
  const find = (record: Record<string, string>, key: string) => Object.entries(record).find(([name]) => name.toLowerCase() === key)?.[1];
  return Object.fromEntries(keys.map(key => {
    const accountEmail = find(emails, key), postUrl = find(posts, key);
    return [key, { ...(accountEmail ? { accountEmail } : {}), ...(postUrl ? { postUrl } : {}) }];
  }));
}

/**
 * The body `opengame jam track` sends: the genre track named as the command's argument, and the
 * subgenre --subgenre names, or none. Without --subgenre the server keeps the game's when it is
 * under the new genre and drops it otherwise.
 */
function trackBody(value: string | undefined, flags: Flags): { track: string; subgenre?: string } {
  const track = value?.trim().toLowerCase();
  if (!track) {
    throw new CliError("jam_answers_required", "Name the genre track, as in opengame jam track rpg. opengame jams <slug> lists them.", EXIT.input, { next: "opengame jam --help" });
  }
  if (flags.subgenre === undefined) return { track };
  const subgenre = typeof flags.subgenre === "string" ? flags.subgenre.trim().toLowerCase() : "";
  if (!subgenre) throw new CliError("invalid_flag", "Name a subgenre with --subgenre, or --subgenre none to clear it.", EXIT.input);
  return { track, subgenre };
}

/** The genre this folder's opengame.json states, or null when it says auto, says none, or cannot be read. */
async function statedGenre(root: string): Promise<string | null> {
  try {
    const value = JSON.parse(await readFile(path.join(root, "opengame.json"), "utf8")) as { genre?: unknown };
    return typeof value.genre === "string" && value.genre.trim() && value.genre.trim().toLowerCase() !== "auto" ? value.genre.trim().toLowerCase() : null;
  } catch { return null; }
}
