import { z } from "./zod";
import { engineMetadataSchema, buildMetadataSchema } from "./engine";
import { METADATA_FIELDS } from "./manifest";
import { LIMITS } from "@opengame/shared/browser";
import { CHECK_PROGRESS_STATES, operationStageSchema, repairFindingSchema } from "./findings";
import { submissionSchema } from "./submission";
import { gameCreditSchema, gameRoleSchema } from "./collaborators";

export const gameCursorSchema = z.uuid();
export const gameIdentifierSchema = z.union([z.uuid(), z.string().regex(/^[0-9a-z]{6,16}$/)]);
export const operationSummarySchema = z.object({
  id: z.uuid(),
  engine: engineMetadataSchema.nullable().optional(),
  build: buildMetadataSchema.nullable().optional(),
  state: z.enum(["uploading", "queued", "checking", "ready", "failed", "expired"]),
  gameId: z.uuid().nullable(),
  releaseId: z.uuid().nullable(),
  error: z.string().nullable(),
  /** Opaque change cursor: present only when this server supports bounded status waits. */
  waitCursor: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  // The check a pending deploy is waiting on (scan, images, text-policy). Progress only.
  stage: z.string().regex(/^[a-z][a-z-]{1,40}$/).optional(),
  /* "cover" is no longer a metadata field, and a server from before 30 Oct 2026 can still
     name it here. Refusing it would fail the whole status read over a line of feedback,
     and repeating it would send the creator to a pull that brings no cover down, so it is
     dropped on the way in. The schema published from this one names only the real fields. */
  metadata: z.object({ revision: z.number().int().positive(),
    keptFields: z.preprocess(value => Array.isArray(value) ? value.filter(key => key !== "cover") : value,
      z.array(z.enum(METADATA_FIELDS)).max(METADATA_FIELDS.length)),
    source: z.enum(["local", "server"]).optional() }).optional(),
  // Additive: older servers omit these, and the CLI falls back to the upload page.
  publicId: z.string().regex(/^[0-9a-z]{6,16}$/).nullable().optional(),
  /** The owner-only playable page, `/g/<publicId>`, once the release is ready. */
  previewUrl: z.string().nullable().optional(),
  /** Where the published game runs, `https://<label>.opengame.gg`: one origin per game, the
   * same for every version, and the value a creator's own server has to allow when it checks
   * `Origin` or sends CORS headers. A private preview plays on a temporary origin of its own, so
   * this is not the preview's. Additive: older servers omit it. The pattern is the schema's
   * label (`games_host_label_format`) under any domain without a port, because a development
   * server can serve games from somewhere other than opengame.gg. `.catch`: when this copy
   * cannot read the value, it drops the origin line and the status read still succeeds. */
  gameOrigin: z.string().regex(/^https:\/\/[0-9a-z]{8,24}(\.[a-z0-9-]+)+$/).nullable().optional().catch(undefined),
  // `stage` above is the raw check the deploy waits on. `progress` is the same
  // thing said for a person: whose move it is and whether the fault is ours.
  progress: operationStageSchema.optional(),
  /** Selected check receipts, shared with the deployment page. Older servers omit them. */
  checks: z.array(z.object({ check: z.string(), label: z.string(), state: z.enum(CHECK_PROGRESS_STATES) })).optional(),
  findings: z.array(repairFindingSchema).max(40).optional(),
  /** The exact command that moves this operation forward, when there is one. */
  next: z.string().nullable().optional(),
  /** Why this deploy will not enter the jam, when the jam is where new games go and that is
   * already known (its kind, the creator's entry limit, the jam's window): said at upload, so
   * the creator hears it before review runs rather than at the details step after it. What
   * happens next is whether the gallery takes the game instead: a mod
   * or a decomp, or a game from an admin or a listed publisher, still goes to review and may be
   * published outside the jam. While the jam runs, any other account's original game goes live
   * only as an entry, so a build with this notice is not sent to review at all (one-flow.ts),
   * and its deploy page says why. With no such jam running, since 29 Dec 2026
   * it says which events are open and which open later, for a game never live (event-notice.ts).
   * Additive: absent when it enters the jam, when there is nothing to say, and from older servers. */
  jamNotice: z.object({ code: z.string().regex(/^[a-z_]{1,40}$/), message: z.string().min(1).max(600) }).optional(),
  /** Why this deploy's release does not go to review, so cannot go live by itself, in the words
   * its deploy page shows: a ready deploy the server did not send (a jam's close that holds the
   * game, a QA game, the day's review allowance), or one still being checked that the jam's close
   * already holds. `settled` is true when nothing changes it by itself. A CLI says this in place
   * of "goes to review" and "goes live by itself". Additive: absent while the release goes to
   * review, and from older servers. `.catch`, so a copy that cannot read it carries on without it. */
  noReview: z.object({ code: z.string().regex(/^[a-z_]{1,40}$/), message: z.string().min(1).max(600), settled: z.boolean() }).optional().catch(undefined),
  /** Around a jam's close, what a deploy that began before it and then stopped means for the jam,
   * in the words its page shows: still eligible if the same build is deployed again in the grace,
   * an upload to finish, or a build begun in time that needs a change (lib/platform/close-notice.ts).
   * A CLI prints it under the deploy's own failure. Additive: absent away from a close, and from
   * older servers. `.catch`, so a copy that cannot read it carries on without it. */
  closeNotice: z.object({ code: z.string().regex(/^[a-z_]{1,40}$/), message: z.string().min(1).max(600) }).optional().catch(undefined),
}).refine(value => value.state !== "ready" || Boolean(value.gameId && value.releaseId));
export type OperationSummary = z.infer<typeof operationSummarySchema>;

/** Where the game's published release stands. Additive: older servers omit it. */
export const publicationSchema = z.object({
  state: z.enum(["publishing", "published"]),
  releaseId: z.uuid(),
  /** The public game page, the address to share once it is published. */
  url: z.url(),
  /** False while platform games are unlisted: playable by link, on no gallery. */
  listed: z.boolean(),
  /** The live version's internal number less the game's base (`shownGameVersion`), once it is
   * published. Kept for CLIs before release numbers, which print it; it counts every deploy, so a
   * newer CLI prints `release` instead. Null while publishing, or when it could not be read. */
  version: z.number().int().positive().nullable().optional(),
  /** The live release's number as players read it, "1.2" (20261211171322_release_numbers_from_first_publish.sql),
   * once it is published. Null while it is publishing, or when it could not be read. Additive:
   * older servers omit it, and `opengame publish` then names the release without a number.
   * `.catch`, so a number in a shape this copy does not know drops the number, not every game read. */
  release: z.string().regex(/^\d+\.\d+(\.\d+)?$/).nullable().optional().catch(undefined),
});
export type Publication = z.infer<typeof publicationSchema>;

export const creatorGameSchema = z.object({
  engine: engineMetadataSchema.nullable().optional(),
  build: buildMetadataSchema.nullable().optional(),
  id: z.uuid(), publicId: z.string().regex(/^[0-9a-z]{6,16}$/), title: z.string().min(1),
  visibility: z.string().min(1),
  latestOperation: operationSummarySchema.nullable(),
  publication: publicationSchema.nullable().default(null),
  /** Where the game stands, in the one vocabulary every creator surface uses: the key of
   * its RELEASE_STATUS entry (a string, so a key newer than this copy still parses), its
   * label and sentence. Additive: older servers omit it, and the CLI then names the game
   * from its newest deploy as before. */
  status: z.object({ key: z.string().min(1), label: z.string().min(1), message: z.string().min(1) }).optional(),
  /** The game's newest standing submission, on a single-game read with read or submit
   * access. What `opengame status` reports review from. Additive. */
  // .catch: a submission state newer than this copy costs the review line, not every
  // command that reads a game.
  submission: submissionSchema.nullable().optional().catch(undefined),
  /** What the caller is on this game: `owner`, or their role as a collaborator on somebody
   * else's (29 Dec 2026). Additive: older servers omit it, and so does a game the caller only
   * ships updates to for the creator it was handed to. */
  role: gameRoleSchema.optional().catch(undefined),
  /** Whose game it is and who else is on it, on a game shared with the caller. People who have
   * not accepted their invitation are left out. Additive. */
  owner: gameCreditSchema.optional().catch(undefined),
  collaborators: z.array(gameCreditSchema).optional().catch(undefined),
}).refine(value => !value.latestOperation || value.latestOperation.gameId === value.id);
export type CreatorGame = z.infer<typeof creatorGameSchema>;
export const creatorGamesPageSchema = z.object({
  games: z.array(creatorGameSchema).max(LIMITS.platform.operations.listPageSize),
  nextCursor: z.uuid().nullable(),
});

/** The owner's page for a game is the game page itself, `/g/<publicId>`, which
 * plays the newest ready release under its status strip and links to the upload.
 * Only an upload still in flight is better followed on the upload page. */
export function creatorGamePath(game: CreatorGame): string {
  const operation = game.latestOperation;
  return operation && ["uploading", "queued", "checking"].includes(operation.state) ? deploymentPath(operation.id) : `/g/${game.publicId}`;
}

/**
 * A deploy's own page, which exists from the moment the deploy does. The preview's
 * address needs the game and the release, and a first deploy has neither until the
 * archive is in and checked, so this is the address `opengame deploy` prints before it
 * returns. It says what is being checked, why anything failed, and offers Play once
 * the release is ready.
 */
export function deploymentPath(operationId: string): string {
  return `/settings/deployments/${encodeURIComponent(operationId)}`;
}
/** Every deploy of one game, newest first. */
export function gameDeploymentsPath(publicId: string): string {
  return `/settings/games/${encodeURIComponent(publicId)}/deployments`;
}

/**
 * One row of `GET /api/v1/games/<id>/deployments` and of `opengame deployments`: a
 * deploy as the list shows it. `reason` is the leading finding's own sentence and fix
 * for a deploy that did not end ready, so the list says why without opening each one.
 * Additive only, like every platform shape.
 */
export const deploymentSchema = z.object({
  id: z.uuid(),
  state: operationSummarySchema.shape.state,
  /** The same label the deploy's chip carries everywhere else. */
  label: z.string().min(1),
  createdAt: z.string(),
  /** When it reached ready, failed or expired. Null while it is still running. */
  endedAt: z.string().nullable(),
  releaseId: z.uuid().nullable(),
  byteSize: z.number().int().nonnegative().nullable(),
  fileCount: z.number().int().nonnegative().nullable(),
  /** Who started it: the agent token's name, or null for a browser session or a token since deleted. */
  by: z.string().nullable(),
  reason: z.object({ observed: z.string().min(1), fix: z.string().min(1) }).nullable(),
  url: z.string(),
  /** Null also when the availability read failed, which the API cannot tell apart from a
   * hold for the caller; the deploy's own page says which (review of #662). */
  previewUrl: z.string().nullable().meta({ description: "The owner-only playable page for this release. `null` for a deploy that is not ready, and for a ready one with no preview to offer: a hold, a take-down or cleaned files, or an availability check that could not be read this time." }),
});
export type Deployment = z.infer<typeof deploymentSchema>;
export const gameDeploymentsSchema = z.object({
  // A bound on what a client will parse, not the page size, which is the server's to pick.
  deployments: z.array(deploymentSchema).max(100),
});

/** Every release of one game, newest first: what `opengame releases` lists. */
export function gameReleasesApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/releases`;
}
/** Make one release of the game live again: what `opengame rollback` sends. */
export function gameRollbackApiPath(gameId: string, releaseId: string): string {
  return `${gameReleasesApiPath(gameId)}/${encodeURIComponent(releaseId)}/rollback`;
}

/**
 * One row of `GET /api/v1/games/<id>/releases`: a release as the Releases tab on the game
 * workspace lists it, from the same read (`readReleases`), named in the one status
 * vocabulary. `status` is a key of RELEASE_STATUS and `label` its words; the CLI prints the
 * label, so a status added later still reads. `rollback` is true where the tab offers
 * "Make live again": the game is live, and this release was live before and still has its
 * files. It is an offer, not a permission; the rollback itself is checked again.
 * Additive only, like every platform shape.
 */
export const gameReleaseSchema = z.object({
  id: z.uuid(),
  /** The first eight characters, the way the website, the strip and the emails print it. */
  short: z.string().min(1),
  /** The published version this release made, or null for one that never became a version. */
  versionId: z.uuid().nullable(),
  createdAt: z.string(),
  /** The title its manifest carried, as the release list shows it. */
  title: z.string(),
  status: z.string().min(1),
  label: z.string().min(1),
  live: z.boolean(),
  newest: z.boolean(),
  /** Its files were cleaned up by retention: history only, never playable or live again. */
  cleaned: z.boolean(),
  /** Passed every preview check, so it plays on the private page. */
  ready: z.boolean(),
  rollback: z.boolean(),
});
export type GameRelease = z.infer<typeof gameReleaseSchema>;
export const gameReleasesSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  /** Whether the game is live on OpenGame now. Nothing can be rolled back while it is not. */
  live: z.boolean(),
  /** Why no release can be made live right now (a publication is on its way), or null. */
  rollbackBlocked: z.string().nullable(),
  // A bound on what a client will parse, not the page size, which is the server's to pick.
  releases: z.array(gameReleaseSchema).max(100),
});

/** `POST /api/v1/games/<id>/releases/<releaseId>/rollback`: what was made live. */
export const gameRollbackSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  releaseId: z.uuid(),
  versionId: z.uuid(),
  /** False when that release was already the live one; its address is written again either way. */
  swapped: z.boolean(),
  /** The game's public address, which serves this release from players' next load. */
  url: z.string(),
});

/** A game's Updates tab, its dev log: what `opengame updates list` reads (GET) and `opengame
 * updates post` writes (POST). */
export function gameUpdatesApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/updates`;
}
/** One entry on it: what `opengame updates edit` (PATCH) and `opengame updates delete` (DELETE)
 * send, with the revision they read so a change made since is refused rather than overwritten. */
export function gameUpdateApiPath(gameId: string, updateId: string, revision?: string): string {
  return `${gameUpdatesApiPath(gameId)}/${encodeURIComponent(updateId)}${revision ? `?revision=${encodeURIComponent(revision)}` : ""}`;
}

/**
 * One entry of `GET /api/v1/games/<id>/updates`, as its owner sees it: every row the Updates
 * tab draws, and the rows it does not draw to a visitor (all of them while the game is not
 * published, and versions its base retired), each marked by `shown`. `kind` is `release` for
 * the entry a version got when it went live, and `post` for words its creator left between
 * versions. `release` is the number the page prints beside it, as stored; `version` is the
 * internal count that orders them and is never printed. Additive only, like every platform
 * shape.
 */
const releaseNumberSchema = z.object({ major: z.number().int(), minor: z.number().int(), patch: z.number().int() });
export const gameUpdateEntrySchema = z.object({
  id: z.uuid(),
  kind: z.enum(["release", "post"]),
  /** MAJOR.MINOR.PATCH as stored, or null for a post. */
  release: releaseNumberSchema.nullable(),
  /** What the page prints: "1.2", or "1.2.3" once it has a patch, or null. */
  releaseName: z.string().nullable(),
  /** The internal version number, or null for a post. */
  version: z.number().int().nullable(),
  /** The published version this entry is for, or null for a post. */
  versionId: z.uuid().nullable(),
  title: z.string().nullable(),
  notes: z.string().nullable(),
  /** When a version went live, or a post was posted. Nothing moves it. */
  postedAt: z.string(),
  /** When its words were last changed, or null. */
  editedAt: z.string().nullable(),
  /** Opaque. Send it back as `?revision=` on a PATCH or DELETE, and the server refuses with
   * `update_changed_since_read` when the entry has changed since this read. */
  revision: z.string().min(1),
  /** Whether a visitor reads this entry on the game page now. */
  shown: z.boolean(),
  /** Pictures and videos on it, with whether each has passed its check. */
  media: z.array(z.object({ id: z.uuid(), kind: z.enum(["image", "video"]), live: z.boolean() })),
});
export type GameUpdateEntry = z.infer<typeof gameUpdateEntrySchema>;
/** How many entries one list carries, newest first, as many as the page's own read. A list cut
 * there says `truncated`. The CLI sizes the answer it accepts from this and the notes' cap. */
export const GAME_UPDATES_LIST_MAX = 200;
export const gameUpdatesSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  /** Whether the game is published, so its shown entries are on its page. */
  published: z.boolean(),
  /** The Updates tab on the game's page. */
  url: z.string(),
  updates: z.array(gameUpdateEntrySchema).max(GAME_UPDATES_LIST_MAX),
  /** True when the game has more entries than the list carries; the oldest are left out. */
  truncated: z.boolean(),
});
/** POST and PATCH: the entry saved. `announced` only when `notify` was asked. */
export const gameUpdateSavedSchema = z.object({ id: z.uuid(), created: z.boolean(), announced: z.boolean().optional() });
/** DELETE: a post goes (`deleted`); a version's entry stays and loses its words (`cleared`). */
export const gameUpdateDeletedSchema = z.object({ outcome: z.enum(["deleted", "cleared"]) });

/** Take a game off the gallery, or put it back: what `opengame unpublish` and `opengame
 * restore` send. The website's Unpublish and Put it back, through the same functions. */
export function gameTakeDownApiPath(gameId: string, act: "unpublish" | "restore"): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/${act}`;
}
/**
 * Who can find a game once it is live. `public` is on the gallery, the creator's profile and the
 * jam lists; `unlisted` is playable by anybody with its link and counted like any other game,
 * and on none of those lists or in search. Private is not a listing: a game that is not
 * published is private, and Unpublish is what makes a live one so. The choice is the creator's
 * and is kept across an unpublish, so it can be made on the private preview before the first
 * publish (20261217180856).
 */
export const GAME_LISTINGS = ["public", "unlisted"] as const;
export type GameListing = (typeof GAME_LISTINGS)[number];
export const gameListingValueSchema = z.enum(GAME_LISTINGS);
/** GET reads a game's listing; POST changes it: what `opengame listing` sends. */
export function gameListingApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/listing`;
}
export const gameListingRequestSchema = z.strictObject({ listing: gameListingValueSchema });
/** What both answer: the creator's choice, and whether the lists show the game now. */
export const gameListingSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  /** The creator's choice. */
  listing: gameListingValueSchema,
  /** Whether the gallery lists the game at this moment: false while it is unlisted, private, or
   * held off the lists by OpenGame (a QA game) whatever the choice. */
  listed: z.boolean(),
  /** Where the game stands: `published` is live, anything else is private. */
  visibility: z.string(),
  /** False for a GET, and for a POST that asked for the listing the game already had. */
  changed: z.boolean(),
  /** The address to share: the game's page, which opens for anybody with it either way. */
  url: z.string(),
  /** What the listing means for this game, in the website's own words. */
  message: z.string(),
});
export type GameListingAnswer = z.infer<typeof gameListingSchema>;
/** Delete a game for good: what `opengame delete` sends, with the title typed out. */
export function gameDeleteApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/delete`;
}
export const gameDeleteRequestSchema = z.strictObject({ title: z.string().min(1).max(1024) });
/** What `POST /api/v1/games/<id>/unpublish`, `.../restore` and `.../delete` answer once the act is done. */
export const gameTakeDownSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  /** Where the game now stands on the gallery: `removed` after a delete. */
  visibility: z.enum(["unpublished", "published", "removed"]),
  /** A put back that found the game already listed and wrote only its address. */
  repaired: z.boolean(),
  /** The game came down, and some of its art may still be public: staff finish it. */
  artPending: z.boolean(),
  /** The game's page in the creator's settings. */
  url: z.string(),
  /** What happened, in the website's own words for the same press. */
  message: z.string(),
});

/**
 * How a game's house banner is drawn: directed (the cover director) or classic (one picture from
 * its frames). The same tuple as `BANNER_STYLES` in packages/shared/src/banner-style.ts, written
 * out here rather than imported, because this file is in the og-games Worker's inputs and the
 * public mirror, and neither carries that module. A test of the details API fails
 * if the two differ.
 */
export const BANNER_STYLE_CHOICES = ["directed", "classic"] as const;

/** A game's title, tagline and description on the website: what `opengame details` sends.
 * The Details tab on the game's page, through the same function. */
export function gameDetailsApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/details`;
}
/** The body of `PATCH /api/v1/games/<id>/details`: any of the three words and the models,
 * and the rest stay as they are. The server holds each to the website's own limits. `models`
 * replaces what the game says it was made with (catalogue keys, `opengame details --models`);
 * an empty list clears it (19 Nov 2026). `bannerStyle` is how the game's house banner is drawn
 * (22 Nov 2026); a change on a published game redraws its banner in a few minutes. `genre` and
 * `subgenre` are slugs (29 Dec 2026), and a `subgenre` of `none` clears it. */
export const gameDetailsRequestSchema = z.strictObject({
  title: z.string().max(4096).optional(),
  tagline: z.string().max(4096).optional(),
  description: z.string().max(65536).optional(),
  models: z.array(z.string().max(80)).max(256).optional(),
  bannerStyle: z.enum(BANNER_STYLE_CHOICES).optional(),
  genre: z.string().min(1).max(80).optional(),
  subgenre: z.string().min(1).max(80).optional(),
}).refine(body => Object.values(body).some(value => value !== undefined),
  "Send a title, a tagline, a description, the models, a genre or a banner style.");
/** What the website now shows for the game, once saved. */
export const gameDetailsSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  /** The game is published, so the change is public now (and recorded with both sides). */
  live: z.boolean(),
  /** The metadata revision the save moved to, which the next deploy from an older folder reads. */
  revision: z.number().int().nullable(),
  title: z.string(),
  tagline: z.string().nullable(),
  description: z.string(),
  /** The catalogue keys the game declares now, when the request changed them. Absent from a
   * server before 19 Nov 2026. */
  models: z.array(z.string()).optional(),
  /** The game's own banner style, or null when it takes its creator's default. Absent from a
   * server before 22 Nov 2026. */
  bannerStyle: z.enum(BANNER_STYLE_CHOICES).nullable().optional(),
  /** The request changed the style of a published game, whose banner is redrawn in a few minutes;
   * the one it shows stays until then. */
  bannerRedrawing: z.boolean().optional(),
  /** The genre the game is filed under now and its subgenre, or null for none, when the request
   * changed either. Absent from a server before 29 Dec 2026. */
  genre: z.string().optional(),
  subgenre: z.string().nullable().optional(),
  url: z.string(),
});

/**
 * RELATED GAMES (8 Dec 2026): the creator's own games a game is linked to, each shown on the
 * other's page in a Related games row above More from @handle. A link is a pair and shows on both
 * pages. `GET` reads the game's links and the account's games it may link; `PUT` replaces the
 * whole set, and an empty list removes every link. What `opengame related` sends, and the Details
 * tab's Related games through the same function.
 */
export function gameRelatedApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/related`;
}
/**
 * A related game as a creator wrote it, reduced to what the account's games are matched on: a game
 * id, a public id or a slug, in lower case. `https://opengame.io/@fate/og-snipes` is `og-snipes`,
 * `/g/2evji5t7xw` is `2evji5t7xw`, and `@fate/og-snipes` is `og-snipes`. Anything else is matched as
 * written. One function for the server, which resolves names with it, and the CLI, which matches a
 * name to the games the server listed, so `opengame related remove` finds the link the server would.
 * A malformed escape in an address is matched as written rather than thrown.
 */
export function relatedIdentifier(name: string): string {
  const trimmed = name.trim();
  const path = (() => {
    try { return new URL(trimmed).pathname; } catch { return trimmed.startsWith("/") ? trimmed : null; }
  })();
  if (path) {
    const parts = path.split("/").filter(Boolean).map(part => { try { return decodeURIComponent(part); } catch { return part; } });
    if (parts[0] === "g" && parts[1]) return parts[1].toLowerCase();
    if (parts[0]?.startsWith("@") && parts[1]) return parts[1].toLowerCase();
  }
  return trimmed.replace(/^@[^/]+\//, "").toLowerCase();
}
/** The handle an address or `@handle/slug` names, in lower case, or null for a bare slug, public id
 * or game id (and `/g/<id>`, which names no creator). The server refuses a name whose handle is not
 * the account's, rather than reading it as the account's own game of the same slug. */
export function relatedHandle(name: string): string | null {
  const trimmed = name.trim();
  let path = trimmed;
  try { path = new URL(trimmed).pathname; } catch { /* not an address */ }
  const first = path.replace(/^\//, "").split("/")[0] ?? "";
  if (!first.startsWith("@") || !path.includes("/", path.startsWith("/") ? 1 : 0)) return null;
  try { return decodeURIComponent(first.slice(1)).toLowerCase(); } catch { return first.slice(1).toLowerCase(); }
}

/** The body of `PUT /api/v1/games/<id>/related`: every game this one should be linked to, each
 * by its game id, public id or slug, all of them the account's own. */
export const gameRelatedRequestSchema = z.strictObject({
  related: z.array(z.string().min(1).max(200)).max(LIMITS.catalogue.relatedGamesMax),
});
export type GameRelatedRequest = z.infer<typeof gameRelatedRequestSchema>;
/** One of the account's games, as a link or a choice: `shown` says whether its page and the
 * row can show it now (published and listed), since a link to a draft waits until it is live. */
export const relatedGameSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  slug: z.string(),
  title: z.string(),
  shown: z.boolean(),
  url: z.string(),
});
export type RelatedGame = z.infer<typeof relatedGameSchema>;
export const gameRelatedSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  /** This game is published, so a change shows on its page now. */
  live: z.boolean(),
  /** The games it is linked to now, by title. */
  related: z.array(relatedGameSchema),
  /** The account's other games it could be linked to, deleted ones left out. Only on `GET`. */
  choices: z.array(relatedGameSchema).optional(),
  /** The public ids of every page the save changed: this one and each game linked or unlinked. Only on `PUT`. */
  changed: z.array(z.string()).optional(),
  max: z.number().int().positive(),
  url: z.string(),
});
export type GameRelated = z.infer<typeof gameRelatedSchema>;

/** One entry of OpenGame's list of models and tools: the key `--models` takes, and its name. */
export const declaredModelSchema = z.object({ key: z.string().min(1), name: z.string() });
/** One genre a game may be filed under: the slug `--genre` takes, its name, and its own subgenres. */
export const gameGenreChoiceSchema = z.object({ key: z.string().min(1), name: z.string(), subgenres: z.array(declaredModelSchema) });
/** `GET /api/v1/games/<id>/details`: what the game says it was made with, and what it may
 * choose from, for `opengame details`. Since 19 Nov 2026. */
export const gameDeclaredModelsSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  models: z.array(declaredModelSchema),
  choices: z.array(declaredModelSchema),
  /** The game's own banner style, or null when it takes the account's, which `defaultBannerStyle`
   * names. Both absent from a server before 22 Nov 2026. */
  bannerStyle: z.enum(BANNER_STYLE_CHOICES).nullable().optional(),
  defaultBannerStyle: z.enum(BANNER_STYLE_CHOICES).optional(),
  /** The genre the game is filed under, its subgenre or null, and every genre it may choose. All
   * absent from a server before 29 Dec 2026, and for a game never published. */
  genre: z.string().optional(),
  subgenre: z.string().nullable().optional(),
  genres: z.array(gameGenreChoiceSchema).optional(),
  url: z.string(),
});

/** Rename the account's handle: what `opengame handle <name>` sends. */
export const ACCOUNT_HANDLE_API_PATH = "/api/v1/account/handle";
export const accountHandleRequestSchema = z.strictObject({ handle: z.string().max(256) });
export const accountHandleSchema = z.object({
  handle: z.string().min(1),
  /** The handle it replaced, which is now free for anyone to claim. */
  previous: z.string().nullable(),
  url: z.string(),
});

/** Withdraw a game's jam entry, or put a withdrawn one back: what `opengame jam withdraw`
 * and `opengame jam reenter` send. /jam/entries' own Withdraw and Re-enter. */
export function gameJamEntryApiPath(gameId: string, act: "withdraw" | "reenter"): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/jam-entry/${act}`;
}
export const gameJamEntrySchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  /** The entry that moved: the one standing in the jam, or the newest withdrawn one. */
  entryId: z.string().min(1),
  /** Whether it is in the jam now. */
  entered: z.boolean(),
  url: z.string(),
  message: z.string(),
});


/** The sponsor tracks a game's standing jam entry is in, set after it was made: what
 * `opengame jam sponsors` sends, and the Jam panel's Sponsor tracks. Every track the entry should
 * stand in is named, with the details it asks for; a detail left out keeps the one the entry
 * holds for that track, and a track left out is left only with `leave`. */
export function gameJamSponsorsApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/jam-entry/sponsors`;
}
export const gameJamSponsorsRequestSchema = z.strictObject({
  sponsors: z.record(z.string().min(1).max(80), z.strictObject({
    accountEmail: z.string().max(320).optional(),
    postUrl: z.string().max(2048).optional(),
  })).refine(value => Object.keys(value).length <= 16, "At most 16 sponsor tracks."),
  /** The entrant means to leave the tracks the entry holds and `sponsors` leaves out. Without it
   * such a request is refused, naming them: leaving a track takes its team's check with it. */
  leave: z.boolean().optional(),
});
export type GameJamSponsorsRequest = z.infer<typeof gameJamSponsorsRequestSchema>;
export const gameJamSponsorsSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  entryId: z.string().min(1),
  /** The sponsor tracks the entry stands in now. */
  sponsors: z.array(z.string()),
  url: z.string(),
  message: z.string(),
});

/** The genre track a game's standing jam entry is in, moved after it was made: what
 * `opengame jam track` sends, and the Jam panel's Genre track. The ten genre tracks are the ten
 * genres, so the game's genre moves with it. `subgenre` names one under the new genre, or `none`;
 * left out, the game keeps its subgenre when it is under the new genre and loses it otherwise. */
export function gameJamTrackApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/jam-entry/track`;
}
export const gameJamTrackRequestSchema = z.strictObject({
  track: z.string().min(1).max(80),
  subgenre: z.string().min(1).max(80).optional(),
});
export type GameJamTrackRequest = z.infer<typeof gameJamTrackRequestSchema>;
export const gameJamTrackSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  entryId: z.string().min(1),
  /** The genre track the entry is in now, by key, which is the game's genre. */
  track: z.string(),
  trackName: z.string(),
  /** The game's subgenre now, or null. */
  subgenre: z.string().nullable(),
  /** Whether anything moved: naming the track the entry is in already changes nothing. */
  changed: z.boolean(),
  url: z.string(),
  message: z.string(),
});

export const gameMetadataSnapshotSchema = z.object({
  gameId: z.uuid(), revision: z.number().int().positive(),
  metadata: z.record(z.string(), z.unknown()),
  controllerSupport: z.boolean(), compatibility: z.record(z.string(), z.unknown()),
  // Always null from a server since 30 Oct 2026, which no longer hands a cover to a pull.
  // Still read as an object or null, because a CLI can be pointed at an older server.
  cover: z.object({ path: z.string() }).nullable(),
});

/** What `opengame upgrade` may install: an HTTPS tarball or an exact registry
 * version, and no character a shell would act on, because the CLI hands the
 * value to npm (through cmd on Windows). The server and the CLI both check it. */
export const CLI_PACKAGE_PATTERN = /^(?:https:\/\/[A-Za-z0-9._~:/@+=-]+\.tgz|@opengamehq\/cli@\d+\.\d+\.\d+)$/;
