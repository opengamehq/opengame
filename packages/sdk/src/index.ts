import { Achievements } from './achievements.js';
import { discard, readJson } from './response.js';
import { onPageGameDomain } from './game-domain.js';
import { runtimeHealth, type RuntimePolicy } from './runtime-health.js';
export type { Achievement, AchievementUnlock, AchievementResult } from './achievements.js';
import { installed, install } from './installation.js';
import { externalGameLink } from "@opengame/shared/game-links";
import { joinLink, normaliseJoinCode } from "@opengame/shared/join-code";
import { readAvatarLook } from "@opengame/shared/avatar-look";
import { readCharacterRecipe } from "@opengame/shared/character-look-wire";
import { DEV_PROOF_PREFIX, PROOF_ISSUER, PROOF_NONCE } from "@opengame/shared/player-proof";
import { sanitizeGameEventProps, type GameEventPolicy } from "@opengame/shared/game-events";
import { Leaderboards, type Leaderboard, type LeaderboardConfig, type PlayerStats } from "./leaderboards.js";
export type { Leaderboard, LeaderboardColumn, LeaderboardFormat, LeaderboardPage, LeaderboardQuery, LeaderboardRun, LeaderboardShape, LeaderboardVariant,
  PlayerStat, PlayerStatEntry, PlayerStats, ScoreEntry, ScoreMeta, ScoreReceipt } from "./leaderboards.js";
/** `dev.player` chooses the local mock's identity, so a game can be checked as a
 * guest, a signed-in player, or an account that has not claimed a handle yet.
 * `?og-dev-player=guest|signed-in|no-handle` on the page URL does the same. The
 * signed-in player has an avatar with a look and a character, as a hosted player who
 * has made an OG does. */
export type DevPlayer = 'guest' | 'signed-in' | 'no-handle';
/** Options for the first `init` call. `manifest` supplies local board settings;
 * `dev.player` selects the local identity. Later calls reuse initialization. */
export type InitOptions = { manifest?: unknown; dev?: { player?: DevPlayer } };

/** The SDK leaves the game loop and rendering context to the game. The injected
 * global starts the hosted handshake on load; `init` starts lifecycle and health
 * reporting, and `dispose` removes listeners and timers. */
declare const __SDK_CONFIG__: {
  runtime: RuntimePolicy;
  batchMax: number; batchBytesMax: number; eventsMax: number; eventTimeoutMs: number; achievementIdCharsMax: number;
  leaderboards: LeaderboardConfig;
  eventPolicy: GameEventPolicy; handshakeRetryMs: number; parentOrigins: string[]; developmentParentOrigins: string[]; rateWindowMs: number;
  externalLinkUrlCharsMax: number; externalLinkConfirmationMs: number;
  proofTtlSeconds: number;
  version: string; handshakeTimeoutMs: number; sessionPendingTimeoutMs: number; eventBatchMs: number; eventsPerMinute: number;
  eventNameMax: number; eventBytesMax: number; eventKeys: readonly string[]; eventsApiOrigin: string;
};
export type Capability = 'identity' | 'leaderboards' | 'analytics' | 'external-links' | 'avatar' | 'related-games' | 'player-proof' | 'saves';
/** A signed token that identifies the player, for your server. `expiresAt` is an ISO time. */
export type PlayerProof = Readonly<{ token: string; expiresAt: string }>;
/** One of the games this game's creator linked it to on OpenGame, as `og.related()` lists it.
 * `coverUrl` is an image to draw, or null. There is no page address: `og.openRelated(publicId)`
 * asks OpenGame to take the player there. */
export type RelatedGame = Readonly<{ publicId: string; title: string; tagline: string | null; coverUrl: string | null }>;
/** Current connection state and services available to this game. Check
 * `capabilities` before using a service; previews can have fewer services. */
export type Environment = Readonly<{ embedded: boolean; connected: boolean; preview: boolean; sdkVersion: string; capabilities: readonly Capability[] }>;
/** `look` is the head and `character` the body and clothes, each a recipe string in
 * OpenGame's stored format. `character` is present only when `look` is. */
export type AvatarRecipe = Readonly<{ seed: number; palette: string; look?: string; character?: string }>;
/** The game's player identity. `id` is scoped to this game. Every signed-in player sends
 * `handle`, `ogNumber` and `avatar`; each is null for a guest, an account with no handle
 * or OG yet, and an unavailable session. Previews withhold
 * profiles. */
export type Player = Readonly<{ id: string | null; handle: string | null; ogNumber: number | null; signedIn: boolean; avatar?: AvatarRecipe | null }>;
export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string; reason?: string };
type Listener<T> = (value: T) => void;
const hostedParents = __SDK_CONFIG__.parentOrigins;
const capabilityNames = new Set<Capability>(['identity', 'leaderboards', 'analytics', 'external-links', 'avatar', 'related-games', 'player-proof', 'saves']);
const emptyPlayer: Player = Object.freeze({ id: null, handle: null, ogNumber: null, signedIn: false });
const loopback = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
/** Local identities. The guest has no handle, as a hosted guest has none. */
const devPlayers: Record<DevPlayer, Player> = {
  guest: Object.freeze({ id: 'dev-guest', handle: null, ogNumber: null, signedIn: false }),
  'signed-in': Object.freeze({ id: 'dev-account', handle: 'dev', ogNumber: 1, signedIn: true, avatar: Object.freeze({ seed: 1, palette: 'sky',
    look: 'circle.classic.white', character: 'c4.classic.regular.hoodie.jeans.cape-watch.retro.avatar.avatar.avatar.avatar' }) }),
  'no-handle': Object.freeze({ id: 'dev-account', handle: null, ogNumber: null, signedIn: true }),
};
function eventId(): string {
  // getRandomValues also exists on HTTP LAN pages, where randomUUID may not.
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const random = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  const time = Date.now().toString(16).padStart(12, '0');
  return `${time.slice(0, 8)}-${time.slice(8)}-7${random.slice(0, 3)}-${(8 + (bytes[9]! & 3)).toString(16)}${random.slice(3, 6)}-${random.slice(6, 18)}`;
}
/** SDK_FEATURES in packages/shared/src/analytics.ts, which og-api and the collector hold the
 * event to; a local copy so the published types name no workspace package (tests/analytics.test.mjs
 * keeps the two equal). */
type Feature = 'track' | 'score_submit' | 'score_read' | 'player_stats' | 'achievement_unlock' | 'achievement_list'
  | 'invite' | 'open_link' | 'fullscreen' | 'sign_in' | 'avatar' | 'pause' | 'mute' | 'radio';
/* How many names Feature has. `feature()` is private only to TypeScript, and a game can call it
   with any string; each new one would be a note outside the game's event budget, so a page
   notes at most this many (review of the fix for Greptile on opengamehq/opengame#20). og-api
   refuses a name not in SDK_FEATURES, so a made-up one goes no further. */
const FEATURE_COUNT = 14;
type QueuedEvent = { token: string | null; eventId: string; occurredAt: string; name: string; props: Record<string, string | number | boolean> };

/** A local parent is trusted only by a local game. A published game must never
 * acquire a localhost exception just because a developer uses the same SDK. */
export function trustedParent(origin: string, gameOrigin: string): boolean {
  if (hostedParents.includes(origin)) return true;
  try {
    const parent = new URL(origin), game = new URL(gameOrigin);
    return (parent.protocol === 'http:' || parent.protocol === 'https:') && loopback(parent.hostname) &&
      (game.protocol === 'http:' || game.protocol === 'https:') && loopback(game.hostname) && parent.origin === origin;
  } catch { return false; }
}
function notify<T>(listeners: Set<Listener<T>>, value: T) {
  for (const listener of listeners) { try { listener(value); } catch { /* A game callback cannot break the bridge. */ } }
}
function subscribe<T>(listeners: Set<Listener<T>>, listener: Listener<T>, current: T) { listeners.add(listener); try { listener(current); } catch { /* isolate game callbacks */ } return () => { listeners.delete(listener); }; }
const avatarPalettes = new Set(['paper', 'ink', 'sky', 'meadow', 'coral', 'iris', 'honey', 'tide']);
function readAvatar(value: unknown, outfit: unknown): AvatarRecipe | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const avatar = value as Record<string, unknown>;
  // An absent or unreadable look is left out of the result, so a key count that
  // differs from the message's refuses the whole avatar: a malformed look and any key
  // this reader does not know, alike. The outfit arrives beside the avatar, because
  // SDKs built before it refuse an avatar holding a key they do not know, and it
  // joins the result only with a look.
  const look = readAvatarLook(avatar.look), character = look && readCharacterRecipe(outfit);
  const recipe = { seed: Number(avatar.seed), palette: avatar.palette as string, ...(look ? { look } : {}) };
  return Object.keys(avatar).length !== Object.keys(recipe).length || !Number.isSafeInteger(avatar.seed) || recipe.seed < 0 ||
    !avatarPalettes.has(recipe.palette) ? null : Object.freeze(character ? { ...recipe, character } : recipe);
}
function readPlayer(value: unknown, allowAvatar = false): Player | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as Record<string, unknown>;
  if (typeof p.id !== 'string' || !p.id || typeof p.signedIn !== 'boolean' ||
    !(p.handle === null || typeof p.handle === 'string') ||
    !(p.ogNumber === null || (Number.isSafeInteger(p.ogNumber) && Number(p.ogNumber) > 0))) return null;
  const avatar = allowAvatar && p.signedIn ? readAvatar(p.avatar, p.character) : null;
  return Object.freeze({ id: p.id, handle: p.handle as string | null, ogNumber: p.ogNumber as number | null, signedIn: p.signedIn, ...(avatar ? { avatar } : {}) });
}
/** A game's public id, as the page's `/g/<id>` address carries it. */
const publicIdPattern = /^[a-z0-9]{6,16}$/;
/* The page is trusted by now (origin and source), and its list is still read field by field,
   so a page from another version can never hand a game something the type does not promise. */
function readRelated(value: unknown): readonly RelatedGame[] | null {
  if (!Array.isArray(value)) return null;
  const games: RelatedGame[] = [];
  for (const game of value) {
    const { publicId, title, tagline, coverUrl } = game ?? {};
    if (typeof publicId !== 'string' || !publicIdPattern.test(publicId) || typeof title !== 'string' || !(tagline === null || typeof tagline === 'string') ||
      !(coverUrl === null || typeof coverUrl === 'string' && /^https?:\/\//.test(coverUrl))) return null;
    games.push(Object.freeze({ publicId, title, tagline, coverUrl }));
  }
  return Object.freeze(games);
}

let greeted = false;
/**
 * Once a page, in the developer's own console, the local mock says what it is pretending:
 * who is playing, where scores go, and the one switch that changes the player. Without
 * it a game running locally looks connected and nothing says the scores are in
 * localStorage. Only on localhost or a file, so a game hosted somewhere other than
 * OpenGame never writes to its players' consoles.
 *
 * Words only, and short ones. pf/cli-mascot drew the default character beside this as a
 * 32-cell PNG, and on the launch candidate, where the core already measured 9,950 bytes
 * of a 10,240 budget, the face and the first wording came
 * to 10,834. The budget is limits.json's and stays where it is; console copy shares it with runtime checks.
 */
function greet(win: Window, player: DevPlayer) {
  if (greeted) return;
  try {
    const { protocol, hostname } = win.location;
    // A developer's own test runner pretends to be localhost too, once per test file.
    if (protocol !== 'file:' && !loopback(hostname) || /jsdom|happy-?dom/i.test(win.navigator?.userAgent ?? '')) return;
  } catch { return; }
  greeted = true;
  const guest = player === 'signed-in';
  globalThis.console?.info?.(`OpenGame SDK ${__SDK_CONFIG__.version}: local mock
Playing as ${guest ? '@dev, signed in' : player === 'guest' ? 'a guest' : 'an account with no handle yet'}. Add ?og-dev-player=${guest ? 'guest' : 'signed-in'} to switch.
Scores stay in this browser.`);
}

class Client {
  private win: Window | undefined;
  private localMode = false;
  private sessionToken: string | null = null;
  /** Who the session is for, never the credential. A token rotated for the same
   * player is a silent swap: reads in flight still count. */
  private account = '';
  private devPlayer: DevPlayer = 'guest';
  /** @internal For the og-platform.js adapter alone (src/og-platform.ts): every message
   * the trusted parent sends, after this client's own origin and source checks, so the
   * adapter can answer the parts of the old protocol the SDK does not model (activity
   * rest) without a second implementation of who to trust. */
  onParentMessage(listener: (data: Record<string, unknown>) => void) { this.parentListeners.add(listener); return () => { this.parentListeners.delete(listener); }; }
  /** @internal The same adapter's way to speak the old protocol to the trusted parent. */
  postToParent(message: Record<string, unknown>): Result { return this.send(message); }
  private readonly parentListeners = new Set<(data: Record<string, unknown>) => void>();
  /** @internal For src/saves.ts: who the session is for and what it may do, read at the moment
   * it is asked. The token never leaves the SDK; `generation` moves whenever it changes. */
  grant() { return { win: this.win, local: this.localMode, token: this.sessionToken, generation: this.sessionGeneration, held: this.held, disposed: this.disposed, manifest: () => this.boards.manifestInput() }; }
  private readonly boards = new Leaderboards(() => ({ win: this.win, local: this.localMode, player: this.player.id,
    token: this.sessionToken, enabled: this.capabilities.includes("leaderboards"), preview: this.env.preview, disposed: this.disposed }), () => this.init(), name => this.feature(name));
  private parentOrigin: string | null = null;
  private initialization: Promise<Environment> | null = null;
  private settle: ((env: Environment) => void) | null = null;
  private extendedHandshake = false;
  private handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  private initRetry: ReturnType<typeof setInterval> | undefined;
  private readyRetry: ReturnType<typeof setInterval> | undefined;
  private readyDeadline: ReturnType<typeof setTimeout> | undefined;
  private batchTimer: ReturnType<typeof setInterval> | undefined;
  private readySent = false;
  private readyReported = false;
  private readyElapsed = 0;
  private inputReported = false;
  private attentionReported = false;
  private health: ReturnType<typeof runtimeHealth> | undefined;
  private bootedAt = Date.now();
  private sessionGeneration = 0;
  // Only the first, never-authorized startup window may acquire a later token.
  private startupOpen = true;
  private disposed = false;
  private hostPaused = false;
  private held = false;
  private readonly playWaiters = new Set<(result: Result) => void>();
  private paused = false;
  private muted = false;
  private full = false;
  private playerValue: Player = emptyPlayer;
  private environment: Environment = Object.freeze({ embedded: false, connected: false, preview: false, sdkVersion: __SDK_CONFIG__.version, capabilities: Object.freeze([]) });
  private readonly playerListeners = new Set<Listener<Player>>();
  private signing = false;
  private readonly signingListeners = new Set<Listener<boolean>>();
  private readonly muteListeners = new Set<Listener<boolean>>();
  private readonly pauseListeners = new Set<Listener<boolean>>();
  private readonly fullscreenListeners = new Set<Listener<boolean>>();
  private cancelLink: ((error: string) => void) | null = null;
  readonly achievements = new Achievements(
    () => ({ token: this.sessionToken, preview: this.env.preview, disposed: this.disposed, generation: this.sessionGeneration }), name => this.feature(name));
  private events: QueuedEvent[] = [];
  private flushing = false;
  private eventsRecorded = 0;
  private eventTimes: number[] = [];

  get env(): Environment { return this.environment; }
  get capabilities(): readonly Capability[] { return this.environment.capabilities; }
  /** The current player, sign-in and its subscriptions. `id`, `handle`, `ogNumber`,
   * `signedIn` and `avatar` describe who is playing now. `onChange` calls the listener
   * immediately, then on each player change, and returns an unsubscribe function.
   * Subscribe while loading to receive identity from the injected handshake.
   *
   * `requestSignIn()` asks the page to open its sign-in form. Call it from the player's
   * press; without the `identity` capability it returns `unavailable`. The account
   * comes later through `onChange`, without a reload, whether the player signed in
   * from the game's button or the page's.
   *
   * `signingIn` is true from the moment the player finishes signing in until `onChange`
   * has their account, which can take a few seconds, and false again if that hand-over
   * fails. `onSigningIn` follows it as `onChange` follows the player: now, then on each
   * change. `onChange` runs with the account before `onSigningIn` reports false.
   *
   * `stats()` returns the player's entry on each board in the game's manifest.
   *
   * `proof({ nonce })` returns a short-lived token, signed by OpenGame, that identifies the
   * player. Send it to your server, which checks it with `verifyPlayerProof` from
   * `@opengamehq/sdk/verify`. A server cannot trust `id` alone, because the player controls
   * the page. Your server makes the nonce for this connection: 16 to 128 letters, digits,
   * `_` or `-`. Request a new proof for each connection. */
  readonly player = (() => { const client = this; return {
    get id() { return client.playerValue.id; },
    get handle() { return client.playerValue.handle; },
    get ogNumber() { return client.playerValue.ogNumber; },
    get signedIn() { return client.playerValue.signedIn; },
    get avatar() { client.feature('avatar'); return client.playerValue.avatar ?? null; },
    onChange: (listener: Listener<Player>) => subscribe(this.playerListeners, listener, this.playerValue),
    /** True from the moment the player finishes signing in on OpenGame until this game
     * has their account through `onChange`, which can take a few seconds. Show it in the
     * game's own words ("Signing you in"). False again if the hand-over fails, and the
     * player is then as they were. */
    get signingIn() { return client.signing; },
    /** Calls the listener now with `signingIn`, then each time it changes, and returns an
     * unsubscribe function. On a change to the account, `onChange` fires before this one
     * says false, so a game can clear its notice once it has the new player. */
    onSigningIn: (listener: Listener<boolean>) => (this.feature('sign_in'), subscribe(this.signingListeners, listener, this.signing)),
    /** The player's entry on each board the game declares, in one request: a career board's
     * running totals (XP, lifetime totals) as well as their best runs. Fails like a board read. */
    stats: (): Promise<Result<PlayerStats>> => this.boards.stats(),
    /** A signed token that identifies the player, for the game's server to check. */
    proof: ({ nonce }: { nonce: string }): Promise<Result<PlayerProof>> => this.prove(nonce),
    /* `proof`, and never the session token: that one is this game's credential for writing
       scores, so it is not handed out to be posted to a server. There was a `credential()` here
       that did, and it was removed. A proof is good for one thing, saying who is playing. */
    requestSignIn: (): Result => {
      this.feature('sign_in');
      if (!this.capabilities.includes('identity')) return { ok: false, error: 'unavailable' };
      if (!this.localMode) return this.send({ type: 'sign-in' });
      // The local mock signs in at once, so onChange can be exercised offline.
      if (!this.playerValue.signedIn) this.setLocalPlayer('signed-in');
      return { ok: true, value: undefined };
    },
  }; })();
  readonly audio = (() => { const client = this; return {
    get muted() { return client.muted; },
    onHostMute: (listener: Listener<boolean>) => (this.feature('mute'), subscribe(this.muteListeners, listener, this.muted)),
  }; })();
  readonly fullscreen = (() => { const client = this; return {
    get active() { return client.full; },
    request: (): Result => (this.feature('fullscreen'), this.send({ type: 'fullscreen' })),
    onChange: (listener: Listener<boolean>) => subscribe(this.fullscreenListeners, listener, this.full),
  }; })();
  onPause(listener: Listener<boolean>) { this.feature('pause'); return subscribe(this.pauseListeners, listener, this.paused); }
  /** Invite links for a game with online play. `code` is the code in the `?join=` of
   * the invite this player opened, or null. `link(code)` is this game's page on OpenGame
   * with `?join=code`; opening it starts this game with that code. Null before `init`
   * finishes, outside OpenGame, and for a code the page would change (4 to 12 capitals
   * and digits, or 22 of A-Z a-z 0-9 _ -, pass as written). */
  readonly invite = (() => { const client = this; return {
    get code() { client.feature('invite'); return client.joinCode; },
    link: (code: string): string | null => (client.feature('invite'), joinLink(client.localMode ? client.localInvitePage() : client.invitePage, code)),
  }; })();
  private invitePage: string | null = null;
  private joinCode: string | null = null;

  /** Call directly from a click or key handler. The parent displays the destination;
   * the player then chooses Open site or Keep playing in the parent's own dialog. */
  openLink(url: string): Promise<Result> {
    this.feature('open_link');
    if (this.disposed) return Promise.resolve({ ok: false, error: 'disposed' });
    if (!this.capabilities.includes('external-links') || !this.parentOrigin) return Promise.resolve({ ok: false, error: 'unavailable' });
    const href = externalGameLink(url, __SDK_CONFIG__.externalLinkUrlCharsMax, [this.parentOrigin, this.win?.location.origin ?? '']);
    if (!href) return Promise.resolve({ ok: false, error: 'invalid_request' });
    if (!this.win?.navigator.userActivation?.isActive) return Promise.resolve({ ok: false, error: 'gesture_required' });
    if (this.cancelLink) return Promise.resolve({ ok: false, error: 'busy' });
    return new Promise(resolve => {
      const { port1, port2 } = new MessageChannel();
      let settled = false;
      const finish = (result: Result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer); port1.close(); port2.close(); this.cancelLink = null; resolve(result);
      };
      const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), __SDK_CONFIG__.externalLinkConfirmationMs + __SDK_CONFIG__.handshakeRetryMs);
      this.cancelLink = error => finish({ ok: false, error });
      port1.onmessage = event => {
        const reply = event.data;
        if (!reply || reply.og !== 1 || reply.type !== 'open-link' || typeof reply.ok !== 'boolean') return;
        finish(reply.ok ? { ok: true, value: undefined } : { ok: false, error: typeof reply.error === 'string' ? reply.error : 'cancelled' });
      };
      port1.onmessageerror = () => finish({ ok: false, error: 'invalid_response' });
      const sent = this.send({ type: 'open-link', url: href }, [port2]);
      if (!sent.ok) finish(sent);
    });
  }

  /** The games this game's creator linked it to, as its OpenGame game page lists them:
   * published and listed ones only, in the page's order. Waits for `init`. An empty list in
   * the local mock; `unavailable` anywhere the page does not offer them (the embed player,
   * previews, review), so check `capabilities` for `related-games` before showing an offer. */
  async related(): Promise<Result<readonly RelatedGame[]>> {
    await this.init();
    if (this.localMode) return { ok: true, value: Object.freeze([]) };
    const reply = await this.ask('related-games', { type: 'related' });
    if (!reply.ok) return reply;
    const games = readRelated(reply.value);
    return games ? { ok: true, value: games } : { ok: false, error: 'invalid_response' };
  }
  /** Ask OpenGame to take the player to one of `related()`'s games, by its `publicId`. Call
   * directly from a click or key handler. The page names the game in its own dialog, and the
   * player chooses Go or Keep playing there, as for `openLink`. The page goes only to a game on
   * its own list, and resolves `ok` just before it leaves this one, so save first; Keep playing
   * resolves `cancelled`. */
  openRelated(publicId: string): Promise<Result> {
    return this.ask('related-games', { type: 'open-related', publicId }, typeof publicId !== 'string' || !publicIdPattern.test(publicId) ? 'invalid_request'
      : this.win?.navigator.userActivation?.isActive ? '' : 'gesture_required', __SDK_CONFIG__.externalLinkConfirmationMs + __SDK_CONFIG__.handshakeRetryMs)
      .then(reply => reply.ok ? { ok: true, value: undefined } : reply);
  }
  private async prove(nonce: string): Promise<Result<PlayerProof>> {
    await this.init();
    const valid = typeof nonce === 'string' && PROOF_NONCE.test(nonce);
    if (this.localMode && valid) {
      const { id, signedIn, handle } = this.playerValue, iat = Math.floor(Date.now() / 1000), exp = iat + __SDK_CONFIG__.proofTtlSeconds;
      // Readable by the verifier only with `allowDev`, and by no JWT library: nothing signed it.
      const claims = { iss: PROOF_ISSUER, aud: 'dev', sub: id, signedIn, idStrength: signedIn ? 'account' : 'browser', handle, version: 'dev', nonce, jti: eventId(), iat, exp };
      return { ok: true, value: Object.freeze({ token: `${DEV_PROOF_PREFIX}.${btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')}.dev`, expiresAt: new Date(exp * 1000).toISOString() }) };
    }
    const reply = await this.ask('player-proof', { type: 'proof', nonce }, valid ? '' : 'invalid_request', __SDK_CONFIG__.sessionPendingTimeoutMs);
    if (!reply.ok) return reply;
    const { token, expiresAt } = (reply.value ?? {}) as Record<string, unknown>;
    return typeof token === 'string' && typeof expiresAt === 'string' ? { ok: true, value: Object.freeze({ token, expiresAt }) } : { ok: false, error: 'invalid_response' };
  }
  /* One question to the page, about its related games or the player's proof, answered on a
     port of its own as open-link's is, so no other window's message can stand in for the reply. */
  private readonly asks = new Map<(result: Result<unknown>) => void, Capability>();
  private ask(capability: Capability, message: Record<string, unknown>, refusal = '', wait = __SDK_CONFIG__.handshakeTimeoutMs): Promise<Result<unknown>> {
    if (this.disposed) return Promise.resolve({ ok: false, error: 'disposed' });
    if (!this.capabilities.includes(capability) || !this.parentOrigin) return Promise.resolve({ ok: false, error: 'unavailable' });
    if (refusal) return Promise.resolve({ ok: false, error: refusal });
    return new Promise(resolve => {
      const { port1, port2 } = new MessageChannel();
      const finish = (result: Result<unknown>) => { clearTimeout(timer); port1.close(); this.asks.delete(finish); resolve(result); };
      // Opening one waits on the player's answer in the page's dialog, as openLink's does.
      const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), wait);
      this.asks.set(finish, capability);
      port1.onmessage = ({ data }) => {
        if (data?.og === 1 && data.type === message.type && typeof data.ok === 'boolean')
          finish(data.ok ? { ok: true, value: data.games ?? data.proof } : { ok: false, error: typeof data.error === 'string' ? data.error : 'invalid_response' });
      };
      const sent = this.send(message, [port2]);
      if (!sent.ok) finish(sent);
    });
  }
  private endAsks(error: string, kept: readonly Capability[] = []) { for (const [finish, capability] of this.asks) if (!kept.includes(capability)) finish({ ok: false, error }); }

  /** @internal Human waiting under the warm poster has no network deadline. */
  waitForPlay(signal?: AbortSignal): Promise<Result> {
    if (this.disposed) return Promise.resolve({ ok: false, error: 'disposed' });
    if (!this.held) return Promise.resolve({ ok: true, value: undefined });
    return new Promise(resolve => {
      const finish = (result: Result) => { this.playWaiters.delete(finish); signal?.removeEventListener('abort', cancel); resolve(result); };
      const cancel = () => finish({ ok: false, error: 'cancelled' });
      this.playWaiters.add(finish);
      if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, { once: true });
    });
  }
  private finishPlayWaiters(result: Result) { for (const finish of this.playWaiters) finish(result); }

  leaderboard(key: string): Leaderboard { return this.boards.board(key); }

  /**
   * @internal Ask the page for the session now, before the game calls `init`.
   *
   * The injected global calls this as it loads (global/bridge.ts), so the player is
   * asked for while the game's own scripts and engine are still downloading, and is
   * usually in hand before the game first reads `og.player`. A native engine that
   * cannot call `init` until its runtime has booted, which can be a minute for a large
   * WebAssembly game, used to start the handshake only then, so its loading screen and
   * first menu showed the default character (OG Clash, 28 Oct 2026).
   *
   * Transport only: the trusted listener and the init probe, which is what the page
   * answers with the session. No input, error or frame-rate collector starts here,
   * because a game that never calls `init` must not begin reporting analytics because
   * the platform injected this file. `init` adopts whatever has already arrived.
   *
   * Only on a hosted origin. Elsewhere an unanswered handshake ends in the local mock,
   * and that has to wait for the options the game passes to `init`.
   */
  connect(): void {
    const win = typeof window === 'undefined' ? undefined : window;
    if (this.win || this.disposed || !win || win.parent === win || !this.boards.isHostedOrigin(win.location.hostname)) return;
    this.attach(win);
    this.handshake();
  }
  private attach(win: Window | undefined) {
    const embedded = Boolean(win && win.parent !== win);
    this.win = win;
    this.environment = Object.freeze({ ...this.environment, embedded, preview: Boolean(win && /^p-[a-z2-7]{52}\./.test(win.location.hostname)) });
    if (embedded) win!.addEventListener('message', this.receive);
  }
  private handshake() {
    clearTimeout(this.handshakeTimer); clearInterval(this.initRetry);
    this.handshakeTimer = setTimeout(() => this.finish(), __SDK_CONFIG__.handshakeTimeoutMs);
    // Ready with an init phase remains readable by the original frame protocol.
    // New parents wait for the playable phase before recording readiness.
    const probe = () => this.send({ type: 'ready', phase: 'init', sdk: __SDK_CONFIG__.version, isolated: this.win?.crossOriginIsolated === true });
    this.initRetry = setInterval(probe, __SDK_CONFIG__.handshakeRetryMs);
    probe();
  }
  /** Initialize lifecycle listeners and event reporting, reusing any handshake the
   * injected SDK started during loading. Resolves with the available environment,
   * including when hosted services are unavailable. Outside OpenGame hosting, an
   * unanswered handshake uses the local mock. The first call sets the options. */
  init(options: InitOptions = {}): Promise<Environment> {
    if (this.initialization) return this.initialization;
    if (this.disposed) return Promise.resolve(this.environment);
    this.boards.configure(options.manifest);
    if (options.dev?.player && Object.hasOwn(devPlayers, options.dev.player)) this.devPlayer = options.dev.player;
    if (!this.win) this.attach(typeof window === 'undefined' ? undefined : window);
    const win = this.win;
    const embedded = this.environment.embedded;
    this.initialization = new Promise(resolve => { this.settle = resolve; });
    win?.document.addEventListener('visibilitychange', this.visibility);
    // First-input analytics is separate from the canonical host runtime's
    // repeated advisory input messages. Never duplicate that control producer.
    win?.addEventListener('pointerdown', this.firstInput, true);
    win?.addEventListener('keydown', this.firstInput, true);
    if (win) this.health = runtimeHealth(win, __SDK_CONFIG__.runtime,
      () => this.readySent && (this.localMode || Boolean(this.sessionToken)) && this.capabilities.includes('analytics') && !this.paused && !this.held,
      (name, props) => this.track(name, props).ok);
    this.visibility();
    if (!win || !embedded) { this.finish(); return this.initialization; }
    win.addEventListener('pagehide', this.flush);
    this.batchTimer ??= setInterval(this.flush, __SDK_CONFIG__.eventBatchMs);
    /* After `connect`, the page has usually answered already, and the game starts with
       its player. A handshake still under way is adopted rather than restarted, so the
       page is asked once and its deadline still counts from the first probe. A page that
       said the session is still being verified gets one more full pending wait from
       here, bounded: the pending notice is honoured only once, so this cannot be
       extended again however many notices follow. */
    if (this.environment.connected) this.finish();
    else if (this.extendedHandshake) { clearTimeout(this.handshakeTimer); this.handshakeTimer = setTimeout(() => this.finish(), __SDK_CONFIG__.sessionPendingTimeoutMs); }
    else if (this.initRetry === undefined) this.handshake();
    return this.initialization;
  }
  /** Report that the game is playable, after assets and controls are ready.
   * Starts initialization if needed. Repeated calls have no effect. */
  ready(): void {
    if (this.readySent || this.disposed) return;
    void this.init();
    this.readySent = true;
    this.readyElapsed = Date.now() - this.bootedAt;
    this.reportReady();
    if (!this.win) return;
    if (this.win.parent === this.win) {
      // The measurement harness also runs games directly. This local message
      // reports playability without involving an external page or service.
      try { this.win.postMessage({ og: 1, type: 'ready', phase: 'playable', sdk: __SDK_CONFIG__.version, isolated: this.win.crossOriginIsolated === true }, this.win.location.origin); } catch { /* opaque file origins need no host */ }
      return;
    }
    const probe = () => this.send({ type: 'ready', phase: 'playable', sdk: __SDK_CONFIG__.version, isolated: this.win?.crossOriginIsolated === true });
    this.readyRetry = setInterval(probe, __SDK_CONFIG__.handshakeRetryMs);
    this.readyDeadline = setTimeout(() => clearInterval(this.readyRetry), __SDK_CONFIG__.handshakeTimeoutMs);
    probe();
  }
  private finish() {
    if (!this.disposed && this.win && !this.environment.connected && !this.boards.isHostedOrigin() &&
      (this.win as Window & { __OG_DEV__?: unknown }).__OG_DEV__ === 1) {
      this.localMode = true;
      let url: URL | null = null;
      try { url = new URL(this.win.location.href); } catch { /* opaque documents keep the defaults */ }
      const requested = url?.searchParams.get('og-dev-player');
      if (requested && Object.hasOwn(devPlayers, requested)) this.devPlayer = requested as DevPlayer;
      // Locally the invite is this page, so two tabs can try a lobby with no deploy. It names
      // the other id's dev player, or both tabs would be the same player.
      this.joinCode = normaliseJoinCode(url?.searchParams.get('join'));
      this.invitePage = url?.href ?? null;
      this.setLocalPlayer(this.devPlayer);
      greet(this.win, this.devPlayer);
    }
    clearTimeout(this.handshakeTimer); clearInterval(this.initRetry); this.initRetry = undefined;
    this.settle?.(this.environment); this.settle = null;
  }
  /** Read when the link is made, not at init, because signing in switches this tab's player. */
  private localInvitePage(): string | null {
    if (!this.invitePage) return null;
    const url = new URL(this.invitePage);
    url.searchParams.set('og-dev-player', this.devPlayer === 'guest' ? 'signed-in' : 'guest');
    return url.href;
  }
  private setLocalPlayer(kind: DevPlayer) {
    const next = devPlayers[kind];
    if (this.playerValue === next) return;
    // Avatar access follows the player, as it does on OpenGame, so a game can check
    // its "Your OG" path offline and still see the capability missing for a guest.
    this.environment = Object.freeze({ ...this.environment, capabilities: Object.freeze((['identity', 'leaderboards', 'analytics', 'saves'] as Capability[]).concat(next.avatar ? 'avatar' : [])) });
    this.devPlayer = kind;
    this.playerValue = next;
    this.account = `local:${next.id}:${next.signedIn}`;
    notify(this.playerListeners, next);
  }
  private send(message: Record<string, unknown>, transfer?: Transferable[]): Result {
    const win = this.win;
    if (!win || win.parent === win || this.disposed) return { ok: false, error: 'unavailable' };
    if (transfer) {
      if (!this.parentOrigin) return { ok: false, error: 'unavailable' };
      try { win.parent.postMessage({ ...message, og: 1 }, this.parentOrigin, transfer); }
      catch { return { ok: false, error: 'unavailable' }; }
      return { ok: true, value: undefined };
    }
    let targets = this.parentOrigin ? [this.parentOrigin] : [...hostedParents,
      ...__SDK_CONFIG__.developmentParentOrigins.filter(origin => trustedParent(origin, win.location.origin))];
    /* location.ancestorOrigins, or else the referrer, is only a routing hint, under the same
       allowlist as replies. OpenGame frames are loaded with no referrer, so on the live site
       the hint was empty and every message went to each trusted parent in turn; the browser
       dropped the ones that were not the parent and logged a postMessage warning for each,
       in every hosted game's console (area F, 1 Nov 2026). ancestorOrigins names the
       embedding page without a referrer in Chromium and Safari. Firefox has neither, and
       keeps the fixed production allowlist. It is read first because a frame that started itself
       again, as saves.ts has it do, has its own address as its referrer: on localhost that is a
       trusted origin, and every message went to the game itself. */
    try {
      const hint = new URL((win.location as Location & { ancestorOrigins?: ArrayLike<string> }).ancestorOrigins?.[0] || win.document.referrer || '').origin;
      if (!this.parentOrigin && trustedParent(hint, win.location.origin)) targets = [hint];
    } catch { /* no hint: the fixed production allowlist */ }
    for (const origin of targets) { try { win.parent.postMessage({ ...message, og: 1 }, origin); } catch { /* Keep playing if the parent goes away. */ } }
    return { ok: true, value: undefined };
  }
  private receive = (event: MessageEvent) => {
    const win = this.win;
    if (!win || event.source !== win.parent || !trustedParent(event.origin, win.location.origin) ||
      (this.parentOrigin && event.origin !== this.parentOrigin)) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.og !== 1) return;
    for (const listener of this.parentListeners) { try { listener(data); } catch { /* isolate the adapter */ } }
    if (data.type === 'session-pending') {
      // Only a trusted parent can extend initialization, and only once. Repeated
      // notices cannot leave a game waiting forever during an auth outage. Before
      // `init`, the early handshake from `connect` is the one being extended.
      if ((this.settle || !this.initialization) && !this.extendedHandshake) {
        this.extendedHandshake = true;
        this.parentOrigin = event.origin;
        // The parent pushes the session when it is verified. Probing on would spend
        // the parent's ready budget that the playable signal still needs.
        clearInterval(this.initRetry);
        clearTimeout(this.handshakeTimer);
        this.handshakeTimer = setTimeout(() => this.finish(), __SDK_CONFIG__.sessionPendingTimeoutMs);
      }
    } else if (data.type === 'session-request') {
      this.send({ type: 'ready', phase: 'init', sdk: __SDK_CONFIG__.version, isolated: win.crossOriginIsolated === true });
    } else if (data.type === 'ready-ack' && data.phase === 'playable') {
      clearInterval(this.readyRetry); clearTimeout(this.readyDeadline);
    } else if (data.type === 'session') {
      if (!(typeof data.token === 'string' || data.token === null)) return;
      const preview = this.environment.preview || data.preview === true;
      const capabilities: Capability[] = Array.isArray(data.capabilities)
        ? [...new Set<Capability>(data.capabilities.filter((c: Capability) => capabilityNames.has(c)))]
        : ['leaderboards', 'analytics'];
      let available = capabilities.filter(c => !(preview && (c === 'identity' || c === 'avatar')));
      const player = readPlayer(data.player, available.includes('avatar')) ?? emptyPlayer;
      if (!player.avatar) available = available.filter(c => c !== 'avatar');
      // A parent that names the player lets a rotated token pass silently. One
      // that does not leaves no way to tell a new account from a new credential.
      const account = player.id !== null
        ? JSON.stringify(['player', player.id, player.signedIn, data.token !== null, preview])
        : JSON.stringify(['token', data.token, preview]);
      // Capability removal first, so a pending request reports why it ended.
      if (!available.includes('external-links')) this.cancelLink?.('unavailable');
      this.endAsks('unavailable', available);
      if (this.localMode || account !== this.account) {
        this.cancelLink?.('session_changed');
        this.finishPlayWaiters({ ok: false, error: 'session_changed' });
        this.boards.cancel('session_changed');
      }
      const tokenChanged = this.sessionToken !== data.token;
      const accountChanged = this.account !== account;
      const analyticsChanged = available.includes('analytics') !== this.capabilities.includes('analytics');
      if (tokenChanged || accountChanged || preview !== this.env.preview || analyticsChanged) this.sessionGeneration++;
      // Credential rotation for a named player does not create a second first input.
      if (accountChanged) { this.attentionReported = false; this.inputReported = false; }
      this.account = account;
      this.sessionToken = data.token;
      if (!available.includes('analytics')) {
        this.events = this.events.filter(event => event.token !== null);
        this.startupOpen = false;
      } else if (data.token && this.startupOpen) {
        for (const event of this.events) if (event.token === null) event.token = data.token;
      }
      if (data.token) this.startupOpen = false;
      if (tokenChanged || accountChanged || analyticsChanged) this.health?.reset();
      this.localMode = false;
      this.held = data.held === true;
      if (!this.held) this.finishPlayWaiters({ ok: true, value: undefined });
      this.parentOrigin = event.origin;
      // Only a game page on the parent's origin is an invite page. Studio's editor names its
      // session page here, which a friend cannot open and which reads no ?join=.
      let page: URL | null = null;
      try { page = new URL(data.page); } catch { /* no page: older sites */ }
      this.invitePage = page?.origin === event.origin && /^\/g\/[^/]+$/.test(page.pathname) ? page.href : null;
      this.joinCode = normaliseJoinCode(data.join);
      if (!available.includes('leaderboards')) this.boards.cancel('leaderboards_unavailable');
      this.environment = Object.freeze({ ...this.environment, connected: true, preview, capabilities: Object.freeze(available) });
      if (JSON.stringify(player) !== JSON.stringify(this.playerValue)) { this.playerValue = player; notify(this.playerListeners, player); }
      // The account has arrived, which is the end of signing in whatever the parent says next.
      if (player.signedIn) this.setSigning(false);
      this.finish();
      this.reportReady();
    } else if (data.type === 'sign-in-progress' && typeof data.pending === 'boolean') {
      this.setSigning(data.pending);
    } else if (data.type === 'mute' && typeof data.muted === 'boolean' && this.muted !== data.muted) {
      this.muted = data.muted; notify(this.muteListeners, this.muted);
    } else if (data.type === 'activity' && typeof data.active === 'boolean') {
      this.hostPaused = !data.active; this.visibility();
    } else if (data.type === 'fullscreen' && typeof data.active === 'boolean' && this.full !== data.active) {
      this.full = data.active; notify(this.fullscreenListeners, this.full);
    } else if (data.type === 'play') { this.held = false; this.finishPlayWaiters({ ok: true, value: undefined }); this.hostPaused = false; this.visibility(); }
  };
  private setSigning(value: boolean) {
    if (this.signing === value) return;
    this.signing = value; notify(this.signingListeners, value);
  }
  private reportReady = () => {
    if (this.readySent && !this.readyReported && (this.localMode || this.sessionToken) && this.capabilities.includes('analytics') && this.track('sdk_ready', { duration_ms: this.readyElapsed }).ok) this.readyReported = true;
    this.reportAttention();
    this.features();
    this.health?.resume();
  };
  /**
   * @internal The game used `name` (SDK_FEATURES), recorded once a page session as an
   * `sdk_feature` event, so the platform can see which parts of the SDK games call. Only
   * with a session that grants analytics, once the game has reported ready as sdk_ready is,
   * and never in the local mock; a feature used before then waits for it.
   */
  feature(name: Feature) { if (!this.hushed && (this.used.has(name) || this.used.size < FEATURE_COUNT)) { this.used.add(name); this.features(); } }
  /** @internal The injected bridge's own subscriptions, which are not the game's use. */
  hush(subscribe: () => void) { this.hushed = true; try { subscribe(); } finally { this.hushed = false; } }
  private hushed = false;
  private used = new Set<Feature>();
  private noted = new Set<Feature>();
  private features() {
    if (this.localMode) return;
    // A session without analytics drops what waited for one, as it drops startup events.
    if (this.sessionToken && !this.capabilities.includes('analytics')) this.used.clear();
    else if (this.sessionToken && this.readySent) for (const name of this.used) if (!this.noted.has(name) && this.record('sdk_feature', { feature: name }, true).ok) this.noted.add(name);
  }
  private reportAttention = () => {
    if (!this.readySent || !this.sessionToken || this.paused || this.held || !this.capabilities.includes('analytics')) return false;
    if (!this.attentionReported && this.track('attention_coverage', { result: 'sdk_v1' }).ok) this.attentionReported = true;
    return this.attentionReported;
  };
  private firstInput = (event: Event) => {
    if (!event.isTrusted || this.disposed) return;
    if (this.reportAttention() && !this.inputReported && this.track('first_input', { duration_ms: Date.now() - this.bootedAt }).ok) this.inputReported = true;
  };
  private visibility = () => {
    const paused = this.hostPaused || this.win?.document.visibilityState === 'hidden';
    if (paused !== this.paused) { this.paused = paused; notify(this.pauseListeners, paused); }
    this.reportAttention();
    this.health?.resume();
  };
  /** Record a custom event after calling `init`. During startup, valid events wait
   * in a bounded queue for the first analytics session. Success means queued locally,
   * not stored by the server. Batches go to the events API with the game's session;
   * in the local mock, validated events are printed with `console.debug` at flush. */
  track(name: string, props: Record<string, unknown> = {}): Result {
    // The SDK's own feature note spends none of the game's event budget, so a game may not
    // send one: called in a loop it would grow the queue past every limit (Greptile on
    // opengamehq/opengame#20). The note goes through record() from features() alone.
    if (name === 'sdk_feature') return { ok: false, error: 'invalid_event' };
    return this.record(name, props, false);
  }
  private record(name: string, props: Record<string, unknown>, internal: boolean): Result {
    const startup = this.startupOpen && this.initialization && !this.sessionToken;
    // A session from the early handshake is not a grant to record: events start at init.
    if (this.disposed || !this.initialization || (!this.localMode && !startup && (!this.sessionToken || !this.capabilities.includes('analytics')))) return { ok: false, error: 'unavailable' };
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(name) || name.length > __SDK_CONFIG__.eventNameMax) return { ok: false, error: 'invalid_event' };
    let clean = sanitizeGameEventProps(props, __SDK_CONFIG__.eventPolicy);
    if (name === 'attention_coverage') {
      if (clean.result !== 'sdk_v1') return { ok: false, error: 'invalid_event' };
      clean = { result: 'sdk_v1' };
    }
    // The two the SDK sends about itself carry what the shared sanitizer would drop; og-api
    // keeps each only on its own event. Anything else a game names is its own event.
    if (name === 'sdk_feature') clean = { feature: String(props.feature) };
    else if (name === 'sdk_ready') clean.sdk_version = __SDK_CONFIG__.version;
    else if (!/^(runtime_|first_input|attention_)/.test(name)) this.feature('track');
    // Do not bypass the shared sanitizer while its numeric policy is pending.
    if (name === 'runtime_performance' && (typeof clean.fps !== 'number' || typeof clean.sample_rate !== 'number')) return { ok: false, error: 'invalid_event' };
    if (new TextEncoder().encode(JSON.stringify({ name, props: clean })).byteLength > __SDK_CONFIG__.eventBytesMax) return { ok: false, error: 'invalid_event' };
    const now = Date.now();
    this.eventTimes = this.eventTimes.filter(time => time > now - __SDK_CONFIG__.rateWindowMs);
    // A feature note, at most one per feature a page, never spends the game's own budget.
    const own = !(internal && name === 'sdk_feature');
    if (own && (this.eventTimes.length >= __SDK_CONFIG__.eventsPerMinute || this.eventsRecorded >= __SDK_CONFIG__.eventsMax)) return { ok: false, error: 'rate_limited' };
    let id: string;
    try { id = eventId(); } catch { return { ok: false, error: 'unavailable' }; }
    const event = { name, props: clean, token: this.sessionToken, eventId: id, occurredAt: new Date(now).toISOString() };
    const { token: _token, ...wire } = event;
    if (new TextEncoder().encode(JSON.stringify({ events: [wire] })).byteLength > __SDK_CONFIG__.batchBytesMax) return { ok: false, error: 'invalid_event' };
    if (own) { this.eventTimes.push(now); this.eventsRecorded++; }
    this.events.push(event);
    if (!this.batchTimer) this.batchTimer = setInterval(this.flush, __SDK_CONFIG__.eventBatchMs);
    return { ok: true, value: undefined };
  }
  private flush = () => {
    if (!this.events.length || this.flushing) return;
    if (this.localMode) {
      const batch = this.events.splice(0);
      if (typeof globalThis.console?.debug === 'function') globalThis.console.debug('[opengame] events', batch);
      return;
    }
    const token = this.events[0]?.token;
    if (!token) return;
    const batch: Omit<QueuedEvent, 'token'>[] = [];
    for (const { token: owner, ...event } of this.events) {
      if (owner !== token || batch.length >= __SDK_CONFIG__.batchMax) break;
      if (new TextEncoder().encode(JSON.stringify({ events: [...batch, event] })).byteLength > __SDK_CONFIG__.batchBytesMax) break;
      batch.push(event);
    }
    if (!batch.length) return;
    const ids = new Set(batch.map(event => event.eventId));
    // Settlement can only remove captured IDs, never a new prefix after cleanup.
    const retire = (done: Set<string>) => {
      if (!this.disposed) this.events = this.events.filter(event => event.token !== token || !done.has(event.eventId));
    };
    this.flushing = true;
    void (async () => {
      try {
        const signal = AbortSignal.timeout(__SDK_CONFIG__.eventTimeoutMs);
        const response = await fetch(new URL('/v1/events', onPageGameDomain(__SDK_CONFIG__.eventsApiOrigin)), {
          method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', keepalive: true,
          signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ events: batch }),
        });
        if (!response.ok) {
          if ([400, 401, 403, 404, 410, 413, 422].includes(response.status)) retire(ids);
          discard(response); return;
        }
        // 202/queued is not a durable receipt. Retrying requires the canonical
        // stable-ID API; rollout remains held until that sink is integrated.
        if (response.status === 202) { discard(response); return; }
        const result = await readJson(response, __SDK_CONFIG__.batchBytesMax, signal) as Record<string, unknown>;
        if (!result || typeof result !== 'object' || Array.isArray(result) || result.queued === true) return;
        // These types describe the wire fields; every value is checked below.
        // Defaults apply only to absent counts, never null or other JSON values.
        const { accepted, refused = 0, limited = 0, acceptedIds } = result as {
          accepted: number; refused?: number; limited?: number; acceptedIds?: unknown;
        };
        if (![accepted, refused, limited].every(count => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && count <= batch.length) ||
          accepted + refused + limited > batch.length) return;
        if (refused > 0 && result.limited === undefined) return;
        if (acceptedIds !== undefined && (!Array.isArray(acceptedIds) || acceptedIds.length !== accepted ||
          new Set(acceptedIds).size !== acceptedIds.length || !acceptedIds.every(id => typeof id === 'string' && ids.has(id)))) return;
        const complete = accepted + refused === batch.length && limited === 0;
        if (complete || acceptedIds !== undefined) retire(complete ? ids : new Set(acceptedIds as string[]));
        // Counts alone cannot identify a partially accepted or filtered batch.
        // A session transition never rebinds these IDs or their captured token.
      } catch { /* The interval retries the same bounded IDs after an ambiguous failure. */ }
      finally { this.flushing = false; }
    })();
  };
  dispose(): void {
    if (this.disposed) return;
    this.cancelLink?.('disposed');
    this.endAsks('disposed');
    this.finishPlayWaiters({ ok: false, error: 'disposed' });
    this.flush(); this.events = []; this.disposed = true; this.sessionGeneration++; this.sessionToken = null; this.boards.cancel("disposed"); this.finish(); clearInterval(this.batchTimer); clearInterval(this.readyRetry); clearTimeout(this.readyDeadline);
    this.win?.removeEventListener('message', this.receive);
    this.win?.removeEventListener('pagehide', this.flush);
    this.win?.removeEventListener('pointerdown', this.firstInput, true);
    this.win?.removeEventListener('keydown', this.firstInput, true);
    this.health?.stop();
    this.win?.document.removeEventListener('visibilitychange', this.visibility);
    this.playerListeners.clear(); this.signingListeners.clear(); this.muteListeners.clear(); this.pauseListeners.clear(); this.fullscreenListeners.clear(); this.parentListeners.clear();
  }
}
export type OpenGameClient = Client;
const existing = installed<{ OpenGameClient: typeof Client; og: Client }>('core');
const core = existing && Object.hasOwn(existing, 'og') && Object.hasOwn(existing, 'OpenGameClient')
  && typeof existing.OpenGameClient === 'function' && existing.og instanceof existing.OpenGameClient
  ? existing : install('core', { OpenGameClient: Client, og: new Client() }, true);
/* A core injected before og.invite existed is still this major, so a bundled copy reuses it.
   The guide's `if (og.invite.code)` would then throw at boot; an empty invite says no code
   and no link instead, which is what that page can offer. */
if (!('invite' in core.og)) try { Object.defineProperty(core.og, 'invite', { value: Object.freeze({ code: null, link: () => null }) }); } catch { /* frozen: nothing to add to */ }
/* The same for a core from before og.player.proof, whose `if (proof.ok)` is then simply false. */
if (!('proof' in core.og.player)) try { Object.defineProperty(core.og.player, 'proof', { value: async () => ({ ok: false, error: 'unavailable' }) }); } catch { /* frozen */ }
export const { OpenGameClient, og } = core;
