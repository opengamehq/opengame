import { setTimeout as sleep } from "node:timers/promises";
import { GAME_GENRE_SLUGS as GENRE_SLUGS, LIMITS } from "@opengame/shared";
import { pollDelayMs } from "@opengame/shared/poll-backoff";
import { BANNER_STYLE_CHOICES, EXIT, SUBMISSION_OPEN, deploymentPath, gameDetailsApiPath, gameDetailsSchema, submissionSchema, xPostUrl,
  type CreatorGame, type GameEventEntry, type OperationSummary, type Submission } from "@opengame/protocol";
import { trustedBrowserUrl } from "./browser";
import { activeToken } from "./credentials";
import { linkedGameId, readGame, refuseRemoved } from "./games";
import { Api, ApiError } from "./http";
import { CliError, Output, terminalText } from "./output";
import { noReviewOf } from "./operation";
import { emitReview, followReview, reviewLine } from "./submit";
import { playersFlags } from "./auto";
import { manifestRelated, publishFromManifest, saveRelatedNames } from "./related";
import { afterPublish, checkEntry, eventFlag, folderGenre, sameCommand, withEntry, enterNow, afterTheGameIsLive, type KnownGenre, type ReadyEntry } from "./events";

type Flags = Record<string, string | boolean>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const list = (value: string | boolean | undefined) => typeof value === "string" ? value.split(",").map(v => v.trim()).filter(Boolean) : [];

/** What the server takes (lib/platform/one-flow.ts, `ownerAnswersSchema`). Left out, each is
 * what the deploy's page would have sent had its Confirm and publish been pressed as it was. */
export interface PublishAnswers {
  title?: string; tagline?: string; description?: string; keepOwnWords?: boolean;
  genre?: string; subgenre?: string | null; controller?: boolean;
  /** How the game is played (17 Nov 2026), as opengame.json's `players` says it. */
  players?: { mode: "single" } | { mode: "private" | "online"; min: number; max: number };
  /** How the game's house banner is drawn (22 Nov 2026). */
  bannerStyle?: BannerStyleChoice;
  /** The creator's other games to link it to (8 Dec 2026), each by slug, public id or address:
   * the whole set, as `opengame related set` sends it. Absent leaves the links as they are. */
  related?: string[];
  jam?: { track: string; models: string[]; sponsors: string[]; sponsorEmails: Record<string, string>;
    /** A link to a post on X for each sponsor track that asks for one (Meshy's, 26 Nov 2026). */
    sponsorPosts: Record<string, string> } | null;
}

export type BannerStyleChoice = (typeof BANNER_STYLE_CHOICES)[number];

/** `--banner-style`, for publish, deploy --publish and details alike: one of the two the
 * server takes, refused here so a typo costs no request. */
export function bannerStyleFlag(value: string | boolean): BannerStyleChoice {
  if (typeof value === "string" && (BANNER_STYLE_CHOICES as readonly string[]).includes(value)) return value as BannerStyleChoice;
  throw new CliError("invalid_flag", "Use --banner-style directed or --banner-style classic. Directed is art directed in several passes; classic is one picture made from the game's frames.", EXIT.input);
}

/** The flags `publish` and `deploy --publish` share, read into answers. Refused here when a
 * value cannot be one the server takes, before anything is sent. */
export function publishAnswers(flags: Flags): PublishAnswers {
  const answers: PublishAnswers = {};
  for (const field of ["title", "tagline", "description"] as const) if (typeof flags[field] === "string") answers[field] = flags[field] as string;
  if (flags["keep-words"]) answers.keepOwnWords = true;
  /* No auto here: leaving the flag out is Auto where the deploy left the genre to it, and keeps
     the genre the creator deployed with otherwise, which is what the page starts on. */
  if (typeof flags.genre === "string") {
    if (!(GENRE_SLUGS as readonly string[]).includes(flags.genre)) throw new CliError("invalid_flag", `Use --genre with one of ${GENRE_SLUGS.join(", ")}. Leave it out to keep the genre the game was deployed with, or review's choice when that was Auto.`, EXIT.input);
    answers.genre = flags.genre;
  }
  if (typeof flags.subgenre === "string") answers.subgenre = flags.subgenre === "none" ? null : flags.subgenre;
  if (typeof flags.controller === "string") {
    if (flags.controller !== "yes" && flags.controller !== "no") throw new CliError("invalid_flag", "Use --controller yes or --controller no.", EXIT.input);
    answers.controller = flags.controller === "yes";
  }
  // Auto is what leaving the flags out already means: what opengame.json said, or review's reading.
  const players = playersFlags(flags);
  if (players !== undefined && players !== "auto") answers.players = players;
  if (flags["banner-style"] !== undefined) answers.bannerStyle = bannerStyleFlag(flags["banner-style"]);
  if (flags.related !== undefined) {
    const related = [...new Set(list(flags.related))];
    if (!related.length) throw new CliError("invalid_flag", "Name your other games with --related, separated by commas, as in --related og-snipes,og-shotguns.", EXIT.input);
    if (related.length > LIMITS.catalogue.relatedGamesMax) throw new CliError("invalid_related", `A game can be linked to up to ${LIMITS.catalogue.relatedGamesMax} related games. Name fewer with --related.`, EXIT.input);
    answers.related = related;
  }
  const jamFlags = ["track", "models", "sponsor", "sponsor-email", "sponsor-post"].filter(name => flags[name] !== undefined);
  if (flags["no-jam"] && jamFlags.length) throw new CliError("conflicting_flags", `Use --no-jam to publish to the gallery, or ${jamFlags.map(f => `--${f}`).join(", ")} to enter the jam, not both.`, EXIT.input);
  if (flags["no-jam"]) answers.jam = null;
  else if (jamFlags.length) {
    if (typeof flags.track !== "string") throw new CliError("jam_answers_required", "Name the jam track with --track. opengame jams <slug> lists them.", EXIT.input);
    const sponsors = list(flags.sponsor);
    const sponsorEmails = sponsorEmailsFlag(flags["sponsor-email"]);
    const missing = sponsors.filter(sponsor => !sponsorEmails[sponsor]);
    if (missing.length) throw new CliError("jam_answers_required", `Add the email of the account you used at ${missing.join(" and ")}, so its team can verify the entry: --sponsor-email ${missing[0]}=you@example.com.`, EXIT.input);
    answers.jam = { track: flags.track, models: list(flags.models), sponsors, sponsorEmails, sponsorPosts: sponsorPostsFlag(flags["sponsor-post"]) };
  }
  return answers;
}

/** `--sponsor-email sponsor=email`: comma separated pairs, split at the first "=", so an
 * address with one of its own keeps the rest of it. */
export function sponsorEmailsFlag(value: string | boolean | undefined): Record<string, string> {
  const emails: Record<string, string> = {};
  for (const pair of list(value)) {
    const at = pair.indexOf("=");
    const sponsor = at < 0 ? "" : pair.slice(0, at).trim(), email = at < 0 ? "" : pair.slice(at + 1).trim();
    if (!sponsor || !email) throw new CliError("invalid_flag", "Use --sponsor-email sponsor=email, separated by commas for several, as in --sponsor-email fal=you@example.com.", EXIT.input);
    emails[sponsor] = email;
  }
  return emails;
}

/**
 * `--sponsor-post sponsor=link`, read the way `--sponsor-email` is: comma separated pairs,
 * split at the first "=". Each link is written the one way the server stores it
 * (`https://x.com/<handle>/status/<id>`), so a `twitter.com` link or one with `?s=20` on the
 * end is taken, and anything that is not one post on X is refused before a request is made.
 * Whether a track needs a post at all is the server's to say: it holds the answers against the
 * game's standing entry, which an update of an entered game keeps along with its link, and
 * refuses a new entry without one in a sentence naming this flag. A copy of that rule here read
 * the wrong submission for an entered game's update and refused what the server takes
 * (review, 26 Nov 2026), so there is none.
 */
export function sponsorPostsFlag(value: string | boolean | undefined): Record<string, string> {
  const posts: Record<string, string> = {};
  for (const pair of list(value)) {
    const at = pair.indexOf("=");
    const sponsor = at < 0 ? "" : pair.slice(0, at).trim(), link = at < 0 ? "" : pair.slice(at + 1).trim();
    if (!sponsor || !link) throw new CliError("invalid_flag", `Use --sponsor-post sponsor=link, separated by commas for several, as in --sponsor-post meshy=${EXAMPLE_POST}.`, EXIT.input);
    const post = xPostUrl(link);
    if (!post) throw new CliError("invalid_flag", `${link} is not a link to a post on X. Copy the post’s own link, which looks like ${EXAMPLE_POST}.`, EXIT.input);
    posts[sponsor] = post;
  }
  return posts;
}
const EXAMPLE_POST = "https://x.com/you/status/123";

/**
 * `opengame publish`: confirm the details of a release that passed review and put it live, as
 * Confirm and publish does on the deploy's page, through the same confirmation on the server.
 * Nobody attests to anything since 16 Nov 2026, so the step that kept publishing in a browser is
 * a form of details, which flags answer. The linked game's newest review, or --game's; --release
 * names which, and is refused when that is not the one waiting. With --wait it follows a review
 * still running and publishes the moment it passes. It then follows the publication until the
 * game is live and prints the address to share.
 */
export async function publishCommand(root: string, flags: Flags, output: Output) {
  const api = new Api();
  try {
    const wish = eventFlag(flags);
    const answers = publishAnswers(flags);
    unlistedAlone(flags);
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
    const token = active.token;
    api.tokenSource = active.source;
    const release = typeof flags.release === "string" ? flags.release.toLowerCase() : null;
    if (release !== null && !uuid.test(release)) throw new CliError("invalid_release", "Use the releaseId from opengame status --json with --release.", EXIT.input);
    const requested = typeof flags.game === "string" ? flags.game : undefined;
    const id = requested ?? await linkedGameId(api, token, root);
    if (!id) throw new CliError("not_linked", "Run this in a linked folder, or name the game with opengame publish --game <id>.", EXIT.input);
    /* `--jam` is checked before anything is published or changed, so an answer it lacks costs
       nothing. */
    let ready: ReadyEntry | null = null;
    if (wish) {
      const game = await readGame(api, token, id);
      refuseRemoved(game, !requested);
      ready = await checkEntry(api, token, { wish, gameId: game.id, title: terminalText(game.title), genre: await publishGenre(root, answers, Boolean(requested), game),
        command: sameCommand("opengame publish", root, flags), nothing: "Nothing was published." }, output);
    }
    /* Without --related, the folder's own game publishes with the list its opengame.json gives,
       under the deploy's rule (publishFromManifest): only for a game that is not live and has no
       links yet, so links the creator set on the Details tab are never put back by a publish.
       Never for a game named with --game: the folder's file is about another game then. */
    const wanted = answers.related === undefined && !requested ? await manifestRelated(root) : undefined;
    const fromFile = wanted ? await publishFromManifest(api, token, id, wanted, output) : undefined;
    if (fromFile) answers.related = fromFile;
    const unlist = flags.unlisted ? await publishUnlisted(api, token, id, output) : null;
    const result = await publishGame(api, token, id, { release, answers, wait: Boolean(flags.wait), output, unlist, ...(fromFile ? { relatedFromFile: true } : {}), ...(ready ? { enter: live => enterNow(api, token, live, flags, output, ready) } : {}) })
      .catch((error: unknown) => { throw withEntry(error, ready, publishAgain(root, flags, !requested)); });
    output.emit({ type: "result", command: "publish", data: await afterPublish(api, token, result, flags, output, ready) });
  } finally { await api.close(); }
}

/** How a publish that stopped goes on, before its event flags: the same one, the same without the
 * release it named, or a fixed build from this folder, when it is this folder's game. */
export function publishAgain(root: string, flags: Flags, here: boolean): { again: string; newest: string; redeploy: string } {
  const { release: _release, ...newest } = flags;
  return { again: sameCommand("opengame publish", root, { ...flags, wait: true }), newest: sameCommand("opengame publish", root, { ...newest, wait: true }),
    redeploy: sameCommand("opengame deploy", here ? root : null, { publish: true }) };
}

/** The genre a publish will file the game under, as far as this machine can tell. `--genre` is only
 * sent for a first publish, so a live game's is the server's. A game named with --game that is not
 * live is not this folder's, and its deploy may have left the genre to review. */
async function publishGenre(root: string, answers: PublishAnswers, elsewhere: boolean, game: CreatorGame): Promise<KnownGenre> {
  if (game.publication?.state === "published") return "live";
  if (answers.genre) return { slug: answers.genre, from: "flag", sure: true };
  /* Another folder's game, waiting to be published: nothing here says its genre, so the server's
     word on it is taken, and --genre is the way past it. */
  if (elsewhere) return game.submission?.state === "awaiting_details" ? { slug: null, from: "release", sure: false } : null;
  const slug = await folderGenre(root);
  if (slug === null || slug === "auto") return slug;
  /* A deploy still being checked carries the file's genre, and the server's word is about the
     release before it. */
  const operation = game.latestOperation;
  return operation && IN_FLIGHT.includes(operation.state) ? { slug, from: "file", sure: false } : { slug, from: "release", sure: false };
}

/** The jam's flags ask for a jam entry, and a jam lists only public games, so --unlisted beside
 * one is refused before anything is sent (the database refuses the entry too). */
export function unlistedAlone(flags: Record<string, string | boolean>): void {
  if (!flags.unlisted) return;
  const jam = ["jam", "track", "models", "sponsor", "sponsor-email", "sponsor-post"].find(name => flags[name] !== undefined);
  if (jam) throw new CliError("conflicting_flags", `Use --unlisted or --${jam}, not both. A jam lists only public games, so an unlisted game cannot enter one.`, EXIT.input);
}

/**
 * --unlisted. A game that is not live yet is made unlisted before it publishes, so it goes live
 * unlisted and is never listed for a moment. A live game is already on the lists, so it is
 * unlisted only once its publish has gone through: the returned step, which the caller hands to
 * `publishGame` as `unlist`, so a publish that is refused leaves the game as it was. The choice is the game's
 * (opengame listing), so it is kept for the next publish too, and a publish without the flag never
 * makes an unlisted game public. Null when there is nothing left to do after.
 *
 * The step after takes the publish's result and gives it back with the listing as it now stands.
 * The result was read before the game came off the lists, so its `live.listed` still said true
 * for a game that had just been unlisted. And a step that fails used to throw the listing's error
 * alone: the release was live by then, and a jam entry's refusal, which opens "Nothing changed",
 * read as a publish that had not happened, so somebody would publish again rather than fix the
 * listing. It still fails, because the game is not what --unlisted asked for, but the way a
 * banner style that could not be saved after a publish does (saveBannerStyle): the publish's own
 * sentence with its release and address first, then why the listing did not change, and the
 * command that finishes the job. Both from Greptile's review of the public mirror, #177 to #180.
 */
export async function publishUnlisted(api: Api, token: string, gameId: string, output: Output): Promise<((published: Published) => Promise<Published>) | null> {
  const { readListing, setListing } = await import("./listing");
  const now = await readListing(api, token, gameId);
  if (now.listing === "unlisted") return null;
  const unlist = async () => {
    const saved = await setListing(api, token, gameId, "unlisted");
    output.emit({ type: "notice", code: "listing_unlisted", message: saved.visibility === "published"
      ? "This game is unlisted now: only people with the link can play it."
      : "This game goes live unlisted: only people with the link can play it. Run opengame listing public to put it on the gallery later." });
    return saved;
  };
  if (now.visibility !== "published") { await unlist(); return null; }
  return async published => {
    const next = `opengame listing unlisted --game ${gameId}`;
    let listed: boolean;
    try { listed = (await unlist()).listed; }
    catch (error) {
      /* A refusal the server answered changed nothing; a timeout or a server error may have, so
         that one says to look. The server's own "Nothing changed." is about the listing, and
         beside a publish that went through it reads as though the publish had not. */
      const refused = error instanceof ApiError && error.status < 500;
      const why = error instanceof CliError ? ` ${terminalText(error.message).replace(/^Nothing changed\.\s*/, "")}` : "";
      throw new CliError(error instanceof CliError ? error.code : "listing_not_changed",
        `${published.message} ${refused ? "It is still on the gallery: it could not be unlisted." : "It may still be on the gallery: unlisting it did not finish."}${why} Run ${next} to ${refused ? "try again" : "make sure"}.`,
        error instanceof CliError ? error.exitCode : EXIT.server, { next, ...(error instanceof CliError && error.retry ? { retry: error.retry } : {}),
          // A rate limit's wait is the server's, and a script retrying the listing needs it.
          ...(error instanceof CliError && error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}) });
    }
    const live = published.live && { ...published.live, listed };
    const submission = { ...published.submission, live: published.submission.live && { ...published.submission.live, listed } };
    return { ...published, live, submission };
  };
}

/** The result `publish` prints, and `deploy --publish` adds its deploy's fields to. `version`
 * is the number players see for the live release, when the server says it. `already` is a
 * release that was live before this command ran, so nothing was published by it. `releaseId`
 * is the release this command acted on, which its message names too: an agent reading only
 * "published" cannot tell an update from the version that was live before it. */
export interface Published { submission: Submission; done: boolean; url: string; live: Submission["live"]; next: string | null; message: string;
  /** The live release's number as players read it, "1.2", or null when the server does not say. */
  release: string | null;
  /** The server's older count, kept in --json for scripts that read it; never printed. */
  version: number | null; already: boolean; releaseId: string;
  /** The entry made in a jam or fest once the game was live (events.ts). Absent when there was none. */
  entry?: GameEventEntry }

/** A deploy still on its way to review: uploading, queued or being checked. */
const IN_FLIGHT: readonly OperationSummary["state"][] = ["uploading", "queued", "checking"];

/**
 * The game's newest deploy, when it is newer than the review the game reports. The game read
 * names its newest standing review, and an update still being checked has none yet, so the
 * review it names is the version before: on 18 Nov 2026 `opengame publish` run during a
 * queued update answered "SUB-1455: published", the first version's result, which reads as
 * the update being live. A deploy that failed or expired is not on its way anywhere.
 */
function newerDeploy(game: CreatorGame): OperationSummary | null {
  const operation = game.latestOperation;
  if (!operation || operation.state === "failed" || operation.state === "expired") return null;
  if (IN_FLIGHT.includes(operation.state)) return operation;
  return operation.releaseId && operation.releaseId !== game.submission?.releaseId ? operation : null;
}

/** " Version 3 stays live until then." when the game is live, with its number when the server
 * says it; nothing for a game that is not live. `tail` ends the sentence. */
function liveNow(game: CreatorGame, tail = " until then"): string {
  const live = game.publication;
  if (live?.state !== "published") return "";
  return `${live.release ? ` Version ${live.release}` : " The version players have now"} stays live${tail}.`;
}

/**
 * What to say while the newest deploy is not reviewed yet, and the command that moves it on.
 * An update of a live game goes live by itself once review passes (one-flow.ts), so only a
 * first publish is told to wait on publish.
 */
function stillComing(game: CreatorGame, operation: OperationSummary, line: string, said: NoReview | null = null): CliError {
  if (said) return notReviewed(game, said, `${short(operation.releaseId)} is still being checked, and it will not be sent to review when they pass.`);
  const updating = game.publication?.state === "published";
  const then = updating ? " It goes live by itself once it passes review. Run opengame status --watch to follow it."
    : " Run opengame publish --wait to publish it the moment it passes review.";
  return new CliError("review_pending", `${line}${liveNow(game)}${then}`, 5,
    { retry: "later", next: updating ? "opengame status --watch" : "opengame publish --wait" });
}

const short = (id: string | null | undefined) => id ? `Release ${id.slice(0, 8)}` : "Your newest deploy";

type NoReview = NonNullable<OperationSummary["noReview"]>;

/**
 * A release the server will not send to review, so one that cannot go live by itself, said in
 * its deploy page's words with the version that stays live. After a jam's close an entered
 * game's new builds stay private previews; until 11 Dec 2026 this command told their creator
 * they went to review within a minute and live by themselves. Settled is said as final; a
 * reason that passes by itself (the day's review allowance) is said as a wait.
 */
function notReviewed(game: CreatorGame | null, said: NoReview, lead: string): CliError {
  const live = game ? liveNow(game, "") : "";
  if (!said.settled) return new CliError("review_pending", `${lead} ${terminalText(said.message)}${live}`, 5, { retry: "later", next: "opengame status" });
  return new CliError("release_not_reviewed", `${lead} ${terminalText(said.message)}${live} Nothing was published.`, EXIT.input, { retry: "never", next: "opengame status" });
}

/** A review's line with the release it is about, so every answer of publish names the release
 * it acted on and not only the submission's reference. */
function namedLine(review: Submission): string {
  const line = terminalText(reviewLine(review));
  return line.startsWith(`${review.ref}:`) ? `${review.ref}, release ${review.releaseId.slice(0, 8)}${line.slice(review.ref.length)}` : line;
}

/**
 * Publishes the game's newest release waiting on its creator, and follows it until it is live.
 * `release` is the one meant, when the caller knows it (deploy --publish, --release); the game's
 * newest review is read until it is that release's, since the deploy that made it sends it to
 * review a moment after it is ready. `wait` follows a review still running. With no release
 * named, a deploy newer than the game's review is the one meant: still being checked, it is
 * said as such (or followed, with `wait`), and never answered with the review before it.
 */
export async function publishGame(api: Api, token: string, gameId: string, options: { release: string | null; answers: PublishAnswers; wait: boolean; output: Output; page?: string;
  /** `answers.related` came from opengame.json, not a flag: an older server's refusal of it is a notice, not a stop. */
  relatedFromFile?: boolean;
  /** The deploy that made `release`, when the caller has it (deploy --publish), so a release the
   *  server will not send to review is said at once rather than waited on for two minutes. */
  operationId?: string;
  /** publishUnlisted's step for a live game: run once the release is going live, after the
   *  banner style and related games are saved or have failed to be. */
  unlist?: ((published: Published) => Promise<Published>) | null;
  /** Enters the event --jam named, run only when a step after the publish has failed: otherwise the
   *  caller enters it with the result in hand. Answers what to say. */
  enter?: (published: Published) => Promise<{ entered: boolean; message: string }> }): Promise<Published> {
  let { answers } = options;
  const { wait, output } = options;
  let { release, page, operationId } = options;
  const named = release !== null;
  const reviewDeadline = Date.now() + LIMITS.platform.review.decisionDeadlineSeconds * 2000;
  /* With no release named: a deploy that passed its checks and has no review yet, which the
     review clock sends to review within the minute, and the newest deploy when it failed. Each
     is said beside a release that is already live, so "nothing new" never hides either. */
  let unreviewed: OperationSummary | null = null;
  let failed: OperationSummary | null = null;
  let known: CreatorGame | null = null;
  if (release === null) {
    let game = await readGame(api, token, gameId);
    refuseRemoved(game);
    let newer = newerDeploy(game);
    const followed = Boolean(newer && IN_FLIGHT.includes(newer.state));
    if (newer && IN_FLIGHT.includes(newer.state)) {
      const line = `${short(newer.releaseId)} is still being checked, so it has not gone to review yet.`;
      // Known before its checks end when the jam's close holds the game, and then not waited on.
      const ahead = await noReviewOf(api, token, newer.id);
      if (!wait || ahead?.settled) throw stillComing(game, newer, line, ahead);
      await output.face();
      output.emit({ type: "progress", stage: "deploy:checking", message: "Waiting for your newest deploy's checks." });
      const deadline = Math.min(reviewDeadline, Date.now() + LIMITS.platform.operations.watchTimeoutMs);
      /* Backs off while the checks stand still and starts again when they move (pollDelayMs). */
      let quiet = 0;
      while (newer && IN_FLIGHT.includes(newer.state) && Date.now() < deadline) {
        await sleep(Math.min(pollDelayMs(LIMITS.platform.operations.pollIntervalMs, quiet, LIMITS.platform.deployProgress.pollMaxMs), Math.max(0, deadline - Date.now())));
        const was = newer.state;
        game = await readGame(api, token, gameId);
        refuseRemoved(game);
        newer = newerDeploy(game);
        quiet = newer?.state === was ? quiet + 1 : 0;
      }
      if (newer && IN_FLIGHT.includes(newer.state)) throw stillComing(game, newer, `${short(newer.releaseId)} is still being checked after ${Math.round(LIMITS.platform.operations.watchTimeoutMs / 60_000)} minutes, so it has not gone to review yet.`);
      const latest = game.latestOperation;
      if (latest && (latest.state === "failed" || latest.state === "expired")) {
        throw new CliError("nothing_to_publish", `${short(latest.releaseId)}, your newest deploy, did not pass its checks, so nothing was published.${liveNow(game, "")} Run opengame status to read why.`, EXIT.input, { next: "opengame status" });
      }
    }
    /* Followed here, so the release is the one meant: its review is read until it arrives.
       Found ready without waiting, it is only said, so a ready release that never goes to
       review (a QA build, one the jam cannot take) cannot hold up an older one waiting on
       its creator, which publish has always published. */
    const latest = game.latestOperation;
    /* The deploy followed is the newest one, even once its review is the game's and so no
       longer "newer" than it: an update can pass review and go live while it is watched. */
    const followedTo = followed ? newer ?? (latest?.releaseId && latest.state === "ready" ? latest : null) : null;
    if (followedTo?.releaseId) { release = followedTo.releaseId; page ??= api.origin + deploymentPath(followedTo.id); operationId = followedTo.id; }
    else if (newer?.releaseId) unreviewed = newer;
    if (latest && (latest.state === "failed" || latest.state === "expired")) failed = latest;
    known = game;
  }
  /* A ready deploy goes to review within the minute (the review clock submits any a reader did
     not), unless the server decided it will not (`noReview`): a QA game, a build the jam cannot
     take, an entered game after the jam's close. That is asked of its deploy first, so it is
     said in the page's words at once. A named release with no review two minutes on is still
     one that will not get one, for a server too old to say why. */
  /* A release named with --release has no deploy handed in; when it is the game's newest deploy,
     that deploy is the one to ask (Greptile on opengamehq/opengame#136). An older release has no
     deploy the game read names, and is waited on as before. */
  if (release && !operationId) {
    const game = known ?? await readGame(api, token, gameId).catch(() => null);
    if (game?.latestOperation?.releaseId === release) operationId = game.latestOperation.id;
    known ??= game;
  }
  if (release && operationId) {
    const said = await noReviewOf(api, token, operationId);
    // A reason that passes by itself (a pause, the day's allowance) is followed under --wait.
    if (said && (said.settled || !wait)) throw notReviewed(known ?? await readGame(api, token, gameId).catch(() => null), said, `${short(release)} passed its checks, and it will not be sent to review.`);
  }
  const unsent = unreviewed ? await noReviewOf(api, token, unreviewed.id) : null;
  let current = await newestReview(api, token, gameId, release, Date.now() + Math.min(wait ? 120_000 : LIMITS.platform.operations.pollIntervalMs * 15, reviewDeadline - Date.now()), output, page)
    .catch((error: unknown) => {
      /* "No release in review; deploy one and it goes to review by itself" is untrue of a game
         whose newest ready release the server will not send. Say that one instead. */
      if (unsent && unreviewed && error instanceof CliError && error.code === "nothing_to_publish") throw notReviewed(known, unsent, `${short(unreviewed.releaseId)} passed its checks, and it will not be sent to review.`);
      throw error;
    });
  // Live before this command ran. Never for a named release: deploy --publish names its own,
  // and an update of a live game can go live by itself before the first read here.
  /* Not for a release this command followed, either: one it waited on through its checks can
     reach published before the first read here (Greptile on opengamehq/opengame#21). */
  let already = !named && release === null && current.state === "published";
  if (already && unreviewed?.releaseId && unreviewed.releaseId !== current.releaseId) {
    if (unsent && (unsent.settled || !wait)) throw notReviewed(known, unsent, `${short(unreviewed.releaseId)} passed its checks, and it will not be sent to review.`);
    if (!wait) {
      throw new CliError("review_pending", `${short(unreviewed.releaseId)} passed its checks and goes to review within a minute.${known ? liveNow(known) : ""} It goes live by itself once it passes review. Run opengame status --watch to follow it.`, 5,
        { retry: "later", next: "opengame status --watch" });
    }
    /* --wait follows it, as it follows an update still being checked: the release is the one
       meant now, and its review is read until it arrives (Greptile on opengamehq/opengame#21).
       Only here, past a live release, so an older release waiting on its creator is still the
       one a bare publish takes. */
    release = unreviewed.releaseId;
    page ??= api.origin + deploymentPath(unreviewed.id);
    current = await newestReview(api, token, gameId, release, Date.now() + Math.min(120_000, reviewDeadline - Date.now()), output, page);
    already = false;
  }
  if ((SUBMISSION_OPEN as readonly string[]).includes(current.state) && current.state !== "awaiting_details" && current.state !== "publishing") {
    if (!wait) throw await pending(api, token, gameId, current);
    current = await followReview(api, token, current, output, reviewDeadline);
  }
  // Whether the answers reached the server: only the details step sends them.
  let answered = false;
  if (current.state === "awaiting_details") {
    answered = true;
    let raw: Record<string, unknown>;
    const send = async (body: PublishAnswers) => {
      try { return await api.json(`/api/v1/submissions/${encodeURIComponent(current.id)}/publish`, { token, body }); }
      catch (error) {
        if (error instanceof ApiError && (error.status === 404 && error.code !== "submission_not_found" || error.code === "api_unavailable")) {
          throw new CliError("publish_unavailable", `This OpenGame server cannot publish from the CLI yet. Confirm the details on the deploy's page: ${current.certifyUrl ?? current.gameUrl}`, 5, { retry: "after-fix" });
        }
        throw error;
      }
    };
    try { raw = await send(answers); }
    catch (error) {
      if (!answers.related || !refusesRelated(error)) throw error;
      const page = `${api.origin}/settings/games/${encodeURIComponent(current.gamePublicId)}`;
      /* A server from before 8 Dec 2026 refuses the whole body for a field it does not know, and
         publishes nothing. A list named with --related is the creator's ask, so it stops; one
         read from opengame.json is sent again without it, and said. */
      if (!options.relatedFromFile) {
        throw new CliError("edit_unavailable", `This OpenGame server cannot link related games when publishing, so nothing was published. Publish without --related, then link them on the Details tab: ${page}`, 5, { retry: "after-fix" });
      }
      const { related: _related, ...rest } = answers;
      answers = rest;
      output.emit({ type: "notice", code: "related_not_linked", message: `This OpenGame server cannot link the related games in opengame.json when publishing, so they are not linked yet. Link them on the Details tab: ${page}` });
      raw = await send(answers);
    }
    current = parse(raw.submission, api.origin);
  }
  // Publishing copies the reviewed files to where players get them: seconds, usually.
  if (current.state === "publishing") current = await followReview(api, token, current, output, Date.now() + LIMITS.platform.operations.watchTimeoutMs);
  if ((SUBMISSION_OPEN as readonly string[]).includes(current.state) && current.state !== "publishing") throw await pending(api, token, gameId, current);
  const result = outcome(current, output, current.state === "published" ? await liveVersion(api, token, gameId, current.releaseId) : { release: null, version: null }, already);
  if (already && failed) result.message += ` Your newest deploy${failed.releaseId ? `, release ${failed.releaseId.slice(0, 8)},` : ""} did not pass its checks: run opengame status to read why.`;
  /* An update of a live game publishes by itself once it passes review, and a release already
     live has no details step, so the publish never carried the banner style: `deploy --publish
     --banner-style classic` on an update reported success and saved nothing (Greptile on
     opengamehq/opengame#27). It is saved through the Details tab's own save, as `opengame
     details --banner-style` does, and only once the release is going live, so a release that
     is returned or blocked leaves the style as it was. */
  /* Each step after the release is live runs whatever the one before it did: each can throw by
     then, and one that failed used to end the command before the rest ran. A failed banner save
     skipped the related games, and skipped --unlisted on a live game, so a game the creator
     asked to unlist stayed on the gallery with an error about its banner alone (Greptile on
     opengamehq/opengame#181). The first failure ends the command once every step has run, and
     any other is said first as a notice. When the listing fails, its error is the one that ends
     it: who can find the game matters more than its banner or its links. */
  const late: unknown[] = [];
  if (answers.bannerStyle && !answered) {
    try { result.message += await saveBannerStyle(api, token, gameId, current.gamePublicId, answers.bannerStyle, result.message); }
    catch (error) { late.push(error); }
  }
  /* The same for --related: a release with no details step never carried it, so it is saved as
     `opengame related set` saves it, once the release is going live. A list read from
     opengame.json is not: on a game already live, the website's links stand until --sync. */
  if (answers.related && !answered && !options.relatedFromFile && (current.state === "published" || current.state === "publishing")) {
    try { result.message += await linkAfterPublish(api, token, gameId, answers.related); }
    catch (error) { late.push(error); }
  }
  const say = (error: unknown) => output.emit(error instanceof CliError
    ? { type: "notice", code: error.code, message: error.message, ...(error.next ? { command: error.next } : {}) }
    : { type: "notice", code: "publish_step_failed", message: `${result.message} A step after the publish failed: ${terminalText(String(error))}` });
  let final = result;
  if (options.unlist) {
    try { final = await options.unlist(result); }
    catch (error) { late.forEach(say); throw error; }
  }
  const [first, ...rest] = late;
  if (first === undefined) return final;
  rest.forEach(say);
  /* The game is live, so the event it was meant for is entered before the failed step ends the
     command: a banner that could not be saved used to leave the game out and not say so. */
  if (options.enter) {
    try {
      const { entered, message } = await options.enter(final);
      output.emit({ type: "notice", code: entered ? "event_entered" : "event_not_entered", message });
    }
    catch (error) { say(error); }
  }
  if (first !== null && typeof first === "object") afterTheGameIsLive.add(first);
  throw first;
}

/** Links `related` after a publish that had no details step to carry them, and says what the
 * game is related to now. The release is live either way, so a refusal is said beside it. */
async function linkAfterPublish(api: Api, token: string, gameId: string, related: string[]): Promise<string> {
  try {
    const saved = await saveRelatedNames(api, token, gameId, related);
    return saved.related.length ? ` Related games: ${saved.related.map(game => terminalText(game.title)).join(", ")}.` : "";
  } catch (error) {
    const why = error instanceof CliError ? ` ${error.message}` : "";
    return ` The related games were not linked.${why} Run opengame related set ${related.join(" ")} --game ${gameId} to link them.`;
  }
}

/** A server from before 8 Dec 2026 answers a publish body with `related` in it as one it cannot
 * read, in this sentence (lib/platform/owner-publish.ts). Nothing was published. */
function refusesRelated(error: unknown): boolean {
  return error instanceof ApiError && error.status === 400 && error.code === "invalid_request"
    && typeof error.data.message === "string" && error.data.message.startsWith("The details could not be read.");
}

export const BANNER_STYLE_NAMES: Record<BannerStyleChoice, string> = { directed: "Directed", classic: "Classic" };

/** A server from before 22 Nov 2026 refuses a body with a banner style as not one it takes, in
 * either of the two sentences it had. Nothing was saved: its schema refuses the whole body. */
export function refusesBannerStyle(error: unknown): boolean {
  return error instanceof ApiError && error.status === 400 && error.code === "invalid_request"
    && (error.data.message === "Send a title, a tagline or a description, as text." || error.data.message === "Send a title, a tagline, a description or the models, as text.");
}

/** What the banner does after a save that named its style: redrawn on a live game whose style
 * changed, kept on one already in that style, and drawn that way at the first publish otherwise. */
export function bannerSentence(style: BannerStyleChoice, saved: { live: boolean; bannerRedrawing?: boolean | undefined }): string {
  const name = BANNER_STYLE_NAMES[style].toLowerCase();
  return saved.bannerRedrawing ? ` Its banner is being redrawn in the ${name} style, in a few minutes, and the current one stays until then.`
    : saved.live ? ` Its banner keeps the ${name} style.` : ` Its banner will be drawn in the ${name} style when it is published.`;
}

/** Saves `style` as the game's banner style after a publish that could not carry it, and says
 * what the banner does now. The release is live either way, so a refusal says that first. */
async function saveBannerStyle(api: Api, token: string, gameId: string, publicId: string, style: BannerStyleChoice, published: string): Promise<string> {
  const page = `${api.origin}/settings/games/${encodeURIComponent(publicId)}`;
  // Name the game: a publish can target one other than the folder's own (--game), and a bare
  // `opengame details` would pick the folder's game instead.
  const next = `opengame details --game ${gameId} --banner-style ${style}`;
  const readBack = `opengame details --game ${gameId}`;
  let raw: unknown;
  try { raw = await api.json(gameDetailsApiPath(gameId), { token, method: "PATCH", body: { bannerStyle: style } }); }
  catch (error) {
    if (refusesBannerStyle(error) || error instanceof ApiError && error.code === "api_unavailable") {
      throw new CliError("edit_unavailable", `${published} This OpenGame server cannot change a game's banner style from the CLI yet, so the style was not saved. Choose it on the Details tab: ${page}`, 5, { retry: "after-fix" });
    }
    if (error instanceof CliError) {
      throw new CliError(error.code, `${published} The banner style was not saved: ${error.message} Run ${next} to save it.`, error.exitCode,
        { ...(error.retry ? { retry: error.retry } : {}), ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}), next });
    }
    throw error;
  }
  const parsed = gameDetailsSchema.safeParse(raw);
  if (!parsed.success) throw new CliError("invalid_response", `${published} The banner style was saved, but the answer could not be read. Run ${readBack} to see it.`, 5, { next: readBack });
  return bannerSentence(style, parsed.data);
}

/** A review still running, said with the version that stays live meanwhile and the command
 * that moves it on: an update of a live game publishes by itself once it passes. */
async function pending(api: Api, token: string, gameId: string, current: Submission): Promise<CliError> {
  const game = await readGame(api, token, gameId).catch(() => null);
  const line = namedLine(current);
  if (game && game.publication?.state === "published" && game.publication.releaseId !== current.releaseId) {
    return new CliError("review_pending", `${line}${liveNow(game)} It goes live by itself once it passes review. Run opengame status --watch to follow it.`, 5,
      { retry: "later", next: "opengame status --watch" });
  }
  return new CliError("review_pending", `${line} Run opengame publish --wait to publish it the moment it passes.`, 5, { retry: "later", next: "opengame publish --wait" });
}

/** The release number players read for `releaseId` once it is the live one ("1.2"), with the
 * server's older count beside it, or nulls when the server does not say (an older one) or the
 * read fails: the publish happened either way. */
async function liveVersion(api: Api, token: string, gameId: string, releaseId: string): Promise<{ release: string | null; version: number | null }> {
  try {
    const live = (await readGame(api, token, gameId)).publication;
    return live?.state === "published" && live.releaseId === releaseId ? { release: live.release ?? null, version: live.version ?? null } : { release: null, version: null };
  } catch { return { release: null, version: null }; }
}

/** The game's newest review, once it is `release`'s when that is named, read until `deadline`.
 * A game read that leaves the review out is a read that failed on our side (a token that can
 * publish can read it), so it is read again rather than called a missing permission. */
async function newestReview(api: Api, token: string, gameId: string, release: string | null, deadline: number, output: Output, page?: string): Promise<Submission> {
  let said = false;
  // Each read here found nothing yet, so each wait is longer than the last (pollDelayMs).
  for (let quiet = 0; ; quiet++) {
    const game = await readGame(api, token, gameId);
    refuseRemoved(game);
    const review = game.submission;
    if (review && (!release || review.releaseId === release)) return review;
    if (Date.now() >= deadline) {
      if (review === undefined) throw new CliError("temporarily_unavailable", "OpenGame could not read this game's review just now. Run the same command again.", 5, { retry: "later" });
      if (release && page) throw new CliError("release_not_waiting", `Release ${release.slice(0, 8)} has not gone to review.${liveNow(game, "")} Its deploy's page says why: ${page}`, EXIT.input, { next: "opengame status" });
      if (!review) throw new CliError("nothing_to_publish", "This game has no release in review or waiting to publish. Run opengame deploy to upload one; it goes to review by itself.", EXIT.input, { next: "opengame deploy" });
      throw new CliError("release_not_waiting", `Release ${release!.slice(0, 8)} is not this game's newest review, which is release ${review.releaseId.slice(0, 8)} (${terminalText(reviewLine(review))}). Run opengame publish without --release to publish that one.`, EXIT.input, { next: "opengame publish" });
    }
    if (!said && release) { said = true; await output.face(); output.emit({ type: "progress", stage: "review:starting", message: "Waiting for review to start." }); }
    await sleep(Math.min(pollDelayMs(LIMITS.platform.operations.pollIntervalMs, quiet, LIMITS.platform.deployProgress.pollMaxMs), Math.max(0, deadline - Date.now())));
  }
}

function parse(value: unknown, origin: string): Submission {
  const parsed = submissionSchema.safeParse(value);
  if (!parsed.success) throw new CliError("invalid_response", "The server's answer could not be read. Run opengame status to see whether the game is live.", 5);
  if (parsed.data.certifyUrl) parsed.data.certifyUrl = trustedBrowserUrl(parsed.data.certifyUrl, origin);
  return parsed.data;
}

/** Where the publication stands, as one result: live with its address and version number,
 * still publishing, or the reason it is not going live, as an error with the command that
 * moves it on. A release live before the command ran is said as already live. */
function outcome(current: Submission, output: Output, { release, version }: { release: string | null; version: number | null }, already: boolean): Published {
  if (current.state === "published") {
    const url = current.live?.url ?? current.gameUrl;
    const which = `${release ? `version ${release}, ` : ""}release ${current.releaseId.slice(0, 8)}`;
    const unlisted = current.live?.listed === false ? " It is unlisted: playable by its link, on no gallery." : "";
    return { submission: current, done: true, url, live: current.live, next: null, release, version, already, releaseId: current.releaseId,
      message: already ? `${current.ref}: already live as ${which}. Nothing new to publish.${unlisted} Share ${url}`
        : `${current.ref}: published. ${which[0]!.toUpperCase()}${which.slice(1)} is live.${unlisted} Share ${url}` };
  }
  if (current.state === "publishing") {
    return { submission: current, done: false, url: current.gameUrl, live: null, next: "opengame status --watch", release: null, version: null, already: false, releaseId: current.releaseId,
      message: `${current.ref}: still publishing release ${current.releaseId.slice(0, 8)}. Run opengame status --watch to follow it, or open ${current.gameUrl}` };
  }
  if (current.state === "returned" || current.state === "blocked") {
    const lines = emitReview(current, output);
    throw new CliError(current.state === "returned" ? "release_returned" : "release_blocked", [`${namedLine(current)} Nothing was published.`, ...lines].join("\n"), EXIT.check,
      { retry: "after-fix", next: current.state === "returned" ? "opengame deploy" : "opengame status" });
  }
  throw new CliError("nothing_to_publish", `${namedLine(current)} Nothing was published.`, EXIT.input, { next: "opengame status" });
}
