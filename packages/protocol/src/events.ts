import { deployTierSchema } from "./deploy-tier";
import { z } from "./zod";

/**
 * Jams and fests as the API answers them and the CLI reads them.
 *
 * One event model with a kind (packages/shared/src/events.ts). `GET /api/v1/jams` keeps its
 * `jams` array for the CLI 0.13 line, which parses it with `jamSummarySchema`, and adds
 * `events` and `teasers` beside it in these shapes. A teaser is a separate list on purpose: it
 * carries kind, number, name and start and nothing else, so no older client and no careless
 * reader can print more about an event that has not opened.
 *
 * Every limit refusal, the new publish caps and the ones that already existed, carries `limit`,
 * `used` and `resetsAt` (null for a limit that never resets), so the CLI can say when a slot
 * frees without knowing which cap it hit.
 */

const iso = z.string().min(1);
const cents = z.number().int().min(0);

export const eventKindSchema = z.enum(["jam", "fest"]);
export type EventKindWire = z.infer<typeof eventKindSchema>;
/** Every phase a stranger can be told about. Drafts and scheduled events never reach the API. */
export const eventPhaseSchema = z.enum(["teaser", "open", "judging", "announced", "archived"]);

export const eventPlaceSchema = z.object({ rank: z.number().int().positive(), label: z.string().min(1), amountCents: cents });

export const eventAwardSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  blurb: z.string().nullable(),
  prizeCents: cents,
  measure: z.enum(["judged", "plays", "x_views", "showcase_video"]),
  hashtags: z.array(z.string()),
});

const entryOptionSchema = z.object({ key: z.string().min(1), name: z.string().min(1) });

/**
 * What an event asks every entry to pick: one of its categories, then one of that category's own
 * options. The labels are the event's words for the two questions. The answers are sent back as
 * keys, `category` and `subcategory`.
 */
export const eventCategoryQuestionSchema = z.object({
  label: z.string().min(1),
  subLabel: z.string().min(1),
  options: z.array(entryOptionSchema.extend({ options: z.array(entryOptionSchema).min(1) })).min(1),
});
export type EventCategoryQuestion = z.infer<typeof eventCategoryQuestionSchema>;

export const eventJudgeSchema = z.object({ handle: z.string().min(1), displayName: z.string().min(1), role: z.enum(["standing", "guest"]) });

/** An event that has opened (open, judging, announced), as `opengame jams` lists it. */
export const eventSummarySchema = z.object({
  /** What `--jam` takes: the descriptive name when the event has one, else kind-number. */
  key: z.string().min(1),
  kind: eventKindSchema,
  number: z.number().int().positive().nullable(),
  name: z.string().min(1),
  urlName: z.string().nullable(),
  phase: z.enum(["open", "judging", "announced"]),
  /** Taking entries now, for this caller: open, not paused, and not a team or admin account. */
  acceptingEntries: z.boolean(),
  startsAt: iso,
  endsAt: iso,
  winnersBy: iso.nullable(),
  theme: z.object({ title: z.string().min(1), brief: z.string() }).nullable(),
  requiresThemeConfirmation: z.boolean(),
  /** Null when the event has no pool or its gallery setting hides the money. */
  prizePoolCents: cents.nullable(),
  /** Each place, when the event's gallery setting shows them. */
  prizes: z.array(eventPlaceSchema).nullable(),
  awards: z.array(eventAwardSchema).nullable(),
  prizesPerPerson: z.number().int().positive().nullable(),
  entriesPerCreator: z.number().int().positive().nullable(),
  /** The caller's entries standing in this event, and what is left. Null for an account that cannot enter. */
  entriesUsed: z.number().int().min(0).nullable(),
  entriesLeft: z.number().int().min(0).nullable(),
  /** The caller's games standing in it, by title, for `opengame jams <key>`. */
  entered: z.array(z.object({ gameId: z.string().min(1), title: z.string().min(1) })).default([]),
  allowsCrossEntry: z.boolean(),
  /** What the event takes, a game always and any of world, decomp and mod (20261216900014):
   * games and worlds unless the event says otherwise. Null from an older server, which never said. */
  entryKinds: z.array(z.enum(["game", "world", "decomp", "mod"])).nullable().default(null),
  /** The genres it takes, by slug and name. Null when it takes every genre, and from an older server. */
  genres: z.array(entryOptionSchema).nullable().default(null),
  /** What it asks every entry to pick. Null when it asks for nothing, and from an older server. */
  category: eventCategoryQuestionSchema.nullable().default(null),
  url: z.url(),
  rulesUrl: z.url().nullable(),
  tracks: z.array(z.object({ key: z.string(), name: z.string(), kind: z.enum(["theme", "sponsor", "award"]) })),
  judges: z.array(eventJudgeSchema).nullable(),
});
export type EventSummary = z.infer<typeof eventSummarySchema>;

/** An event in its teaser week: a name and a start, nothing else. */
export const eventTeaserSchema = z.object({
  kind: eventKindSchema,
  number: z.number().int().positive().nullable(),
  name: z.string().min(1),
  startsAt: iso,
  phase: z.literal("teaser"),
});
export type EventTeaser = z.infer<typeof eventTeaserSchema>;

/** The additions to `GET /api/v1/jams`. Absent from a server older than CLI 0.14. */
export const eventListSchema = z.object({
  events: z.array(eventSummarySchema),
  teasers: z.array(eventTeaserSchema).default([]),
});

/** Why the caller's game cannot go into an open event, as the picker says it. */
export const enterRefusalSchema = z.enum(["at_entry_limit", "event_cross_entry_refused", "barred", "entries_paused", "event_not_open", "kind_not_in_jam", "genre_not_in_event", "game_before_event"]);
export type EnterRefusalWire = z.infer<typeof enterRefusalSchema>;

/**
 * `GET /api/v1/games/{id}/events`: what this game could be entered in now, for its creator.
 * The CLI's question after a publish lists these, so it can only offer what the server takes.
 * `graceUntil` is set on an event that has closed but can still take this build, because it
 * reached OpenGame before the close (the confirm grace).
 */
export const gameEventChoiceSchema = z.object({
  event: eventSummarySchema,
  pickable: z.boolean(),
  refusal: enterRefusalSchema.nullable(),
  entriesUsed: z.number().int().min(0),
  entriesLeft: z.number().int().min(0),
  enteredEntryId: z.string().nullable(),
  graceUntil: iso.nullable().default(null),
  /** On a closed event that can still take this game (`graceUntil` set): when the build from
   * before the close reached OpenGame, which the picker prints as when it was received. Null
   * otherwise, and absent from an older server. */
  receivedAt: iso.nullable().default(null),
});
export type GameEventChoice = z.infer<typeof gameEventChoiceSchema>;
export const gameEventChoicesSchema = z.object({ choices: z.array(gameEventChoiceSchema) });

/** The answer to entering or withdrawing a game. */
export const gameEventEntrySchema = z.object({
  gameId: z.string().min(1),
  entryId: z.string().nullable(),
  entered: z.boolean(),
  event: z.object({ key: z.string().min(1), name: z.string().min(1), endsAt: iso.nullable(), rulesUrl: z.url().nullable() }),
  entriesUsed: z.number().int().min(0),
  entriesPerCreator: z.number().int().positive().nullable(),
  url: z.url(),
  message: z.string().min(1),
});
export type GameEventEntry = z.infer<typeof gameEventEntrySchema>;

export function gameEventsApiPath(gameId: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/events`;
}
export function gameEventEntryApiPath(gameId: string, key: string): string {
  return `/api/v1/games/${encodeURIComponent(gameId)}/events/${encodeURIComponent(key)}`;
}
export function eventApiPath(key: string): string {
  return `/api/v1/jams/${encodeURIComponent(key)}`;
}

/** An answer to the event's category question, as a key from its list. Which keys are right is the
 * event's to say, inside the write. */
const entryKeySchema = z.string().trim().toLowerCase().min(1).max(40);
const entryAnswerShape = {
  /** The creator's word that the game fits a themed event. */
  themeConfirmed: z.boolean().default(false),
  /** One of the event's `category.options`, when it asks. */
  category: entryKeySchema.optional(),
  /** One of that category's own `options`. */
  subcategory: entryKeySchema.optional(),
};
export const enterEventBodySchema = z.object(entryAnswerShape);

/** What the publish and confirm calls take in place of the single `jam` object, which stays accepted. */
export const publishEventSchema = z.object({ slug: z.string().min(1).max(80), ...entryAnswerShape });
/** The same body under the name the web's publish and confirm paths import. */
export const eventEntryRequestSchema = publishEventSchema;
export type EventEntryRequest = z.infer<typeof publishEventSchema>;

export const accountLimitKeySchema = z.enum(["publish_month", "publish_day", "live_games", "deploy_day", "deploy_hour", "reviews_day", "gpu_day", "storage_bytes", "github_imports"]);
export type AccountLimitKey = z.infer<typeof accountLimitKeySchema>;

/** `GET /api/v1/account/limits`: every cap with where the account stands and when it frees. */
export const accountLimitsSchema = z.object({
  items: z.array(z.object({
    key: accountLimitKeySchema,
    limit: z.number().int().min(0),
    used: z.number().int().min(0),
    left: z.number().int().min(0),
    resetsAt: iso.nullable(),
    exempt: z.boolean(),
  })),
  paused: z.object({ reason: z.string().min(1), liftsAt: iso.nullable() }).nullable(),
  /** Absent from a server before 1 Jan 2027; null for an account with no daily limits. */
  deployTier: deployTierSchema.nullable().optional(),
});
export type AccountLimitsWire = z.infer<typeof accountLimitsSchema>;
export type AccountLimitsAnswer = AccountLimitsWire;
export type AccountLimitEntry = AccountLimitsWire["items"][number];

/** The fields every limit refusal carries beside `error` and `message`. */
export const limitRefusalSchema = z.object({
  limit: z.number().int().min(0).nullable(),
  used: z.number().int().min(0).nullable(),
  resetsAt: iso.nullable(),
});
export type LimitRefusalFields = z.infer<typeof limitRefusalSchema>;
export type LimitRefusalAnswer = LimitRefusalFields;

/** The refusals that are limits: each carries `limit`, `used` and `resetsAt`. */
export const LIMIT_REFUSAL_CODES = [
  "publish_month_limited", "publish_day_limited", "live_games_limit", "deploy_day_limited", "deploy_rate_limited",
  "gpu_quota_exhausted", "storage_budget_exhausted", "at_entry_limit", "github_import_limited", "duplicate_build",
  "publishing_paused",
] as const;
/** The ones that never reset: the answer says so, and what to do instead. */
export const LIMITS_THAT_NEVER_RESET = ["github_import_limited", "duplicate_build"] as const;

/**
 * What `--jam` and `/api/v1/jams/{key}` take, read the one way: `fest-1`, `fest-<name>`,
 * `jam-1`, a bare descriptive name or number, or Jam #1's old slug. Only the database can say
 * which event a name belongs to; this says what was asked for.
 */
export function readEventKey(raw: string): { kind: EventKindWire | null; key: string } | null {
  const text = raw.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$|^[a-z0-9]$/.test(text)) return null;
  const prefixed = /^(jam|fest)-(.+)$/.exec(text);
  if (prefixed) return { kind: prefixed[1] as EventKindWire, key: prefixed[2]! };
  return { kind: null, key: text };
}

let shortPacific: Intl.DateTimeFormat | undefined;
const SHORT_PACIFIC = () => shortPacific ??= new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
});

/**
 * An event's instant the way its pages write it: "4 Jan, 9:00am PT". The year is written
 * only when it is not `reference`'s, so a date next spring never reads as this one.
 */
export function eventWhen(at: string | number, options: { time?: boolean; reference?: Date } = {}): string {
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) return typeof at === "string" ? at : "";
  const parts = SHORT_PACIFIC().formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value ?? "";
  const thisYear = SHORT_PACIFIC().formatToParts(options.reference ?? new Date()).find(p => p.type === "year")?.value;
  const year = part("year") !== thisYear ? ` ${part("year")}` : "";
  const day = `${part("day")} ${part("month")}${year}`;
  if (options.time === false) return day;
  return `${day}, ${part("hour")}:${part("minute")}${part("dayPeriod").toLowerCase()} PT`;
}

/** Whole dollars, as the pages write prize money: "$11,500". */
export function dollars(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString("en-US")}`;
}
