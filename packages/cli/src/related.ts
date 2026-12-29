import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { EXIT, gameRelatedApiPath, gameRelatedSchema, manifestSchema, relatedHandle, relatedIdentifier, type GameRelated, type RelatedGame } from "@opengame/protocol";

/* The server reduces names with the same function before it resolves them. */
export { relatedIdentifier };
import { activeToken } from "./credentials";
import { withoutBom } from "./files";
import { linkedGameId, readGame } from "./games";
import { Api, ApiError } from "./http";
import { CliError, Output, agentMode, terminalText } from "./output";
import { confirm } from "./prompt";

/**
 * RELATED GAMES (8 Dec 2026): `opengame related`, the Related games list on a game's Details tab.
 * A link is a pair between two of the account's own games and shows on both pages, so linking
 * OG Warfare to OG Snipes puts each on the other's page; a link to a game that is not live yet
 * waits until it is. The server keeps the pairs and checks them,
 * and the API takes the whole set at once, so every change here is worked out from the set the
 * server just gave and sent back whole: add, remove, set and clear are this file's words, not
 * the API's.
 *
 * opengame.json can list them too (`related`). A deploy never sends the list with a build
 * (`withoutCover`); the first deploy of a game that is not live links them once, here
 * (`linkFromManifest`), and `opengame related --sync` makes the website match the file whenever
 * the creator asks.
 */

type Flags = Record<string, string | boolean>;

/** The game among `games` that `name` names, by game id, public id or slug. Never an address
 * that names a creator (`/@someone/og-snipes`): the CLI cannot tell whose handle that is, and
 * matched here by its slug alone it would become this account's game of the same slug. Such a
 * name goes to the server as typed, which refuses another creator's (review of #2868). */
function named(games: readonly RelatedGame[], name: string): RelatedGame | undefined {
  if (relatedHandle(name) !== null) return undefined;
  const key = relatedIdentifier(name);
  return games.find(game => game.gameId.toLowerCase() === key || game.publicId.toLowerCase() === key || (game.slug && game.slug.toLowerCase() === key));
}

/** What the server is sent for one name: the game id of a game it listed, or the name as typed,
 * so a refusal names what the creator wrote. */
function sendable(known: readonly RelatedGame[], name: string): string {
  return named(known, name)?.gameId ?? name.trim();
}

/** Whether `names` are exactly the games `current` lists, in any order: a link has no order,
 * and the page sorts its row by plays. A name the server did not list is never the same. */
export function sameRelated(current: readonly RelatedGame[], known: readonly RelatedGame[], names: readonly string[]): boolean {
  const ids = new Set<string>();
  for (const name of names) {
    const game = named(known, name);
    if (!game) return false;
    ids.add(game.gameId);
  }
  return ids.size === current.length && current.every(game => ids.has(game.gameId));
}

/** "OG Snipes and OG Shotguns". */
const titles = (games: readonly RelatedGame[]) => new Intl.ListFormat("en").format(games.map(game => terminalText(game.title)));

/** A game as one row: its title, the name to type for it, and whether players can see it yet. */
const row = (game: RelatedGame) => `  ${terminalText(game.title)}  ${terminalText(game.slug || game.publicId)}${game.shown ? "" : "  (not live yet)"}`;

/** The game's links and the account's games it could link, or null from a server before
 * 8 Dec 2026, which has no such route (the API's catch-all 404, or a 405 from Next). */
export async function readRelated(api: Api, token: string, gameId: string): Promise<GameRelated | null> {
  let raw: unknown;
  try { raw = await api.json(gameRelatedApiPath(gameId), { token }); }
  catch (error) {
    if (error instanceof ApiError && (error.code === "api_unavailable" || error.status === 405)) return null;
    throw error;
  }
  const parsed = gameRelatedSchema.safeParse(raw);
  if (!parsed.success) throw new CliError("invalid_response", "The game's related games could not be read. Try again.", 5);
  return parsed.data;
}

/** Replace the game's links with `related`, each a game id or a name the server resolves. */
async function saveRelated(api: Api, token: string, gameId: string, related: string[]): Promise<GameRelated> {
  const raw = await api.json(gameRelatedApiPath(gameId), { token, method: "PUT", body: { related } });
  const parsed = gameRelatedSchema.safeParse(raw);
  if (!parsed.success) throw new CliError("invalid_response", "The related games were saved, but the answer could not be read. Run opengame related to see them.", 5, { next: "opengame related" });
  return parsed.data;
}

/** `related` named as a creator types them, saved as the game's whole set: what `opengame publish
 * --related` uses for a release with no details step. An older server is said as one. */
export async function saveRelatedNames(api: Api, token: string, gameId: string, related: readonly string[]): Promise<GameRelated> {
  try { return await saveRelated(api, token, gameId, related.map(name => name.trim())); }
  catch (error) {
    if (error instanceof ApiError && (error.code === "api_unavailable" || error.status === 405)) {
      throw new CliError("edit_unavailable", "This OpenGame server cannot link related games from the CLI yet.", 5, { retry: "after-fix" });
    }
    throw error;
  }
}

const unavailable = (page: string) => new CliError("edit_unavailable",
  `This OpenGame server cannot change a game's related games from the CLI yet. Do it on the Details tab: ${page}`, 5, { retry: "after-fix" });

/**
 * The `related` list in opengame.json, read as the file has it, or undefined when it has none.
 * Read here rather than through loadManifest, so a publish or a sync is not stopped by some
 * other field the file has wrong; the list itself is still held to the manifest's own rule.
 */
export async function manifestRelated(root: string): Promise<string[] | undefined> {
  let value: unknown;
  try { value = JSON.parse(withoutBom(await readFile(join(root, "opengame.json"), "utf8"))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new CliError("manifest_unreadable", "Could not read opengame.json. Check that it is a regular file that contains valid JSON.");
  }
  const related = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).related : undefined;
  if (related === undefined) return undefined;
  const parsed = manifestSchema.shape.related.safeParse(related);
  if (!parsed.success) {
    throw new CliError("manifest_invalid", `related in opengame.json: ${parsed.error.issues[0]?.message ?? "list your other games by slug, public id or address."} Fix it, then run the command again.`, 1);
  }
  return parsed.data;
}

/**
 * `opengame related [add|remove|set|clear] [game...]`, and `--sync`. With no action it prints
 * the game's related games and the account's others it could link. Each change is sent as the
 * whole set the Details tab would save, and not asked about first, as the tab's Save is not: it
 * can be undone the same way. Clearing a live game's list is the exception, since every linked
 * page loses this game at once, so a person is asked and an agent says --yes.
 */
export async function relatedCommand(action: string | undefined, names: string[], root: string, flags: Flags, output: Output) {
  const actions = ["add", "remove", "set", "clear"];
  if (action !== undefined && !actions.includes(action)) {
    throw new CliError("arguments", `opengame related has no ${terminalText(action)}. Use opengame related add, remove or set with your games' slugs, or opengame related clear.`,
      EXIT.input, { next: "opengame related --help" });
  }
  if (flags.sync && action !== undefined) throw new CliError("conflicting_flags", `Use --sync or ${action}, not both. --sync makes the website match opengame.json.`, EXIT.input);
  if ((action === "add" || action === "remove" || action === "set") && !names.length) {
    throw new CliError("arguments", `Name the games to ${action === "set" ? "link" : action}, as in opengame related ${action} og-snipes. Run opengame related to see your games.`, EXIT.input, { next: "opengame related" });
  }
  if ((action === "clear" || action === undefined) && names.length) {
    throw new CliError("arguments", action === "clear" ? "opengame related clear takes no games." : "Say what to do with those games: opengame related add, remove or set.", EXIT.input, { next: "opengame related --help" });
  }
  /* The file first, so a list it has wrong costs no request. */
  const wanted = flags.sync ? await manifestRelated(root) : undefined;
  const api = new Api();
  try {
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
    const token = active.token;
    api.tokenSource = active.source;
    const requested = typeof flags.game === "string" ? flags.game : undefined;
    const id = requested ?? await linkedGameId(api, token, root);
    if (!id) throw new CliError("not_linked", "Run this in a linked folder, or name the game with opengame related --game <id>.", EXIT.input);
    /* Both at once: the game read checks the id and names the Details tab for a server that has
       no related route, and the related read is the one that matters. */
    const [game, read] = await Promise.allSettled([readGame(api, token, id), readRelated(api, token, id)]);
    if (game.status === "rejected") throw game.reason;
    const page = `${api.origin}/settings/games/${encodeURIComponent(game.value.publicId)}`;
    if (read.status === "rejected") throw read.reason;
    if (!read.value) throw unavailable(page);
    const before = read.value;
    const known = [...before.related, ...(before.choices ?? [])];
    const linked = new Set(before.related.map(link => link.gameId));
    /* On somebody else's game the games to link are its owner's public ones, which is what the server listed. */
    const shared = game.value.role !== undefined && game.value.role !== "owner";

    if (flags.sync && wanted === undefined) {
      output.emit({ type: "result", command: "related", data: { ...before, changed: [], message: `opengame.json lists no related games, so nothing changed. Add "related": ["og-snipes"] to it, naming your other games by slug, then run opengame related --sync again.\n${before.url}` } });
      return;
    }
    if (!flags.sync && action === undefined) {
      const others = (before.choices ?? []).filter(choice => !linked.has(choice.gameId));
      const linkedLines = before.related.length ? [`Related games (${before.related.length} of ${before.max}):`, ...before.related.map(row)] : ["No related games yet."];
      /* A token pinned to one game is not shown the account's other games, so it is not told there are none. */
      const otherLines = !before.choices ? ["", "This token is pinned to one game, so it cannot list your other games or change these. opengame login can."]
        : others.length ? ["", shared ? "The owner's public games it can link to:" : "Your other games you can link:", ...others.map(row)]
          : before.related.length ? [] : ["", shared ? "Its owner has no other public games to link yet." : "You have no other games to link yet."];
      const waiting = before.related.length && !before.live ? "\nThey show on this game's page once it is live, and it on theirs." : "";
      output.emit({ type: "result", command: "related", data: { ...before,
        message: [...linkedLines, ...otherLines].join("\n") + `${waiting}\n\nChange them with opengame related add, remove, set or clear.\n${before.url}` } });
      return;
    }

    let next: string[];
    if (flags.sync) next = wanted!.map(name => sendable(known, name));
    else if (action === "clear") next = [];
    else if (action === "set") next = [...new Set(names.map(name => sendable(known, name)))];
    else if (action === "add") {
      next = before.related.map(link => link.gameId);
      for (const name of names) {
        const value = sendable(known, name);
        if (!next.includes(value)) next.push(value);
      }
    } else {
      /* A name that is one of the account's games and simply not linked is already removed; one
         that names no game at all is a typo, and is said rather than passed over. */
      /* Without choices (a pinned token) a name that is not linked cannot be told from a typo. */
      const unknown = before.choices ? names.filter(name => !named(known, name)) : [];
      if (unknown.length) {
        throw new CliError("invalid_related", `${unknown.slice(0, 3).map(name => `“${terminalText(name.trim())}”`).join(", ")} ${unknown.length === 1 ? `is not one of ${shared ? "the owner's public" : "your"} games` : `are not ${shared ? "the owner's public" : "your"} games`}. Run opengame related to see them. Nothing changed.`, EXIT.input, { next: "opengame related" });
      }
      const gone = new Set(names.flatMap(name => named(known, name)?.gameId ?? []));
      next = before.related.map(link => link.gameId).filter(gameId => !gone.has(gameId));
    }
    if (next.length > before.max) {
      throw new CliError("invalid_related", `A game can be linked to up to ${before.max} related games, and that would be ${next.length}. Take some out, then try again. Nothing changed.`, EXIT.input, { next: "opengame related" });
    }
    if (sameRelated(before.related, known, next)) {
      output.emit({ type: "result", command: "related", data: { ...before, changed: [],
        message: `${before.related.length ? `Already related to ${titles(before.related)}` : "No related games already"}, so nothing changed.\n${before.url}` } });
      return;
    }
    /* Emptying a live game's list takes this game off every linked page at once. */
    if (!next.length && before.live && before.related.length && !flags.yes) {
      const person = !output.json && !agentMode() && Boolean(process.stdin.isTTY);
      const how = flags.sync ? "opengame related --sync --yes" : "opengame related clear --yes";
      if (!person) {
        throw new CliError("confirmation_required", `This game is live. Clearing its related games takes it off the pages of ${titles(before.related)} now. Add --yes to clear them.`,
          EXIT.input, { next: how });
      }
      if (!await confirm(`Clear this game's related games? It comes off the pages of ${titles(before.related)} now.`)) {
        throw new CliError("cancelled", "Cancelled. Nothing changed.", EXIT.input);
      }
    }

    let done: GameRelated;
    try { done = await saveRelated(api, token, before.gameId, next); }
    catch (error) {
      if (error instanceof ApiError && (error.code === "api_unavailable" || error.status === 405)) throw unavailable(page);
      throw error;
    }
    const added = done.related.filter(link => !linked.has(link.gameId));
    const kept = new Set(done.related.map(link => link.gameId));
    const removed = before.related.filter(link => !kept.has(link.gameId));
    const changes = [added.length ? `Linked ${titles(added)}.` : "", removed.length ? `Unlinked ${titles(removed)}.` : ""].filter(Boolean).join(" ");
    const waiting = done.related.filter(link => !link.shown);
    const shows = !done.live ? (done.related.length ? " They show on this game's page once it is live, and it on theirs." : "")
      : `${changes ? " Players see the change now." : ""}${waiting.length ? ` ${titles(waiting)} ${waiting.length === 1 ? "shows" : "show"} once ${waiting.length === 1 ? "it is" : "they are"} live.` : ""}`;
    output.emit({ type: "result", command: "related", data: { ...done, added: added.map(link => link.publicId), removed: removed.map(link => link.publicId),
      message: `${changes || "Saved."}${shows}\n${done.related.length ? `Related now: ${titles(done.related)}.` : "No related games now."}\n${done.url}` } });
  } finally { await api.close(); }
}

/** What the CLI does with opengame.json's list, read against the website's: nothing when they
 * name the same games, `apply` for a game that is not live and has no links yet, and `differs`
 * otherwise, since links set on the website, or on a live game, are the creator's and only
 * `opengame related --sync` replaces them with the file's. The one rule for deploy and publish. */
function fileRule(before: GameRelated, wanted: readonly string[]): "same" | "apply" | "differs" {
  const known = [...before.related, ...(before.choices ?? [])];
  if (sameRelated(before.related, known, wanted)) return "same";
  return before.live || before.related.length ? "differs" : "apply";
}

const differs = (who: string) => `opengame.json lists different related games from the website's. ${who} leaves them as they are; run opengame related --sync to make the website match the file.`;
const LATER = "Then run opengame related --sync, or link them when you confirm the game's details to publish it.";
const OLDER = "The related games in opengame.json are not linked yet: this OpenGame server cannot link them from the CLI. Link them on the game's Details tab, or when you confirm its details to publish it.";

/** One line for a save or a read of the file's list that did not go through. The server's own
 * sentence says why a 403 was refused (a token without submit, or one pinned to a game), and an
 * invalid list names the game, whose fix is in the file. */
function notLinked(error: unknown): string {
  if (error instanceof ApiError && error.code === "invalid_related") return `The related games in opengame.json are not linked: ${error.message} Fix related in opengame.json, then run opengame related --sync.`;
  if (error instanceof ApiError && error.status === 403) return `The related games in opengame.json are not linked yet. ${error.message} ${LATER}`;
  return `The related games in opengame.json are not linked yet: the request did not go through. ${LATER}`;
}

/**
 * The first deploy's part (deploy.ts): link the games opengame.json lists, once, before anything
 * is live. A deploy must never change what players see, so this saves only for a game that is
 * not live and has no links yet, which a new game is; a link to a game that is not live shows on
 * no page until it is, so the save changes nothing anyone sees today. For a game that has links
 * already, or is live, a list that differs is said with the command that applies it.
 *
 * Never fails the deploy: a token that may only deploy or is pinned to one game (403), a server
 * before the route, a name the server refuses or a dropped read each end in one line saying how
 * to link them.
 */
export async function linkFromManifest(api: Api, token: string, gameId: string, wanted: readonly string[], output: Output): Promise<void> {
  try {
    const before = await readRelated(api, token, gameId);
    if (!before) { output.emit({ type: "notice", code: "related_not_linked", message: OLDER }); return; }
    const rule = fileRule(before, wanted);
    if (rule === "same") return;
    if (rule === "differs") { output.emit({ type: "notice", code: "related_differs", message: differs("A deploy") }); return; }
    const known = [...before.related, ...(before.choices ?? [])];
    const done = await saveRelated(api, token, gameId, wanted.map(name => sendable(known, name)));
    if (done.related.length) {
      output.emit({ type: "notice", code: "related_linked", message: `Linked ${titles(done.related)}, as opengame.json lists. Each shows on the other's page once both are live.` });
    }
  } catch (error) {
    output.emit({ type: "notice", code: "related_not_linked", message: notLinked(error) });
  }
}

/**
 * The list `opengame publish` sends from opengame.json when it was given no --related, under the
 * deploy's rule: only for a game that is not live and has no links yet. Otherwise nothing, so a
 * publish never puts back links the creator changed on the Details tab, and a file that differs
 * is said. Undefined also for a token pinned to one game (its read has no `choices`), which may
 * not change links, so the file's list cannot stop the publish; and for any read that fails, said
 * in one line. The publish goes on either way.
 */
export async function publishFromManifest(api: Api, token: string, gameId: string, wanted: readonly string[], output: Output): Promise<string[] | undefined> {
  let before: GameRelated | null;
  try { before = await readRelated(api, token, gameId); }
  catch (error) { output.emit({ type: "notice", code: "related_not_linked", message: notLinked(error) }); return undefined; }
  if (!before) { output.emit({ type: "notice", code: "related_not_linked", message: OLDER }); return undefined; }
  const rule = fileRule(before, wanted);
  if (rule === "same") return undefined;
  if (rule === "differs") { output.emit({ type: "notice", code: "related_differs", message: differs("Publishing") }); return undefined; }
  if (!before.choices) {
    output.emit({ type: "notice", code: "related_not_linked", message: "The related games in opengame.json are not linked yet: a token pinned to one game can't change related games. Run opengame related --sync with opengame login, or link them on the game's Details tab." });
    return undefined;
  }
  return wanted.map(name => sendable([...before.related, ...before.choices!], name));
}
