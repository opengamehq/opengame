import { installed, install } from './installation.js';
import { og, type InitOptions, type OpenGameClient, type Result, type ScoreMeta } from './index.js';
import { describeError, isCatalogued } from './errors.js';
import { legacyRoomBridge, roomRequest } from './legacy-multiplayer.js';
import { saves, stats, type LoadedSave, type SaveSlot, type Saves, type Stats } from './saves.js';

declare const __BRIDGE_CONFIG__: { argsBytesMax: number; saveArgsBytesMax: number };

/** Events the handler gets as `kind` 'event' with id 0. `player` is the `Player` as
 * JSON. `signingIn` is true while a finished sign-in is passed to the game, and false
 * once the account came as a `player` event or the hand-over failed. `pause`, `mute`
 * and `fullscreen` are the page's current state. These four are booleans.
 *
 * `saveStatus` is a `SaveStatus` for a slot the game has used, on each change. `saveReplaced` is
 * `{ slot, save }` for a slot the game asked to watch with `saves.watch`: another save has taken its
 * place, and `save` is what `saves.load` returns. `statsChanged` is `{ stats }` after `stats.watch`:
 * what the player has now, whoever changed it. None is replayed to a new handler. */
export type BridgeEvent = 'player' | 'signingIn' | 'pause' | 'mute' | 'fullscreen' | 'saveStatus' | 'saveReplaced' | 'statsChanged';
/** Operations accepted by `request`. Achievement calls use the same published-game
 * session as `og.achievements`; native adapters receive their results as JSON. */
export type BridgeOperation = 'init' | 'track' | 'openLink' | 'fullscreen' | 'signIn' | 'invite.code' | 'invite.link'
  | 'board.submit' | 'board.top' | 'board.me' | 'board.around'
  | 'achievements.unlock' | 'achievements.list' | 'player.proof'
  | 'saves.load' | 'saves.save' | 'saves.flush' | 'saves.clear' | 'saves.list' | 'saves.watch'
  | 'stats.add' | 'stats.max' | 'stats.min' | 'stats.set' | 'stats.get' | 'stats.flush' | 'stats.watch';
export type BridgeHandler = (kind: 'result' | 'event', id: number, name: string, json: string, bytes?: Uint8Array) => void;

/** Native callers copy strings across their FFI. No engine owns a session:
 * validation stays in the core. */
export interface OpenGameBridge {
  readonly version: string;
  /** Replaces the previous handler; current player, sign-in progress, pause, mute and
   * fullscreen state is replayed immediately. */
  setHandler(handler: BridgeHandler | null): void;
  /** Always returns before its result handler runs, including malformed calls.
   * Results use the core's { ok, value } / { ok: false, error, reason? } shape. */
  request(op: BridgeOperation, args: string): number;
  env(): string;
  player(): string;
  ready(): void;
}

const success = (value: unknown = null): Result<unknown> => ({ ok: true, value });
const invalid = (): Result<never> => ({ ok: false, error: 'invalid_request' });
function failure(error: unknown): Result<never> {
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : null;
  return code && isCatalogued(code) ? { ok: false, error: code, reason: describeError(code).hint } : invalid();
}
function bounded(json: string, max = __BRIDGE_CONFIG__.argsBytesMax): string {
  if (typeof json !== 'string' || json.length > max || new TextEncoder().encode(json).byteLength > max) throw new Error();
  return json;
}
const operations = new Set<BridgeOperation>(['init', 'track', 'openLink', 'fullscreen', 'signIn', 'invite.code', 'invite.link',
  'board.submit', 'board.top', 'board.me', 'board.around', 'achievements.unlock', 'achievements.list', 'player.proof',
  'saves.load', 'saves.save', 'saves.flush', 'saves.clear', 'saves.list', 'saves.watch', 'stats.add', 'stats.max', 'stats.min', 'stats.set', 'stats.get', 'stats.flush', 'stats.watch']);
function argumentsObject(op: BridgeOperation, json: string): Record<string, unknown> {
  // The one call that carries a whole save.
  const value: unknown = JSON.parse(bounded(json, op === 'saves.save' ? __BRIDGE_CONFIG__.saveArgsBytesMax : undefined));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}
function string(value: unknown): string { if (typeof value !== 'string') throw new Error(); return value; }
function number(value: unknown): number { if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(); return value; }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}
function optional(value: unknown): Record<string, unknown> | undefined { return value === undefined ? undefined : object(value); }
function query(args: Record<string, unknown>): { sort?: string; filter?: Record<string, string> } {
  return { ...(args.sort === undefined ? {} : { sort: string(args.sort) }), ...(args.filter === undefined ? {} : { filter: object(args.filter) as Record<string, string> }) };
}

/* Bytes cross as base64, since every engine here passes strings. In pieces, because a call takes
   a bounded number of arguments. */
function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
const fromBase64 = (text: string) => Uint8Array.from(atob(text), letter => letter.charCodeAt(0));
/** A loaded save as an engine reads it: `data` for JSON, or `base64` for bytes. */
const crossing = (save: LoadedSave | null) => {
  if (!save) return null;
  const { data, ...rest } = save;
  return ArrayBuffer.isView(data) ? { ...rest, base64: toBase64(data as Uint8Array) } : { ...rest, data };
};

export function createBridge(client: OpenGameClient, kept: { saves: Saves; stats: Stats } = { saves, stats }): OpenGameBridge {
  let handler: BridgeHandler | null = null, generation = 0, requestId = 0;
  const current = new Map<BridgeEvent, unknown>();
  const emit = (kind: 'result' | 'event', id: number, name: string, value: unknown) => {
    try {
      const pending = handler?.(kind, id, name, JSON.stringify(value)) as unknown;
      if (pending && typeof (pending as PromiseLike<unknown>).then === 'function') void Promise.resolve(pending).catch(() => {});
    } catch { /* An engine callback cannot interrupt core cleanup or other results. */ }
  };
  const snapshot = (name: BridgeEvent, value: unknown) => { current.set(name, value); emit('event', 0, name, value); };
  client.player.onChange(value => snapshot('player', value));
  /* A core from before 0.5.2 has no sign-in progress to report. Not the game's use either. */
  if (client.player.onSigningIn) { const watch = () => client.player.onSigningIn(value => snapshot('signingIn', value)); if (client.hush) client.hush(watch); else watch(); }
  /* The bridge listens for every native game, so these are not counted as the game's use.
     A core from before SDK 0.5.1 counts nothing and has no hush. */
  const listen = () => { client.onPause(value => snapshot('pause', value)); client.audio.onHostMute(value => snapshot('mute', value)); };
  if (client.hush) client.hush(listen); else listen();
  client.fullscreen.onChange(value => snapshot('fullscreen', value));

  const slots = new Map<SaveSlot, { watched: boolean }>();
  let unwatchStats: (() => void) | undefined;
  const slotOf = (args: Record<string, unknown>) => {
    const slot = kept.saves.slot(string(args.slot), args.version === undefined ? undefined : { version: number(args.version) });
    if (!slots.has(slot)) { slots.set(slot, { watched: false }); slot.onStatus(status => emit('event', 0, 'saveStatus', status)); }
    return slot;
  };
  const execute = async (op: BridgeOperation, args: Record<string, unknown>): Promise<Result<unknown>> => {
    switch (op) {
      case 'init': return success(await client.init(args as InitOptions));
      case 'track': return client.track(string(args.name), args.props === undefined ? {} : object(args.props));
      case 'openLink': return client.openLink(string(args.url));
      case 'fullscreen': return client.fullscreen.request();
      case 'signIn': return client.player.requestSignIn();
      // Null, not an error, when there is no code or no link: the engine shows the code alone.
      case 'invite.code': return success(client.invite.code);
      case 'invite.link': return success(client.invite.link(string(args.code)));
      /* A native export written before runs sends `{ key, score, meta? }` and gets the call it
         always got. `stats` and `tags` make it a run; the core checks what they hold. */
      case 'board.submit': return args.stats === undefined && args.tags === undefined
        ? client.leaderboard(string(args.key)).submit(number(args.score), optional(args.meta) as ScoreMeta | undefined)
        : client.leaderboard(string(args.key)).submitRun({ value: number(args.score), meta: optional(args.meta) as ScoreMeta | undefined,
          stats: optional(args.stats) as Record<string, number> | undefined, tags: optional(args.tags) as Record<string, string> | undefined });
      case 'board.top': return client.leaderboard(string(args.key)).top({ ...query(args), ...(args.limit === undefined ? {} : { limit: number(args.limit) }),
        ...(args.offset === undefined ? {} : { offset: number(args.offset) }) });
      case 'board.me': return client.leaderboard(string(args.key)).me(query(args));
      case 'board.around': return client.leaderboard(string(args.key)).around(query(args));
      case 'achievements.unlock': return client.achievements.unlock(string(args.id));
      case 'achievements.list': return client.achievements.list();
      case 'player.proof': return client.player.proof({ nonce: string(args.nonce) });
      /* An engine is told which `version` wrote a save and changes an older one itself: a function
         cannot cross the bridge, so there is no `upgrade` or `merge` here and the save on OpenGame
         always stays in front of one made from an older one. */
      case 'saves.load': { const loaded = await slotOf(args).load(); return loaded.ok ? success(crossing(loaded.value)) : loaded; }
      case 'saves.save': return slotOf(args).save(args.base64 === undefined ? args.data : fromBase64(string(args.base64)), args.label === undefined ? undefined : { label: string(args.label) });
      case 'saves.flush': return slotOf(args).flush();
      case 'saves.clear': return slotOf(args).clear();
      case 'saves.list': return kept.saves.list();
      /* Asked for, and not assumed: a slot with a listener is not reloaded, so an engine that did not
         read the event would go on from the old save and write it over the newer one. */
      case 'saves.watch': {
        const slot = slotOf(args), known = slots.get(slot)!;
        if (!known.watched) { known.watched = true; slot.onReplace(save => emit('event', 0, 'saveReplaced', { slot: slot.name, save: crossing(save) })); }
        return success();
      }
      case 'stats.add': case 'stats.max': case 'stats.min': case 'stats.set':
        return kept.stats[op.slice(6) as 'add' | 'max' | 'min' | 'set'](string(args.key), number(args.value));
      case 'stats.get': return kept.stats.get();
      case 'stats.flush': return kept.stats.flush();
      case 'stats.watch':
        // Again for an adapter that was taken down and is back: it is told what is known, as the first was.
        unwatchStats?.();
        unwatchStats = kept.stats.onChange(stats => emit('event', 0, 'statsChanged', { stats }));
        return success();
      default: return invalid();
    }
  };
  return Object.freeze({
    version: client.env.sdkVersion,
    setHandler(next: BridgeHandler | null) {
      const owner = ++generation;
      handler = typeof next === 'function' ? next : null;
      for (const [name, value] of current) {
        if (owner !== generation) break;
        emit('event', 0, name, value);
      }
    },
    request(op: BridgeOperation, json: string) {
      const id = ++requestId, owner = generation;
      let pending: Promise<Result<unknown>>;
      // A room operation comes from an engine exported before multiplayer left the SDK, and
      // gets the answers legacy-multiplayer.ts gives the script API rather than invalid_request.
      const room = typeof op === 'string' && op.startsWith('room.') ? roomRequest(op) : null;
      try { pending = operations.has(op) ? execute(op, argumentsObject(op, json)) : Promise.resolve(room ?? invalid()); } catch (error) { pending = Promise.resolve(failure(error)); }
      void pending.then(value => { if (owner === generation) emit('result', id, op, value); },
        error => { if (owner === generation) emit('result', id, op, failure(error)); });
      return id;
    },
    env: () => JSON.stringify(client.env),
    player: () => JSON.stringify(client.player),
    ready: () => client.ready(),
    // Not in OpenGameBridge, on purpose: see legacy-multiplayer.ts.
    ...legacyRoomBridge,
  });
}

export const bridge: OpenGameBridge = installed<OpenGameBridge>('bridge') ?? install('bridge', createBridge(og));
