/**
 * Where this browser keeps what a player has of each stat. stats.ts writes it and the local mock's
 * leaderboards read it (leaderboards.ts, `stored`), and the two are built into separate files, so the
 * name is made in one place. It has the player in it: a guest in one tab and an account in another
 * are two players, on one localhost.
 */
export const STATS = 'og:stats:1:', LAST = '/values';
/** The folder a game is in: two games on one localhost are two games. */
export const folder = (href: string) => new URL('./', href).pathname;
export const statPath = (scope: string, player: string) => `${STATS}${scope}${encodeURIComponent(player)}`;
