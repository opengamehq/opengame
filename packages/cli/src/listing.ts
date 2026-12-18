import { EXIT, GAME_LISTINGS, gameListingApiPath, gameListingSchema, type GameListing, type GameListingAnswer } from "@opengame/protocol";
import { activeToken } from "./credentials";
import { gameIdentifier, linkedGameId, readGame } from "./games";
import { Api, ApiError } from "./http";
import { CliError, Output, terminalText } from "./output";

type Flags = Record<string, string | boolean>;

/**
 * `opengame listing [public|unlisted]`: Visibility on the game's Details tab, from a terminal.
 * With no argument it prints the game's listing; with one it sets it.
 *
 * Public is on the gallery, the creator's profile and the jam lists. Unlisted is playable by
 * anybody with the link and counted like any other game, and on none of those. Private is not a
 * listing: a game that is not published is private, and `opengame unpublish` makes a live one so.
 * The choice is kept across an unpublish, and it can be made before the first publish, which is
 * how `opengame publish --unlisted` publishes a game that is never listed for a moment.
 *
 * Nothing here decides whether the change is allowed. The server refuses a game with a live jam
 * entry, in the page's words, which this prints as they come. Neither choice takes anything away
 * from a player who has the link, so neither asks for --yes.
 */
export async function listingCommand(choice: string | undefined, extra: string[], root: string, flags: Flags, output: Output) {
  if (extra.length) throw new CliError("arguments", "opengame listing takes one word, public or unlisted, and runs in the linked folder. Name another game with --game.", EXIT.input, { next: "opengame listing --help" });
  const listing = choice === undefined ? undefined : parseListing(choice);
  const api = new Api();
  try {
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
    const token = active.token;
    api.tokenSource = active.source;
    const requested = typeof flags.game === "string" ? flags.game : undefined;
    const id = requested ?? await linkedGameId(api, token, root);
    if (!id) throw new CliError("not_linked", "Run this in a linked folder, or name the game with opengame listing --game <id>.", EXIT.input);
    /* The listing route takes either identifier and finds the game under the token's owner, so it
       is asked directly. Reading the game first, for its title, needs `read` or `deploy`, while a
       change of listing needs only `submit` (lib/platform/listing.ts), so a submit-only token was
       refused by the read before the write it may make was sent (Greptile P1 on the public
       mirror, #177 to #180, which held the routine release for hours). The title is only
       for the sentence, so a token that may not read it gets the public id there instead. */
    const answer = listing === undefined ? await readListing(api, token, gameIdentifier(id)) : await setListing(api, token, gameIdentifier(id), listing);
    const title = await readGame(api, token, answer.gameId).then(game => game.title, () => null);
    const said = listing === undefined || answer.changed ? answer.message : `It was already ${answer.listing}. ${answer.message}`;
    output.emit({ type: "result", command: "listing", data: { ...answer, title,
      message: `${terminalText(title ?? answer.publicId)} is ${answer.visibility === "published" ? answer.listing : `private, set to go ${answer.listing} once published`}. ${terminalText(said)}\n${answer.url}` } });
  } finally { await api.close(); }
}

/** `public` or `unlisted`, as typed, in any case. */
export function parseListing(value: string): GameListing {
  const lower = value.trim().toLowerCase();
  if ((GAME_LISTINGS as readonly string[]).includes(lower)) return lower as GameListing;
  if (lower === "private") throw new CliError("invalid_flag", "Private is not a listing. A game is private until you publish it, and opengame unpublish makes a live game private.", EXIT.input, { next: "opengame unpublish" });
  throw new CliError("invalid_flag", "Use opengame listing public or opengame listing unlisted.", EXIT.input);
}

/** Set the game's listing. `publish --unlisted` calls it before it publishes. */
export async function setListing(api: Api, token: string, gameId: string, listing: GameListing): Promise<GameListingAnswer> {
  return parsed(await call(() => api.json(gameListingApiPath(gameId), { token, method: "POST", body: { listing } }), api));
}

/** The game's listing as it stands. `publish --unlisted` reads it to know when to set it. */
export async function readListing(api: Api, token: string, gameId: string): Promise<GameListingAnswer> {
  return parsed(await call(() => api.json(gameListingApiPath(gameId), { token }), api));
}

async function call(send: () => Promise<Record<string, unknown>>, api: Api): Promise<Record<string, unknown>> {
  try { return await send(); }
  catch (error) {
    /* A server from before the route answers the API's catch-all 404, which the client names as
       the whole API being absent. It is only this route, and the game's page has the choice. */
    if (error instanceof ApiError && error.code === "api_unavailable") {
      throw new CliError("listing_unavailable", `This OpenGame server cannot change a game’s listing from the CLI yet. Use Visibility on the game’s Details tab: ${api.origin}/settings/games`, 5, { retry: "after-fix" });
    }
    // readGame's words, which this command printed when it read the game first.
    if (error instanceof ApiError && error.reason === "game_not_found") throw new CliError("game_not_found", "This game is not available to your account or token. Run opengame games to see available games.", 3);
    throw error;
  }
}

function parsed(raw: Record<string, unknown>): GameListingAnswer {
  const answer = gameListingSchema.safeParse(raw);
  if (!answer.success) throw new CliError("invalid_response", "The listing could not be read. Run opengame listing again to see where it stands.", 5, { next: "opengame listing" });
  return answer.data;
}
