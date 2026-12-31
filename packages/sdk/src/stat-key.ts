/**
 * Where this browser keeps what a player has of each stat. stats.ts writes it and the local mock's
 * leaderboards read it (leaderboards.ts, `stored`), and the two are built into separate files, so the
 * name is made in one place. It has the player in it: a guest in one tab and an account in another
 * are two players, on one localhost.
 */
export const STATS = 'og:stats:1:', LAST = '/values';
/** The folder a game is in: two games on one localhost are two games. */
export const folder = (href: string) => new URL('./', href).pathname;
/** Where the mock keeps the best run on a board, and so where a stat that says `startFrom` begins. */
export const boardPath = (href: string, board: string) => `og:dev:leaderboard:v1:${folder(href)}opengame.json:${board}`;
export const statPath = (scope: string, player: string) => `${STATS}${scope}${encodeURIComponent(player)}`;
/**
 * When this player reached the value they have now of each stat, which is a board's `createdAt`, as
 * platform_put_stat_scores has it hosted. The value is kept beside its time, so a time is only ever
 * read for the value it is of, and one kept by an SDK from before this gets its own at first sight.
 * Not under `/`, where the changes that wait are: `@` cannot be in a player's part of the name.
 * `from` is the guest who has just signed in: a value that is still theirs brings its time along.
 */
export const SINCE = '@since';
export function since(store: Storage, path: string, values: Record<string, unknown>, from?: string): Record<string, [value: unknown, at: string]> {
  const read = (of: string) => JSON.parse(store.getItem(of + SINCE) ?? '{}'), kept = read(path), theirs = from ? read(from) : {};
  let changed = false;
  for (const stat in values) if (kept[stat]?.[0] !== values[stat]) { kept[stat] = theirs[stat]?.[0] === values[stat] ? theirs[stat] : [values[stat], new Date().toISOString()]; changed = true; }
  if (changed) try { store.setItem(path + SINCE, JSON.stringify(kept)); } catch { /* full: the next read says it again */ }
  return kept;
}
