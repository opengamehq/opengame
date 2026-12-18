/**
 * Which game domain this page is on, and OpenGame's services on the same one.
 *
 * Games were served only from `opengame.gg` until 18 Dec 2026, when Xfinity Advanced
 * Security began refusing it, and since then the site frames them on `opengamesandbox.com`
 * (packages/shared/src/game-domain.ts). The same Workers answer both, so a game reaches
 * `api.` on the domain it was served from: a player whose network refuses `opengame.gg`
 * never loaded a game from it, and should not be sent back there for its scores. The build
 * still names the `opengame.gg` services (limits.json, allowedGameOrigins), which is what a
 * game served anywhere else keeps using.
 *
 * Kept here rather than imported from packages/shared because this is published code.
 */
// Every byte here is in every game's core, which build.mjs holds to a gzip budget, so
// these are regular expressions rather than a list and a loop. A missing hostname reads as
// "undefined", which matches none of them.

/** True when `hostname` is either game domain or a host under one. */
export function isGameDomainHost(hostname?: string | null): boolean {
  return /(^|\.)(opengamesandbox\.com|opengame\.gg)$/.test(hostname!);
}

/**
 * `configured` (a build-time origin on `opengame.gg`, no trailing slash) moved onto
 * `opengamesandbox.com` when the page is served from there, and unchanged otherwise: a page
 * on `opengame.gg`, on loopback, or anywhere else.
 */
export function onPageGameDomain(configured: string, hostname = globalThis.location?.hostname): string {
  return /(^|\.)opengamesandbox\.com$/.test(hostname!) ? configured.replace(/\.opengame\.gg$/, '.opengamesandbox.com') : configured;
}

/** The single label of a game host on either domain, or null. */
export function gameHostLabelOf(hostname?: string | null): string | null {
  return /^([a-z0-9][a-z0-9-]*)\.(opengamesandbox\.com|opengame\.gg)$/.exec(hostname!)?.[1] ?? null;
}
