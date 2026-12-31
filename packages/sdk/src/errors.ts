/*
 * Every error code the SDK can hand a game, in one table.
 *
 * `scripts/error-docs.mjs` writes the README's and AGENTS.md's catalogue from these
 * rows, so the sentence a coding agent reads in the docs is the sentence it finds on
 * the result. Core, leaderboard and achievement calls return `{ ok: false, error }`
 * with these codes instead of throwing.
 *
 * A hint names what to do, not what went wrong inside the SDK. Codes passed through from
 * the page or the broker are listed too, because a game sees them as they are.
 */
import { eventsPerMinute, scoreMetaRule } from './score-meta.js';

/** Error code, delivery type, retry advice and recovery text. */
export type ErrorEntry = Readonly<{ code: string; where: 'result' | 'both'; retryable: boolean; hint: string }>;

export const errorCatalogue: readonly ErrorEntry[] = Object.freeze([
  // Core, events and leaderboards. Returned, never thrown.
  { code: 'unavailable', where: 'both', retryable: false, hint: 'The page did not offer this capability. Check og.capabilities first; the local mock simulates account, leaderboard and analytics features.' },
  { code: 'invalid_event', where: 'result', retryable: false, hint: 'Event names are lowercase letters, digits and underscores, starting with a letter, at most 48 characters, and 1 KB with properties.' },
  { code: 'rate_limited', where: 'both', retryable: true, hint: `Too many calls in the window. Events allow ${eventsPerMinute} a minute. Wait, then try again.` },
  { code: 'invalid_board', where: 'result', retryable: false, hint: 'Use a board key declared in opengame.json: lowercase letters, digits and underscores, starting with a letter.' },
  { code: 'board_unavailable', where: 'result', retryable: false, hint: 'This board is not declared in opengame.json, or the published game has no such board.' },
  { code: 'invalid_score', where: 'result', retryable: false, hint: 'Scores are finite numbers.' },
  { code: 'invalid_meta', where: 'result', retryable: false, hint: `Score metadata takes only ${scoreMetaRule}. Keep strings short.` },
  { code: 'invalid_run', where: 'result', retryable: false, hint: "A run's stats are finite numbers keyed by the board's columns, and its tags name one of the board's variants and one of its values. A career board takes no runs; submit to the board it is fed from. The reason names the field or the source board." },
  { code: 'invalid_limit', where: 'result', retryable: false, hint: 'A read limit is a positive integer. Values above the maximum are capped.' },
  { code: 'invalid_query', where: 'result', retryable: false, hint: "Sort by score or a sortable column, filter by the board's variants, and page top() with a whole-number offset. The reason names the part." },
  { code: 'invalid_manifest', where: 'result', retryable: false, hint: 'opengame.json has an invalid leaderboards list. The reason names the board and the field; opengame check says the same.' },
  { code: 'gesture_required', where: 'result', retryable: true, hint: 'Call og.openLink, or a radio control that makes sound (radio from @opengamehq/sdk/radio, or OpenGame.radio), directly from a click or key handler. For a link, then confirm the destination on the OpenGame page.' },
  // The radio (@opengamehq/sdk/radio, or OpenGame.radio). The page plays the radio and refuses these, and the SDK passes them through.
  { code: 'muted', where: 'result', retryable: true, hint: "The player has silenced this game on OpenGame, or another part of the page has the speakers, so the radio stays quiet. Offer Play again once og.audio.onHostMute reports false." },
  { code: 'not_found', where: 'result', retryable: false, hint: 'No station, genre or song by that id. Use the ids the radio’s stations() and tracks() return.' },
  { code: 'invalid_request', where: 'result', retryable: false, hint: 'The API could not read the request. Check the arguments against the README.' },
  { code: 'invalid_achievement', where: 'result', retryable: false, hint: 'Use a declared achievement ID with lowercase letters, digits, hyphens or underscores within the shared length limit.' },
  { code: 'achievement_unavailable', where: 'result', retryable: true, hint: 'The achievement service refused the request. Check the published game and retry when it is available.' },
  // Both are returned by og.achievements. They went out of this table with the room codes
  // on 3 Nov 2026 while achievements.ts kept returning them, so the README stopped naming
  // two codes a game can get, and the plugins that take their hint from this table had none
  // to give. tests/error-codes.test.mjs reads every code the source can
  // return and fails on one missing here.
  { code: 'unavailable_in_preview', where: 'result', retryable: false, hint: 'Achievements work in a published game only. A preview answers this every time; unlock and list them after publishing.' },
  { code: 'network', where: 'result', retryable: true, hint: 'The request failed before any service answered. Check the connection, then try again.' },
  { code: 'cancelled', where: 'result', retryable: true, hint: 'The call was stopped before it finished: the player chose Keep playing on a link, or the request was given up. Nothing to fix.' },
  { code: 'timeout', where: 'result', retryable: true, hint: 'The page did not answer in time. Try again.' },
  { code: 'session_changed', where: 'both', retryable: true, hint: 'The player signed in, out or switched account. Read the player again.' },
  { code: 'disposed', where: 'both', retryable: false, hint: 'og.dispose() was called on this client.' },
  { code: 'invalid_response', where: 'both', retryable: true, hint: 'A service answered with something the SDK does not accept. Try again, and report it if it repeats.' },
  // Saves and stats (@opengamehq/sdk/saves, or OpenGame.saves and OpenGame.stats). A save refused for any
  // of these is still in this browser, unless its row says otherwise.
  { code: 'invalid_slot', where: 'result', retryable: false, hint: 'A slot name is up to 64 lowercase letters, digits, hyphens and underscores, and does not begin with og-. A version is a whole number from 1.' },
  { code: 'invalid_save', where: 'result', retryable: false, hint: 'Save a JSON value, a Uint8Array or an ArrayBuffer with something in it. Nothing was kept. Use clear() to empty a slot.' },
  { code: 'newer_format', where: 'result', retryable: false, hint: "The save was made by a newer version of the game than this one, so it is not loaded and nothing replaces it. Raise the slot's version when the shape of the save changes, and ask the player to load the page again." },
  { code: 'upgrade_failed', where: 'result', retryable: false, hint: "The slot's upgrade() threw, so the save is left as it was and nothing replaces it. The reason has the message. Fix upgrade() and publish again." },
  { code: 'too_large', where: 'result', retryable: false, hint: 'The save is over the size limit. It is kept in this browser and not on OpenGame.' },
  { code: 'quota', where: 'result', retryable: false, hint: "The player has no room left for this game's saves. It is kept in this browser and not on OpenGame. Use fewer slots, or clear() the ones not needed." },
  { code: 'slots_full', where: 'result', retryable: false, hint: 'The player has as many slots as one game may use. It is kept in this browser and not on OpenGame.' },
  { code: 'moved', where: 'result', retryable: false, hint: 'The player is playing this slot in another tab or on another device, so this page stopped sending. It goes on from the newest save when they come back to it, or when you call load().' },
  { code: 'not_loaded', where: 'result', retryable: false, hint: 'This player already has a save in this slot and the game has not loaded it, so nothing was replaced. Call load() before save().' },
  { code: 'save_deleted', where: 'result', retryable: false, hint: 'This save was deleted for good while the game was running, with the player\'s account or because they asked. Nothing is kept.' },
  { code: 'storage_unavailable', where: 'result', retryable: true, hint: 'This browser would not store the save, because its storage is blocked or full, and OpenGame does not have it either. It is in memory until the page closes.' },
  { code: 'invalid_stat', where: 'result', retryable: false, hint: 'Use a stat declared in opengame.json, with the call that matches its op, and a finite number. The reason names the stat.' },
  { code: 'server_only', where: 'result', retryable: false, hint: "This stat is declared with by: \"server\", so only the game's own server may change it." },
  { code: 'busy', where: 'result', retryable: true, hint: 'Too many requests are waiting on the page. Let one finish first.' },
]);

const byCode = new Map(errorCatalogue.map(entry => [entry.code, entry]));
const unknown = { retryable: false, hint: 'Not in the SDK error catalogue. See packages/sdk/README.md.' };
/** Whether a code is one the SDK names. The bridge answers a native game only with these;
 * comparing a returned hint against the fallback sentence broke the day the sentence gained
 * a full stop, and every unknown code went through as if it were a catalogued one. */
export function isCatalogued(code: string): boolean {
  return byCode.has(code);
}
export function describeError(code: string): { retryable: boolean; hint: string } {
  return byCode.get(code) ?? unknown;
}
