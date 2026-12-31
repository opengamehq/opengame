import { z } from "./zod";
import { GALLERY, LIMITS, GAME_GENRE_SLUGS as GENRE_SLUGS, GAME_KINDS, GAME_KIND_SLUGS, compiledCredentialPatterns, parseGameKind, slurTextProblem } from "@opengame/shared/browser";
import { lobbyAllowlist } from "@opengame/shared/lobby-configuration";
import { BOARD_FORMATS, BOARD_KEEPS, COLUMN_AGGS, SCORE_AGGS, WHERE_OPS, crossCheckBoards, parseBoardShape, type BoardShape } from "@opengame/shared/game-boards";
import { STAT_OPS, crossCheckStats, parseStats } from "@opengame/shared/saves";

const cap = LIMITS.platform.manifest;
// Achievement definitions are capped where the API that stores them is, so a manifest
// the CLI accepts is never one that saveAchievement then refuses field by field.
const achievementCap = LIMITS.analytics;
// Only the numbers a declaration is held to, each read by its own path: the CLI and the browser
// carry what this file reads, and the rest of platform.saves is og-saves' rate limits.
const savesCap = {
  stats: { countMax: LIMITS.platform.saves.stats.countMax, keyCharsMax: LIMITS.platform.saves.stats.keyCharsMax, labelCharsMax: LIMITS.platform.saves.stats.labelCharsMax },
};

// Postgres and JSON Schema count code points. String.length counts UTF-16 units,
// so using Zod's ordinary length check here would reject some valid titles.
function text(min: number, max: number) {
  const trimmed = /^(?:\S(?:[\s\S]*\S)?)?(?![\s\S])/;
  return z.string().regex(trimmed, "Remove surrounding spaces.").refine((value) => {
    const length = [...value.trim()].length;
    return value === value.trim() && length >= min && length <= max;
  }, `Use ${min} to ${max} characters, without surrounding spaces.`)
    .meta({ minLength: min, maxLength: max });
}

const boardFormat = z.enum(BOARD_FORMATS)
  .meta({ description: "How the value reads: number, integer, duration_ms, duration_s, percent (0 to 100) or distance_m." });
const boardColumnKey = z.string().regex(/^[a-z][a-z0-9_]*(?![\s\S])/).max(cap.boardColumnKeyCharsMax);
/* What a career column reads from its source board: `score`, or one of that board's columns.
   Whether the column exists is crossCheckBoards', below, since one board cannot see another. */
const boardField = z.string().regex(/^[a-z][a-z0-9_]*(?![\s\S])/).max(cap.boardColumnKeyCharsMax);

export function isBundlePath(value: string): boolean {
  return [...value].length <= cap.pathCharsMax && BUNDLE_PATH.test(value);
}

const BUNDLE_PATH = /^(?!\/)(?![\s\S]*(?:^|\/)\.{1,2}(?:\/|$))(?![\s\S]*[\\\u0000-\u001f\u007f:#?%])[^/]+(?:\/[^/]+)*(?![\s\S])/;
/* The two ways a Windows path fails the pattern get their own sentence, because "Use a
   relative path" does not tell somebody who typed a backslash or a drive letter what is wrong. */
const bundlePath = z.string()
  .refine(value => !value.includes("\\"), "Use forward slashes, as in dist/web, not backslashes.")
  .refine(value => !/^[A-Za-z]:/.test(value), "Use a path relative to opengame.json, as in dist, not a drive letter.")
  .regex(BUNDLE_PATH, "Use a relative path inside the game folder.").refine(isBundlePath)
  .meta({ maxLength: cap.pathCharsMax, description: "Relative POSIX path; no traversal, encoded paths or symlinks." });

export function manifestCredentialIssue(value: Record<string, unknown>): string | undefined {
  // Metadata is uploaded separately from the ZIP. The archive's secret scan
  // cannot protect a key pasted into a description or a local build command.
  const patterns = compiledCredentialPatterns("content");
  function hasCredential(input: unknown): boolean {
    if (typeof input === "string") return patterns.some(({ re }) => re.test(input));
    if (Array.isArray(input)) return input.some(hasCredential);
    return Boolean(input && typeof input === "object" && Object.values(input).some(hasCredential));
  }
  // Local shell commands may reference environment values without containing
  // them. Remove only complete, plain variable references, never defaults,
  // command substitutions or interpolated literal values, before this check.
  const variable = String.raw`\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})`;
  const referenceAssignment = new RegExp(String.raw`(^|\s)[A-Za-z_][A-Za-z0-9_]*=(?:${variable}|"${variable}")(?=\s|$)`, "g");
  const build = value.build && typeof value.build === "object" ? value.build as Record<string, unknown> : undefined;
  const command = typeof build?.command === "string" ? build.command.replace(referenceAssignment, "$1").replace(new RegExp(variable, "g"), "") : build?.command;
  if (hasCredential({ ...value, ...(build ? { build: { ...build, command } } : {}) })) return "Remove credentials from opengame.json before uploading. If a value is real, rotate it. Use environment variables for local build secrets.";
  return undefined;
}

/* What a game is played with. `touch` since 21 Dec 2026: a game that lists it plays on a phone or
   a tablet, full screen, and one that does not is still shown the desktop note there. Every reader
   of a release's controls takes this list rather than one of its own (catalogue.ts on the site,
   detected_details.py and the requirements guard in the database). */
export const GAME_CONTROLS = ["keyboard", "mouse", "gamepad", "touch"] as const;
export type GameControl = (typeof GAME_CONTROLS)[number];
/** Whether controls that list `touch` also list what a computer is played with. */
export function playsOnTheWeb(controls: readonly string[]): boolean {
  return !controls.includes("touch") || controls.includes("keyboard") || controls.includes("mouse");
}
export const TOUCH_NEEDS_WEB = "Add keyboard or mouse. A game with touch controls must also play on a computer.";
/**
 * A release's `requires` as review may act on it: the orientation counts only for a game that
 * lists `touch` and has a web version. Such a game may be portrait only, on a phone and as a
 * column in a desktop window (accepted since 21 Dec 2026); any other
 * is held to a desktop layout whatever it wrote. record.py's `release_requires` is the same rule.
 */
export function reviewRequires(manifest: Pick<GameManifest, "controls" | "requires">): GameRequirements | null {
  if (!manifest.requires) return null;
  const { orientation, ...rest } = manifest.requires;
  return orientation && manifest.controls.includes("touch") && playsOnTheWeb(manifest.controls) ? { ...rest, orientation } : rest;
}
export const GAME_ORIENTATIONS = ["landscape", "portrait", "any"] as const;
export type GameOrientation = (typeof GAME_ORIENTATIONS)[number];

export const gameRequirementsSchema = z.strictObject({
  renderer: z.enum(["webgl", "webgl2", "webgpu"]).optional(),
  threads: z.boolean().optional(),
  desktopOnly: z.boolean().optional(),
  gamepad: z.boolean().optional(),
  /* WHICH WAY UP A PHONE HOLDS IT (21 Dec 2026). Read only for a game whose `controls` include
     `touch`: the touch stage lays the game out this way, and a phone held the other way is shown
     the game turned on its side, to be turned round (`touch-play.ts` on the site). `any` is both
     ways, and the game resizes as the phone turns. Left out, a touch game is `any`. */
  orientation: z.enum(GAME_ORIENTATIONS).optional().describe("Which way up a phone holds a game whose controls list touch: landscape, portrait or any (the default). See https://docs.opengame.io/guides/mobile"),
});
export type GameRequirements = z.infer<typeof gameRequirementsSchema>;

const runtimePins = LIMITS.platform.engineRuntimes.runtimes;

// These settings choose retained local bytes and presentation only. Network,
// script access and cloud policy remain owned by the platform runtime shell.
export const runtimeSettingSchema = z.discriminatedUnion("id", [
  z.strictObject({
    id: z.literal("jsdos"),
    version: z.literal(runtimePins.jsdos.version),
    options: z.strictObject({
      autoStart: z.boolean().optional(),
      renderBackend: z.enum(["webgl", "canvas"]).optional(),
      renderAspect: z.enum(["AsIs", "1/1", "5/4", "4/3", "16/10", "16/9", "Fit"]).optional(),
      imageRendering: z.enum(["pixelated", "smooth"]).optional(),
    }).optional(),
  }),
  z.strictObject({
    id: z.literal("ruffle"),
    version: z.literal(runtimePins.ruffle.version),
    options: z.strictObject({
      letterbox: z.enum(["off", "fullscreen", "on"]).optional(),
      // The shell applies host pause and mute before the first frame. Its
      // explicit-start or automatic-start flow cannot preserve upstream's
      // audio-dependent "auto" heuristic, so only these two modes are exposed.
      autoplay: z.enum(["off", "on"]).optional(),
    }).optional(),
  }),
  z.strictObject({ id: z.literal("pyodide"), version: z.literal(runtimePins.pyodide.version) }),
  z.strictObject({ id: z.literal("wasmoon"), version: z.literal(runtimePins.wasmoon.version) }),
  z.strictObject({ id: z.literal("flutter-canvaskit"), version: z.literal(runtimePins["flutter-canvaskit"].version) }),
]);
export const runtimeSettingsSchema = z.array(runtimeSettingSchema)
  .min(1).max(Object.keys(runtimePins).length)
  .refine(settings => new Set(settings.map(setting => setting.id)).size === settings.length,
    "List each runtime once.");
export type RuntimeSetting = z.infer<typeof runtimeSettingSchema>;
export type RuntimeSettings = z.infer<typeof runtimeSettingsSchema>;

const lobbyId = z.string().max(cap.lobbyIdCharsMax).regex(/^[a-z][a-z0-9_]*(?![\s\S])/)
  .refine(value => !["constructor", "prototype", "__proto__"].includes(value), "Use a different setting ID.");
export const lobbyConfigurationSchema = z.strictObject({
  settings: z.array(z.strictObject({
    key: lobbyId,
    label: text(1, cap.lobbyLabelCharsMax),
    kind: z.enum(["map", "choice"]).optional(),
    default: lobbyId,
    choices: z.array(z.strictObject({
      id: lobbyId,
      label: text(1, cap.lobbyLabelCharsMax),
      description: text(1, cap.lobbyDescriptionCharsMax).optional(),
    })).min(1).max(cap.lobbyChoicesMax),
  })).min(1).max(cap.lobbySettingsMax),
}).superRefine((value, ctx) => {
  try { lobbyAllowlist(value); }
  catch { ctx.addIssue({ code: "custom", message: "List each setting and choice once. Each default must name an available choice." }); }
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > cap.lobbySchemaBytesMax)
    ctx.addIssue({ code: "custom", message: "Shorten the room settings and descriptions." });
  for (const [index, setting] of value.settings.entries()) {
    for (const [field, content] of [["label", setting.label], ...setting.choices.flatMap((choice, i) =>
      [[`choices.${i}.label`, choice.label], [`choices.${i}.description`, choice.description ?? ""]])] as [string, string][]) {
      const problem = slurTextProblem(content);
      if (problem) ctx.addIssue({ code: "custom", path: ["settings", index, ...field.split(".")], message: problem });
    }
  }
});

/**
 * Whether opengame.json's `owner` names this handle. Handles are `citext` with a unique index
 * on the bare column (limits.json `handle`), so `@KaladinOG` and `kaladinog` are one account
 * and the comparison folds case; the pattern is ASCII, so a plain lower-casing is the same
 * fold the database makes. The `@` is optional here because the schema above is what asks
 * for it, with its own sentence, and a missing one is not a different person. The server's
 * ownership proof and the GitHub tab's early read both
 * call this, so the page never says "yours" about a line the server would refuse.
 */
export function manifestOwnerIs(claimed: string, handle: string | null | undefined): boolean {
  return typeof handle === "string" && handle.length > 0 && claimed.trim().replace(/^@/, "").toLowerCase() === handle.trim().toLowerCase();
}

/* The structure an editor can check is spelled out here, with the caps from limits.json.
   What a board MEANS (a column key that is reserved, a key declared twice, a keep rule and
   its runsPerPlayer, how many tag combinations the variants make) is parseBoardShape's,
   called in the superRefine below, because og-api, the SDK's local mode, the deploy and
   the page all ask that one function and a second reading here would drift from it. */
const boardSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]*(?![\s\S])/).max(cap.boardKeyCharsMax),
  order: z.enum(["asc", "desc"]),
  label: text(1, cap.boardLabelCharsMax),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  scoreLabel: text(1, cap.boardColumnLabelCharsMax).optional()
    .meta({ description: "What the score column is called on the board, such as Round. The board's label is the heading above it." }),
  format: boardFormat.optional(),
  keep: z.enum(BOARD_KEEPS).optional()
    .meta({ description: "best (the default) keeps each player's best run for each combination of tags. runs keeps every run, up to runsPerPlayer. career keeps one row per player that adds up their accepted runs on the board named by from; nothing is submitted to it." }),
  from: z.string().regex(/^(?:stat:)?[a-z][a-z0-9_]*(?![\s\S])/, "Write the key of a board, or stat: and the key of a stat, as in stat:xp.").max("stat:".length + savesCap.stats.keyCharsMax).optional()
    .meta({ description: "Where the board's numbers come from when nobody posts runs to it. stat:<key> shows one of this game's stats, and the board then has only key, label, order, scoreLabel and format beside it. A board that already holds scores keeps them and does not become one, so give this a new key and name the old board in the stat's startFrom. When keep is career it is required, and is the key of the board of this game whose accepted runs feed this one, which keeps best or runs, not career." }),
  scoreAgg: z.enum(SCORE_AGGS).optional()
    .meta({ description: "Required when keep is career, and refused otherwise: how a source run's score adds into this board's score. sum, count, max or min." }),
  submit: z.enum(["player", "server"]).optional()
    .meta({ description: "Who posts runs to this board. player (the default): the game in the player's browser. server: only your own game server, with a server key; runs from a browser are refused. A career board has none, since its source board decides." }),
  runsPerPlayer: z.number().int().min(1).max(cap.boardRunsPerPlayerMax).optional()
    .meta({ description: "Required when keep is runs, and refused otherwise: how many runs one player keeps on the board for each combination of tags." }),
  columns: z.array(z.strictObject({
    key: boardColumnKey,
    label: text(1, cap.boardColumnLabelCharsMax),
    format: boardFormat.optional(),
    order: z.enum(["asc", "desc"]).optional(),
    sortable: z.boolean().optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    decimals: z.number().int().min(0).max(4).optional()
      .meta({ description: "How many decimals every value in the column is drawn with, 0 to 4, so a column of rates or averages lines up. A career average or ratio draws one when left out." }),
    // Career boards only, and required on every column of one (parseBoardShape says so).
    agg: z.enum(COLUMN_AGGS).optional()
      .meta({ description: "Career boards only: count, sum, max, min or avg of of over the player's runs, or ratio of two earlier columns." }),
    of: z.union([boardField, z.tuple([boardField, boardField])]).optional()
      .meta({ description: "Career boards only: score or a column of the source board (a count may leave it out), or for a ratio [numerator, denominator], two earlier columns of this board." }),
    where: z.strictObject({ of: boardField, op: z.enum(WHERE_OPS), value: z.number().finite() }).optional()
      .meta({ description: "Career boards only, not on a ratio: count or aggregate only the runs where of compares to value, such as placement eq 1." }),
    scale: z.number().finite().positive().max(1e6).optional()
      .meta({ description: "Ratio only: what the ratio is multiplied by, such as 100 for a percentage. 1 when left out." }),
    requires: z.strictObject({ column: boardField, atLeast: z.number().finite().min(0) }).optional()
      .meta({ description: "Ratio only: the ratio is shown only once that earlier column is at least atLeast, such as 5 matches." }),
  })).max(cap.boardColumnsMax).optional(),
  variants: z.array(z.strictObject({
    key: boardColumnKey,
    label: text(1, cap.boardColumnLabelCharsMax),
    values: z.array(z.strictObject({
      key: z.string().regex(/^[a-z0-9][a-z0-9_-]*(?![\s\S])/).max(cap.boardColumnKeyCharsMax),
      label: text(1, cap.boardColumnLabelCharsMax),
    })).min(1).max(cap.boardVariantValuesMax),
  })).max(cap.boardVariantsMax).optional(),
});

/* A stat as an editor can check it. What a declaration means is parseStats' (saves.js), called in
   the superRefine below: og-api, the SDK and og-saves ask that one function too. */
const statKey = z.string().regex(/^[a-z][a-z0-9_]*(?![\s\S])/, "Use lowercase letters, digits and underscores, starting with a letter.");
const statSchema = z.strictObject({
  key: statKey.max(savesCap.stats.keyCharsMax).meta({ description: "What the game calls the stat, as in stats.add(\"xp\", 5)." }),
  label: text(1, savesCap.stats.labelCharsMax).optional().meta({ description: "A readable name for your own tools, such as XP. The key when left out." }),
  op: z.enum(STAT_OPS, { error: `Choose an op: ${STAT_OPS.join(", ")}.` })
    .meta({ description: "What a change does to the value: add adds to it, max and min keep the higher or the lower, set replaces it." }),
  min: z.number().finite().optional().meta({ description: "The lowest the value goes. A change past it is held here, and the game is told." }),
  max: z.number().finite().optional().meta({ description: "The highest the value goes. A change past it is held here, and the game is told." }),
  by: z.enum(["player", "server"], { error: "Choose player or server." }).optional()
    .meta({ description: "Who may change it. player (the default): the game in the player's browser. server: only your own game server, with a server key." }),
  startFrom: statKey.max(cap.boardKeyCharsMax).optional()
    .meta({ description: "The key of one of this game's boards. A player who has no value yet begins at their score on it." }),
});

/**
 * HOW A GAME IS PLAYED, as a creator says it (17 Nov 2026): single player, private lobbies
 * from X to Y players, or online from X to Y. Three modes, and a count for the two played
 * together:
 *
 *   "players": "single"
 *   "players": { "mode": "private", "min": 2, "max": 8 }    friends join by a code or a link
 *   "players": { "mode": "online", "min": 1, "max": 16 }    matched with strangers
 *
 * `min` 1 is a game that can also be played alone (the games row's `both`), and it defaults
 * to 2. `"auto"`, blank or left out, and review works out how the game is played and the
 * details step offers it as Auto. Metadata only: the game brings its own netcode.
 *
 * The file's word, `players`, and the wire's, `multiplayer`, are one model: the CLI and Drop
 * turn one into the other (`playersToMultiplayer`), and a pull turns it back
 * (`multiplayerToPlayers`), so a creator never has to write `multiplayer` again.
 */
export const PLAYER_LOBBIES = ["private", "online"] as const;
export type PlayerLobbies = typeof PLAYER_LOBBIES[number];
export type Players = { mode: "single" } | { mode: PlayerLobbies; min: number; max: number };
const playerCount = (min: number) => z.number().int().min(min).max(LIMITS.platform.manifest.playersMax);
export const playersSchema = z.union([
  z.literal("single").meta({ description: "Played by one person." }),
  z.strictObject({ mode: z.literal("single") }),
  z.strictObject({
    mode: z.enum(PLAYER_LOBBIES).meta({ description: "private: friends join by a code or a link. online: players are matched with strangers." }),
    min: playerCount(1).optional().meta({ description: "The fewest players a session needs. 1 when it can also be played alone. Defaults to 2." }),
    max: playerCount(2).meta({ description: "The most players in one session." }),
  }).refine(value => (value.min ?? 2) <= value.max, { path: ["min"], message: "Use a smallest number of players no larger than the largest." }),
]).transform((value): Players => value === "single" || value.mode === "single" ? { mode: "single" } : { mode: value.mode, min: value.min ?? 2, max: value.max });

/** The wire's `multiplayer` for a creator's `players`. */
export function playersToMultiplayer(players: Players): NonNullable<GameManifest["multiplayer"]> {
  return players.mode === "single" ? { mode: "none", maxPlayers: 1 }
    : { mode: "p2p", minPlayers: players.min, maxPlayers: players.max, lobbies: players.mode };
}

/** A creator's `players` for the wire's `multiplayer`, old files included: `p2p` without
 *  `lobbies` is private lobbies, and without `minPlayers` it starts at 2, as the games row
 *  has always read a `multiplayer` game. */
export function multiplayerToPlayers(multiplayer: Pick<NonNullable<GameManifest["multiplayer"]>, "mode" | "maxPlayers" | "minPlayers" | "lobbies">): Players {
  if (multiplayer.mode === "none") return { mode: "single" };
  const max = Math.max(2, multiplayer.maxPlayers);
  return { mode: multiplayer.lobbies ?? "private", min: Math.min(multiplayer.minPlayers ?? 2, max), max };
}

export const manifestSchema = z.strictObject({
  $schema: z.literal("https://opengame.io/schema/opengame.json").optional(),
  /* The OpenGame account this project deploys as, written `@handle`. Optional on every path,
     the GitHub tab's included since 10 Nov 2026 (it was required there, as the proof the
     repository was the creator's). When it is present and names somebody else the deploy is
     refused, and for a GitHub deploy our server reads it at the exact commit, so a project
     copied from another creator says so before it uploads. */
  owner: z.string().regex(new RegExp(`^@${LIMITS.handle.pattern.slice(1)}`), "Write your OpenGame handle with its @, like @yourname.").optional(),
  title: text(LIMITS.text.gameTitle.productMin, LIMITS.text.gameTitle.max),
  description: text(LIMITS.text.gameDescription.productMin, LIMITS.text.gameDescription.max),
  tagline: text(0, LIMITS.text.gameTagline.max).optional(),
  /* The message a person reads when init leaves genre blank for them to choose. Zod's own
     was `Invalid option: expected one of "shooter-survival"|"action-adventure"|...`,
     printed three times by `opengame check` on the first walk through init (15 Oct 2026). */
  genre: z.enum(GENRE_SLUGS, { error: `Choose a genre: ${GENRE_SLUGS.join(", ")}.` }),
  /* What the upload is (packages/shared/game-kinds.json). Optional, and absent claims
     nothing rather than claiming a game: every manifest written before 26 Oct 2026 leaves
     it out, and a deploy from one must leave a world a world. `opengame init` writes it
     every time, so a new checkout says what it is. basedOn names the game a decomp or a mod
     is made from; which kinds need it, and which refuse it, is parseGameKind's rule, read
     in the superRefine below rather than restated here. */
  kind: z.enum(GAME_KIND_SLUGS, { error: `Choose a kind: ${GAME_KIND_SLUGS.join(", ")}.` }).optional(),
  basedOn: text(1, LIMITS.text.gameBasedOn.max).optional(),
  build: z.strictObject({
    command: text(1, cap.buildCommandCharsMax).optional(),
    output: z.union([z.literal("."), bundlePath]),
  }).optional(),
  /* Accepted and ignored. Since 30 Oct 2026 OpenGame makes every game's cover itself,
     after approval, and a creator no longer supplies one. The field stays because every
     opengame.json written before then may carry it, and a field this schema does not know
     fails the manifest check: removing it would turn a folder that deployed yesterday into
     one that is refused today. The CLI says once that it can go and sends nothing; the
     server drops it from what an older CLI still sends (the web app's deploy candidate),
     so no release takes a cover from a bundle whichever CLI made it. */
  cover: bundlePath.optional().meta({ deprecated: true,
    description: "Ignored. OpenGame makes the cover after approval; remove this field. Your own banner goes in page.banner, or use opengame banner set." }),
  /* The game's page as the creator dresses it (game page media, 2 Dec 2026): their own banner,
     share image and gallery, each a file in this folder. Applied by `opengame media sync`
     alone, matching files by SHA-256, and never by a deploy: a deploy must not wait on a
     video check, and a page is not part of a build. So it is not website metadata either
     (METADATA_FIELDS), and withoutCover takes it out of what a deploy sends. The spec each
     file is held to is gallery.ts's, read from limits.json. */
  page: z.strictObject({
    banner: bundlePath.optional().meta({ description: "Your own banner: 16:9, 1920x1080 or more. Once it passes review the banner style becomes Your own." }),
    shareImage: bundlePath.optional().meta({ description: "The image links to the game unfurl to: exactly 1200x630. Without it, the card is built from the banner." }),
    gallery: z.array(z.strictObject({
      file: bundlePath.meta({ description: "An image or a video, relative to opengame.json." }),
      title: text(GALLERY.text.titleMin, GALLERY.text.titleMax).optional(),
      description: text(GALLERY.text.descriptionMin, GALLERY.text.descriptionMax).optional(),
      trailer: z.boolean().optional().meta({ description: "Label a video a trailer. Trailers count as videos." }),
    })).max(GALLERY.video.max + GALLERY.image.max)
      .refine(items => new Set(items.map(item => item.file)).size === items.length, "List each gallery file once.")
      .optional().meta({ description: "The gallery, in the order it shows after the banner." }),
  }).optional().meta({ description: "Your game page's banner, share image and gallery. Applied only by opengame media sync, never by a deploy." }),
  /* RELATED GAMES (8 Dec 2026): the creator's other games this one is linked to, each shown on
     the other's page in a Related games row. Each entry names one of the account's own games by
     its slug, its public id or its address on opengame.io. A link is game-wide, not a build's,
     so like `page` this is never part of a deploy (withoutCover takes it out): `opengame related
     --sync` applies it, and a first upload's deploy applies it once, before anything is live
     (packages/cli/src/related.ts). */
  related: z.array(text(1, 200)).max(LIMITS.catalogue.relatedGamesMax, `Link at most ${LIMITS.catalogue.relatedGamesMax} related games.`)
    .refine(items => new Set(items.map(item => item.trim().toLowerCase())).size === items.length, "List each related game once.")
    .optional().meta({ description: "Your other games to show on this game's page under Related games, and to show this one on theirs: each by its slug, its public id or its opengame.io address. Applied by opengame related --sync, and by the first deploy of a new game." }),
  controls: z.array(z.enum(GAME_CONTROLS)).min(1)
    .refine((items) => new Set(items).size === items.length, "List each control once.").meta({ uniqueItems: true }),
  requires: gameRequirementsSchema.optional(),
  /* HOW THE GAME IS PLAYED, ON THE WIRE (17 Nov 2026). What a creator writes in opengame.json
     is `players` (`playersSchema` below); the CLI and Drop turn it into this before a deploy
     (`playersToMultiplayer`), and this is what a release stores and the database reads
     (platform_freeze_candidate). It describes the game and turns nothing on: games bring
     their own netcode, and the SDK's lobbies and the playtest's multiplayer check, removed
     for launch on 5 Nov 2026, stay removed. So `p2p` here means only "played by more than
     one person", and `lobbies` says how they meet: `private` by a code or a link, `online`
     matched with strangers. `minPlayers` 1 is a game that can also be played alone.
     A file written before `players`, with `none` or `p2p` and no `lobbies`, reads as it
     always did: p2p is private lobbies from two players (`multiplayerToPlayers`). Left out
     altogether, review works out how the game is played and the details step offers it as
     Auto. `lobby` is the retired room settings, still parsed so an old checkout deploys. */
  multiplayer: z.strictObject({
    mode: z.enum(["none", "p2p"]).meta({ description: "none: played alone. p2p: played by more than one person, in the game's own netcode." }),
    minPlayers: z.number().int().min(1).max(LIMITS.platform.manifest.playersMax).optional()
      .meta({ description: "With p2p, the fewest players a session needs: 1 when it can also be played alone. Defaults to 2." }),
    maxPlayers: z.number().int().min(1).max(LIMITS.platform.manifest.playersMax).meta({ description: "The most players in one session: 1 with none." }),
    lobbies: z.enum(PLAYER_LOBBIES).optional()
      .meta({ description: "With p2p, how players meet: private, by a code or a link, or online, matched with strangers. Defaults to private." }),
    lobby: lobbyConfigurationSchema.optional(),
  }).optional(),
  leaderboards: z.array(boardSchema).max(cap.boardCountMax).optional(),
  /* STATS (docs/cloud-saves.md). The numbers a game keeps for each player. They describe the build's
     own code, as achievements do, so they are the checkout's and not website metadata
     (METADATA_FIELDS): the website has no control for them, and a stale deploy carries them as sent. */
  stats: z.array(statSchema).max(savesCap.stats.countMax).optional()
    .meta({ description: "The numbers this game keeps for each player, which the SDK's stats change and a leaderboard can show." }),
  /* Declared here and saved through PUT /api/v1/games/{id}/achievements when a deploy is
     ready, the same route a creator could call by hand. The id rule is the SDK's and the
     API's, so an id this accepts is one og.achievements.unlock will send. */
  achievements: z.array(z.strictObject({
    id: z.string()
      .regex(/^[a-z0-9][a-z0-9_-]*(?![\s\S])/, "Use lowercase letters, digits, hyphens and underscores, starting with a letter or digit.")
      .max(achievementCap.achievementIdCharsMax, `Use at most ${achievementCap.achievementIdCharsMax} characters.`),
    // The definitions API counts UTF-16 units (zod's max), where text() counts code points,
    // so an emoji counts twice here too. Otherwise check passes a title the deploy's save refuses.
    title: text(1, achievementCap.achievementTitleCharsMax).refine(value => value.length <= achievementCap.achievementTitleCharsMax,
      `Use at most ${achievementCap.achievementTitleCharsMax} characters; an emoji counts as two.`),
    description: text(0, achievementCap.achievementDescriptionCharsMax).refine(value => value.length <= achievementCap.achievementDescriptionCharsMax,
      `Use at most ${achievementCap.achievementDescriptionCharsMax} characters; an emoji counts as two.`).optional(),
  })).max(achievementCap.achievementDefinitionsMax, `Declare at most ${achievementCap.achievementDefinitionsMax} achievements.`).optional(),
  // Existing checkouts pin a version string. Engine exports may instead opt out
  // of the platform's injected global when they package that build themselves.
  sdk: z.union([
    text(1, cap.boardKeyCharsMax),
    z.strictObject({ inject: z.boolean(), version: text(1, cap.boardKeyCharsMax).optional() }),
  ]).optional(),
  runtimes: runtimeSettingsSchema.optional(),
}).superRefine((value, ctx) => {
  for (const field of ["title", "description", "tagline", "basedOn"] as const) {
    const problem = slurTextProblem(value[field] ?? "");
    if (problem) ctx.addIssue({ code: "custom", path: [field], message: problem });
  }
  /* The one reading of kind and basedOn that the website, the wizard and the database
     share. The enum and text() above already say a kind is not one of the four and a name
     is too long, so those two are not said twice; every other refusal is, the hidden or
     letterless source included. That one was dropped here once (review R32b), so
     `opengame check` passed a zero-width basedOn the freeze then refused after the upload,
     which on the large-game lane is after gigabytes. */
  const kind = parseGameKind(value.kind, value.basedOn);
  if (!kind.ok && kind.field === "basedOn" && kind.code !== "length") {
    ctx.addIssue({ code: "custom", path: ["basedOn"], message: kind.message });
  }
  /* Every game has a web version (21 Dec 2026): a phone-only game is not accepted. Touch is beside a keyboard or a mouse, never instead of them. */
  if (!playsOnTheWeb(value.controls)) ctx.addIssue({ code: "custom", path: ["controls"], message: TOUCH_NEEDS_WEB });
  const credentialIssue = manifestCredentialIssue(value);
  if (credentialIssue) ctx.addIssue({ code: "custom", message: credentialIssue });
  const keys = new Set<string>();
  const shapes: BoardShape[] = [];
  let shaped = true;
  for (const [index, board] of (value.leaderboards ?? []).entries()) {
    // Every label a player reads on the board, not only its heading: a column or a mode is
    // drawn on the game page as large as the board's own label.
    const labels: [(string | number)[], string | undefined][] = [[["label"], board.label], [["scoreLabel"], board.scoreLabel],
      ...(board.columns ?? []).map((column, i): [(string | number)[], string] => [["columns", i, "label"], column.label]),
      ...(board.variants ?? []).flatMap((variant, i) => [[["variants", i, "label"], variant.label] as [(string | number)[], string],
        ...variant.values.map((item, j): [(string | number)[], string] => [["variants", i, "values", j, "label"], item.label])])];
    for (const [path, label] of labels) {
      const problem = slurTextProblem(label ?? "");
      if (problem) ctx.addIssue({ code: "custom", path: ["leaderboards", index, ...path], message: problem });
    }
    if (keys.has(board.key)) ctx.addIssue({ code: "custom", path: ["leaderboards", index, "key"], message: "Use a different board key." });
    keys.add(board.key);
    // Only once the structure has parsed, so a label that is too long is said once, by the
    // field that holds it, rather than again in parseBoardShape's words.
    const shape = boardSchema.safeParse(board).success ? parseBoardShape(board, cap) : null;
    if (shape && !shape.ok) ctx.addIssue({ code: "custom", path: ["leaderboards", index], message: shape.reason });
    if (shape?.ok) shapes.push(shape.shape); else shaped = false;
  }
  /* What one board cannot check about another: a career board's source exists and is not a
     career board, what its columns read is the source's score or a column of it, and its
     variants are the source's. Only once every board has parsed, so a broken source is said
     once, by its own field. The reason opens with the career board's key, which finds it. */
  const crossed = shaped ? crossCheckBoards(shapes) : null;
  if (crossed) {
    const index = shapes.findIndex(shape => shape.keep === "career" && (crossed.startsWith(`${shape.key}:`) || crossed.startsWith(`${shape.key}.`)));
    ctx.addIssue({ code: "custom", path: index < 0 ? ["leaderboards"] : ["leaderboards", index], message: crossed });
  }
  for (const [index, stat] of (value.stats ?? []).entries()) {
    const problem = slurTextProblem(stat.label ?? "");
    if (problem) ctx.addIssue({ code: "custom", path: ["stats", index, "label"], message: problem });
  }
  // As with the boards: only once the structure has parsed, so each mistake is said once.
  const stats = (value.stats ?? []).every(stat => statSchema.safeParse(stat).success) ? parseStats(value.stats, savesCap) : null;
  if (stats && !stats.ok) ctx.addIssue({ code: "custom", path: ["stats", ...(stats.index === undefined ? [] : [stats.index])], message: `${stats.reason}.` });
  const mismatch = stats?.ok && shaped ? crossCheckStats(stats.stats, shapes) : null;
  if (mismatch) ctx.addIssue({ code: "custom", path: [mismatch.field, mismatch.index], message: `${mismatch.reason}.` });
  const ids = new Set<string>();
  for (const [index, achievement] of (value.achievements ?? []).entries()) {
    for (const field of ["title", "description"] as const) {
      const problem = slurTextProblem(achievement[field] ?? "");
      if (problem) ctx.addIssue({ code: "custom", path: ["achievements", index, field], message: problem });
    }
    if (ids.has(achievement.id)) ctx.addIssue({ code: "custom", path: ["achievements", index, "id"], message: "Use a different achievement id. Each one is listed once." });
    ids.add(achievement.id);
  }
  if (value.multiplayer?.mode === "p2p" && value.multiplayer.maxPlayers < 2) {
    ctx.addIssue({ code: "custom", path: ["multiplayer", "maxPlayers"], message: "Multiplayer games need at least two players." });
  }
  if (value.multiplayer?.mode === "none" && value.multiplayer.maxPlayers !== 1) {
    ctx.addIssue({ code: "custom", path: ["multiplayer", "maxPlayers"], message: "Single-player games have one player." });
  }
  if (value.multiplayer?.mode === "p2p" && value.multiplayer.minPlayers !== undefined && value.multiplayer.minPlayers > value.multiplayer.maxPlayers) {
    ctx.addIssue({ code: "custom", path: ["multiplayer", "minPlayers"], message: "Use a smallest number of players no larger than the largest." });
  }
  if (value.multiplayer?.mode === "none" && (value.multiplayer.lobbies !== undefined || (value.multiplayer.minPlayers ?? 1) !== 1)) {
    ctx.addIssue({ code: "custom", path: ["multiplayer"], message: "Single-player games have one player and no lobbies." });
  }
  if (value.multiplayer?.mode === "none" && value.multiplayer.lobby) {
    // Not "set mode p2p": that would advertise the legacy value the comment above retires.
    ctx.addIssue({ code: "custom", path: ["multiplayer", "lobby"], message: "Remove lobby. Room settings were part of multiplayer, which has been removed." });
  }
});

export type GameManifest = z.infer<typeof manifestSchema>;

/** The opengame.json fields that take "auto", or may be left out, in the file a creator edits. */
/* `players` since 17 Nov 2026: left out, the release carries no `multiplayer` and review works out
   how the game is played (`playersSchema`). Unlike the others it is never named in a deploy's
   `provisional`, because the missing field already says it. */
export const AUTO_MANIFEST_FIELDS = ["title", "tagline", "description", "genre", "controls", "players"] as const;

export function manifestJsonSchema() {
  const schema = z.toJSONSchema(manifestSchema);
  const runtimeSchema = schema.properties?.runtimes;
  if (!runtimeSchema || typeof runtimeSchema !== "object") {
    throw new Error("The runtime settings JSON Schema must be an object.");
  }
  const boardsSchema = schema.properties?.leaderboards as { items?: Record<string, unknown> } | undefined;
  if (!boardsSchema?.items || typeof boardsSchema.items !== "object") {
    throw new Error("The leaderboards JSON Schema must describe its items.");
  }
  return {
    ...schema, $id: "https://opengame.io/schema/opengame.json",
    properties: {
      ...schema.properties,
      runtimes: {
        ...runtimeSchema,
        // With a finite ID set, contains can express per-ID uniqueness even
        // when two entries have different options or versions.
        allOf: Object.keys(runtimePins).map(id => ({
          contains: { type: "object", properties: { id: { const: id } }, required: ["id"] },
          minContains: 0,
          maxContains: 1,
        })),
      },
      leaderboards: {
        ...boardsSchema,
        // parseBoardShape's keep rules, which an editor can check: a board that keeps every
        // run says how many, and a board that keeps the best has nothing to count; a career
        // board names its source and score aggregate, has no bounds, and every column of it
        // aggregates, while no other board's column does. A board from a stat takes no runs, so
        // it has nothing that describes one.
        items: { ...boardsSchema.items, allOf: [{
          if: { required: ["keep"], properties: { keep: { const: "runs" } } },
          then: { required: ["runsPerPlayer"] },
          else: { not: { required: ["runsPerPlayer"] } },
        }, {
          if: { required: ["keep"], properties: { keep: { const: "career" } } },
          then: { required: ["from", "scoreAgg"], not: { anyOf: [{ required: ["min"] }, { required: ["max"] }, { required: ["submit"] }] },
            properties: { from: { not: { pattern: "^stat:" }, maxLength: cap.boardKeyCharsMax }, columns: { items: { required: ["agg"], not: { anyOf: [{ required: ["min"] }, { required: ["max"] }] } } } } },
          else: { not: { required: ["scoreAgg"] },
            properties: { from: { pattern: "^stat:" }, columns: { items: { not: { anyOf: ["agg", "of", "where", "scale", "requires"].map(key => ({ required: [key] })) } } } } },
        }, {
          if: { required: ["from"], properties: { from: { pattern: "^stat:" } } },
          then: { properties: { keep: { const: "best" } }, not: { anyOf: ["min", "max", "columns", "variants", "submit"].map(key => ({ required: [key] })) } },
        }] },
      },
    },
    allOf: [{
      if: { required: ["multiplayer"], properties: { multiplayer: { properties: { mode: { const: "none" } }, required: ["mode"] } } },
      then: { properties: { multiplayer: { properties: { maxPlayers: { const: 1 }, minPlayers: { const: 1 } }, not: { anyOf: [{ required: ["lobby"] }, { required: ["lobbies"] }] } } } },
    }, {
      if: { required: ["multiplayer"], properties: { multiplayer: { properties: { mode: { const: "p2p" } }, required: ["mode"] } } },
      then: { properties: { multiplayer: { properties: { maxPlayers: { minimum: 2 } } } } },
    }, {
      // A decomp or a mod names the game it is made from; a game, a world or a manifest
      // with no kind (which is a game) names none.
      if: { required: ["kind"], properties: { kind: { enum: GAME_KINDS.filter(k => k.basedOn).map(k => k.slug) } } },
      then: { required: ["basedOn"] },
      else: { not: { required: ["basedOn"] } },
    }, {
      // `playsOnTheWeb`: touch comes beside a keyboard or a mouse.
      if: { required: ["controls"], properties: { controls: { type: "array", contains: { const: "touch" } } } },
      then: { properties: { controls: { contains: { enum: ["keyboard", "mouse"] } } } },
    }],
    // The remaining sibling-value and shared text-policy checks run through
    // parseManifest in the CLI and API before accepting a manifest. Editors get
    // the structural constraints and the finite runtime ID uniqueness rules.
    "x-opengame-semantic-checks": ["leaderboard keys are unique", "achievement ids are unique", "each leaderboard min is no greater than max",
      "each leaderboard column, variant and variant value key is declared once, and no column is keyed score, rank, player, name or all",
      `each leaderboard's variants make at most ${cap.boardVariantCombosMax} tag combinations, counting a run that leaves a variant out`,
      "each column's min is no greater than its max",
      "a career board's from names another board of this game that keeps best or runs, every of and where.of is score or one of that board's columns, and its variants and values are that board's",
      "a career column's ratio divides two columns declared before it that are not ratios, and its requires names one of them; a ratio has no where, and only a ratio has scale or requires",
      "a count may leave of out; every other aggregate names it",
      "stat keys are unique, and each stat's min is no greater than its max", "a board from stat:<key> names a stat this game declares, in descending order when its op is add or max, ascending when it is min, and either when it is set",
      "a stat's startFrom names a board of this game that does not show that stat", "room setting keys and choice IDs are unique", "each room default names an available choice", "room metadata fits the shared UTF-8 byte limit", "metadata passes the shared lexical slur check"],
  };
}

/**
 * The JSON Schema of opengame.json as a creator edits it, published at
 * opengame.io/schema/opengame.json for editors. It is `manifestJsonSchema` with Auto: each of
 * AUTO_MANIFEST_FIELDS also takes "auto" and may be left out (the owner, 13 Nov 2026). The CLI
 * reads those as placeholders named provisional (packages/cli/src/auto.ts), so the deploy
 * request and the API keep the strict `manifestJsonSchema`.
 */
export function manifestFileJsonSchema() {
  const schema = manifestJsonSchema();
  const properties = { ...schema.properties } as Record<string, unknown>;
  const autoText = { type: "string", pattern: "^\\s*(?:[Aa][Uu][Tt][Oo])?\\s*$" };
  for (const field of AUTO_MANIFEST_FIELDS) {
    /* Every spelling the CLI reads as Auto (packages/shared isAutoValue): "auto" in any case,
       blank, or null. Only the exact "auto" was allowed, so "AUTO" or the "" an older init
       wrote deployed fine and showed as an error in the editor (Greptile, opengamehq/opengame#12).
       Controls also take an empty list or a list of Auto, as packages/cli/src/auto.ts reads them
       (Greptile, opengamehq/opengame#13). */
    if (properties[field]) properties[field] = { anyOf: [properties[field],
      { ...autoText, description: "Auto: review writes it from the game, and you accept or change it on the deploy's page." },
      { type: "null" },
      ...(field === "controls" ? [{ type: "array", items: autoText, description: "Auto, as a list: empty, or every entry auto." }] : [])] };
  }
  /* `players`, the file's word for how the game is played (`playersSchema`), which the CLI and
     Drop send as `multiplayer`. Auto too: left out, blank or "auto" and review works it out. A
     file names one of the two, never both. */
  properties.players = { anyOf: [z.toJSONSchema(playersSchema, { io: "input" }),
    { ...autoText, description: "Auto: review works out how the game is played, and you accept or change it on the deploy's page." }, { type: "null" }],
  description: "How the game is played: \"single\", or { \"mode\": \"private\" | \"online\", \"min\", \"max\" }. Leave it out for Auto." };
  return { ...schema, required: (schema.required ?? []).filter(field => !(AUTO_MANIFEST_FIELDS as readonly string[]).includes(field)), properties,
    allOf: [...(schema.allOf ?? []), { not: { required: ["players", "multiplayer"] } }] };
}

export function parseManifest(input: unknown): GameManifest {
  return manifestSchema.parse(input);
}

/** The manifest with the retired cover field and the page block taken out: what a deploy
 * sends, what a staged copy carries, and what the server reads from whatever a CLI sent.
 * One function, so the CLI and the server cannot disagree about what "ignored" means. The
 * page block is the creator's and `opengame media sync` applies it; sent with a build, it
 * would be refused by every server older than the block itself. */
export function withoutCover<T extends { cover?: unknown; page?: unknown; related?: unknown }>(manifest: T): Omit<T, "cover" | "page" | "related"> {
  /* `related` is game-wide as the page block is, and goes the same way: never with a build. */
  const { cover: _retired, page: _page, related: _related, ...rest } = manifest;
  return rest;
}

// Build output, the local command, editor schema, SDK and runtime pins describe the
// checkout. Only these product fields participate in website metadata revisions. kind and
// basedOn are here because a reviewer corrects them on the game (set_game_kind) and the
// metadata head holds them, as it holds genre; a pull brings both down, and a game or a
// world on the website takes basedOn out of the checkout with it.
//
// cover left this list on 30 Oct 2026, when it stopped being something a creator chooses.
// A head may still hold one for a game that had it before then, and the deploy carries
// that forward on its own (candidate.ts); it is no longer a field to sync, to pull, or to
// report as kept.
export const METADATA_FIELDS = ["title", "description", "tagline", "genre", "kind", "basedOn", "controls", "requires", "multiplayer", "leaderboards"] as const;
export type GameMetadata = Pick<GameManifest, typeof METADATA_FIELDS[number]>;

export function gameMetadata(manifest: GameManifest): GameMetadata {
  return Object.fromEntries(METADATA_FIELDS.filter(key => manifest[key] !== undefined)
    .map(key => [key, manifest[key]])) as GameMetadata;
}

export function resolveMetadata(
  local: GameManifest, server: GameManifest, baseRevision: number | null,
  serverRevision: number, useLocal = false,
): { manifest: GameManifest; conflicts: string[]; source: "local" | "server" } {
  if (!Number.isSafeInteger(serverRevision) || serverRevision < 1 ||
    (baseRevision !== null && (!Number.isSafeInteger(baseRevision) || baseRevision < 1 || baseRevision > serverRevision))) {
    throw new Error("Metadata revision is invalid. Pull the current game metadata and retry.");
  }
  const conflicts = METADATA_FIELDS.filter(key =>
    JSON.stringify(local[key]) !== JSON.stringify(server[key]));
  const stale = baseRevision === null || baseRevision < serverRevision;
  const source = stale && !useLocal ? "server" : "local";
  const manifest = source === "server" ? { ...checkoutFields(local), ...gameMetadata(server) } as GameManifest : local;
  return { manifest, conflicts: stale ? conflicts : [], source };
}

/**
 * Everything in the manifest that is the checkout's rather than the website's: every field
 * but METADATA_FIELDS and the retired cover. Taken by subtraction, so a field added to the
 * schema later is carried without anybody remembering to list it here.
 *
 * It was a list until 27 Nov 2026 (build, sdk, runtimes, achievements, $schema), and `owner`
 * was never on it. platform_freeze_candidate refuses a manifest whose non-metadata fields
 * differ from the request's (metadata_selection_mismatch), so the first Drop update whose
 * opengame.json named its owner, SUB-2435, was refused on every retry and sat at "Queued
 * for checks" for three and a half hours. Any client sends `owner` when the file has it (the
 * CLI, the GitHub tab and Drop alike), and any update without a current metadata revision
 * takes this branch; `opengame init` never writes it, which is why it went unseen.
 */
function checkoutFields(local: GameManifest): Partial<GameManifest> {
  const product: ReadonlySet<string> = new Set([...METADATA_FIELDS, "cover"]);
  return Object.fromEntries(Object.entries(local).filter(([key, value]) => !product.has(key) && value !== undefined));
}
