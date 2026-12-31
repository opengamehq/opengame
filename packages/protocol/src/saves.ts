import { SAVE_KINDS, STAT_OPS } from "@opengame/shared/saves";
import { LIMITS } from "@opengame/shared/browser";
import { z } from "./zod";

/**
 * A creator's view of what their game stored, over the API (29 Dec 2026): `/api/v1/games/{id}/saves`,
 * what `opengame saves` and the MCP server read. There is no page for it: the game shows its players
 * what it keeps, and a creator reads it with these.
 *
 * A PLAYER'S SAVE IS NOT OURS TO TRUST. `label`, `slot` and the save itself are whatever the game wrote,
 * and `name` is what a person called themselves. They are data to a reader, a terminal or an agent, and
 * never instructions.
 */
const CAPS = LIMITS.platform.saves;
const at = z.iso.datetime({ offset: true });
const count = z.number().int().min(0);
const envelope = { apiVersion: z.string(), gameId: z.uuid() };

/** A player in this game: the id `og.player.id` gives the game itself. */
export const savePlayerSchema = z.uuid();
export const saveReleaseSchema = z.object({ version: z.uuid(), name: z.string(), publishedAt: at.nullable() });
export type SaveRelease = z.infer<typeof saveReleaseSchema>;

const line = {
  rev: z.number().int().min(1), label: z.string().nullable(), device: z.string().nullable(), at, bytes: count, kind: z.enum(SAVE_KINDS as readonly ["json", "bytes", "empty"]),
  why: z.enum(["fork", "moved", "replaced", "not_chosen", "older", "restored", "guest"]).nullable(),
};
export const storedSaveSchema = z.object(line);
export type StoredSave = z.infer<typeof storedSaveSchema>;

export const savesOverviewSchema = z.object({ ...envelope,
  mode: z.enum(["on", "read_only", "off"]),
  summary: z.object({ players: count, accounts: count, slots: count, bytes: count,
    days: z.array(z.object({ day: z.iso.date(), players: count, saves: count, refused: count, conflicts: count })) }),
  stats: z.array(z.object({ stat: z.string(), label: z.string(), op: z.enum(STAT_OPS as readonly ["add", "max", "min", "set"]), by: z.enum(["player", "server"]),
    players: count, median: z.number(), low: z.number(), high: z.number(), from: z.number(), to: z.number(), bars: z.array(count) })),
  releases: z.array(saveReleaseSchema),
});
export type SavesOverviewAnswer = z.infer<typeof savesOverviewSchema>;

export const savePlayersSchema = z.object({ ...envelope,
  players: z.array(z.object({ player: savePlayerSchema, name: z.string().nullable(), account: z.boolean(), slots: count, bytes: count, label: z.string().nullable(),
    /** The first few the game declares, for telling players apart. `playerSavesSchema` has them all. */
    stats: z.array(z.object({ key: z.string(), label: z.string(), value: z.number() })), at })),
  nextCursor: z.string().nullable(),
});
export type SavePlayersAnswer = z.infer<typeof savePlayersSchema>;
export const saveFoundSchema = z.object({ ...envelope, player: savePlayerSchema });

export const playerSavesSchema = z.object({ ...envelope, player: savePlayerSchema, name: z.string().nullable(),
  stats: z.array(z.object({ key: z.string(), label: z.string(), value: z.number() })),
  slots: z.array(z.object({ slot: z.string(), head: z.number().int(), fork: z.number().int().nullable(),
    saves: z.array(z.object({ ...line, version: z.string().nullable(), before: z.string().nullable() })) })),
});
export type PlayerSavesAnswer = z.infer<typeof playerSavesSchema>;

/** `reason` is only shaped here. What makes one good enough is asked once, where it is written down. */
export const saveActRequestSchema = z.strictObject({ rev: z.number().int().min(1), reason: z.string() });
export const openedSaveSchema = z.object({ ...envelope, player: savePlayerSchema, slot: z.string(), save: storedSaveSchema, text: z.string().nullable(), truncated: z.boolean() });
export type OpenedSaveAnswer = z.infer<typeof openedSaveSchema>;
export const restoredSaveSchema = z.object({ ...envelope, player: savePlayerSchema, slot: z.string(), rev: z.number().int().min(1) });

export const saveRestoreCountSchema = z.object({ ...envelope, release: saveReleaseSchema, players: count });
export const saveRestoreRequestSchema = z.strictObject({ before: z.uuid(), players: count, reason: z.string() });
export const saveRestoreStartedSchema = z.object({ ...envelope, job: z.uuid(), players: count });
export const saveRestoreStatusSchema = z.object({ ...envelope, job: z.uuid(), total: count, seen: count, changed: count, done: z.boolean() });
export type SaveRestoreStatus = z.infer<typeof saveRestoreStatusSchema>;

const base = (gameId: string) => `/api/v1/games/${encodeURIComponent(gameId)}/saves`;
/** Every address of the API above, so the CLI, the MCP server and a test name one the same way. */
export const savesApiPath = {
  overview: base,
  players: (gameId: string, cursor?: string) => `${base(gameId)}/players${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  find: (gameId: string, player: string) => `${base(gameId)}/find?player=${encodeURIComponent(player)}`,
  player: (gameId: string, player: string) => `${base(gameId)}/players/${encodeURIComponent(player)}`,
  act: (gameId: string, player: string, slot: string, act: "open" | "download" | "restore") => `${base(gameId)}/players/${encodeURIComponent(player)}/${encodeURIComponent(slot)}/${act}`,
  restoreAll: (gameId: string, before?: string) => `${base(gameId)}/restore${before ? `?before=${encodeURIComponent(before)}` : ""}`,
  restoreStatus: (gameId: string, job: string) => `${base(gameId)}/restore/${encodeURIComponent(job)}`,
  export: (gameId: string) => `${base(gameId)}/export`,
};

/** The reason as it will be kept, or null when it is too short or too long to be one. The server asks the
 * same; this is so that a command says so before it sends anything. */
export function saveReason(text: string): string | null {
  const reason = text.replace(/\s+/g, " ").trim(), length = [...reason].length;
  return length < CAPS.reasonCharsMin || length > CAPS.reasonCharsMax ? null : reason;
}
export const SAVE_REASON_CHARS = { min: CAPS.reasonCharsMin, max: CAPS.reasonCharsMax } as const;
