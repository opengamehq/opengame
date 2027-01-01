/**
 * Cloud saves and stats for a game on OpenGame.
 *
 * `saves.slot(name)` is one place a game keeps its progress. Call `load()` as the game starts and
 * `save()` whenever there is something worth keeping. `save()` writes to this browser at once and to
 * OpenGame soon after, so a player finds their progress on their next device, and loses none of it
 * when the connection drops or the tab closes. `stats` are numbers OpenGame adds up for each player.
 *
 * Nothing here throws. Without cloud saves (an embed, the local mock, a game running somewhere else)
 * the same calls keep the save in this browser and say so: `from: 'browser'`.
 *
 * NOTHING HERE DRAWS ANYTHING, and OpenGame draws nothing either. This is a store that goes both ways:
 * a game puts things in, and is given them back when it loads and whenever they change. What a player
 * sees of it is the game's own to show.
 *
 * docs/cloud-saves.md is the contract this is one side of; its headings are named below.
 *
 * HOW A SLOT STAYS HONEST. It remembers `base`, the save in the cloud that its own state was made
 * from, and sends it with every upload. The server compares that with what it has and answers. So a
 * page that has been offline, or has only just begun a new game, cannot replace progress it never
 * saw. The save on OpenGame stays, the other is kept in the history, and the game is given the one that
 * stayed, or merges the two if it can. Every rule below is there to keep `base` true, and where it
 * cannot be known it is null, which claims nothing.
 */
import { SAVE_TYPE, cleanLabel, decodeSave, encodeSave, validSlot } from '@opengame/shared/saves';
import type { Result } from './index.js';
import { install, installed } from './installation.js';
import { Link, delay, fail, json, newId, record, unanswered, type Reply, type Who } from './saves-link.js';
import { SaveStore, type Body, type Copy, type Found, type Kind } from './saves-store.js';
import { StatBook, type Stats } from './stats.js';
export type { StatValues, Stats, StatsFlushed } from './stats.js';

declare const __SAVES_CONFIG__: { saveBytesMax: number; slotCharsMax: number; labelCharsMax: number; headerBytesMax: number; formatMax: number;
  uploadEveryMs: number; timeoutMs: number };

/** Where a save came from: OpenGame, or the copy this browser keeps. */
export type SaveSource = 'cloud' | 'browser';
/** `data` is what was saved: a JSON value, or a `Uint8Array` when bytes were. `label` is the
 * game's name for it, `savedAt` an ISO time, and `version` the version of the game's save
 * format it was written in, before `upgrade`. */
export type LoadedSave<T = unknown> = Readonly<{ data: T; label: string | null; savedAt: string; from: SaveSource; version: number }>;
/** One slot in `saves.list()`. `device` is a phrase such as "Chrome on Mac", or null when it is
 * not known. */
export type SaveInfo = Readonly<{ slot: string; label: string | null; savedAt: string; bytes: number; device: string | null; from: SaveSource }>;
/**
 * - `saved`: OpenGame has the newest save. With `reason: 'synced'`, one this player made somewhere else
 *   or in place of this page's own, which the game has just been given.
 * - `saving`: it is being sent, or is about to be.
 * - `waiting`: OpenGame could not take it just now. It is in this browser and is sent again automatically.
 * - `browser`: cloud saves are not available here, so the save is only in this browser.
 * - `moved`: the player is playing this slot in another tab or on another device, so this page has
 *   stopped sending. It goes on by itself, from the newest save, when they come back to it.
 * - `full`: the save is too large, or the player has no room left. It is kept in this browser.
 * - `failed`: this slot cannot save. `reason` says why.
 */
export type SaveState = 'saved' | 'saving' | 'waiting' | 'browser' | 'moved' | 'full' | 'failed';
/** `at` is when the save it speaks of was made, or null before there is one. */
export type SaveStatus = Readonly<{ state: SaveState; slot: string; label: string | null; at: string | null; reason: string | null }>;
export type SlotOptions<T = unknown> = {
  /** The version of the game's save format: a whole number that rises when the shape of the data
   * changes. 1 when it is left out. */
  version?: number;
  /** Turn a save written by an older `version` into today's shape. A save from a newer one is never
   * loaded: `load()` answers `newer_format`, and nothing replaces it. */
  upgrade?: (data: any, from: number) => T | Promise<T>;
  /** Make one save out of two that went separate ways. `mine` is the one being played here, `theirs` the
   * one on OpenGame. It may take as long as it likes, so a game can ask its player on a screen of its own
   * and answer with either one. Null keeps `theirs`, as leaving `merge` out does. A running game is given
   * the result through `onReplace`; without that it is merged at the next `load()`. Take the higher of
   * two totals, never their sum: both began from one save. */
  merge?: (mine: T, theirs: T) => T | null | Promise<T | null>;
};
export interface SaveSlot<T = unknown> {
  readonly name: string;
  /** The newest save, or null when there is none. Fails when there is no telling: OpenGame could not
   * be reached and this browser has no copy. A new game begun after that never replaces the save. Call it
   * before `save()`, and again at any time to go on from the newest. */
  load(): Promise<Result<LoadedSave<T> | null>>;
  /** Keep this state. Returns at once and never throws. A JSON value, a `Uint8Array` or an
   * `ArrayBuffer`; it is copied before this returns, so the game may go on changing it. `label` is
   * a name for the game's load screen, and for you, such as "Harbour, 3 boards unlocked". */
  save(data: T | Uint8Array | ArrayBuffer, options?: { label?: string }): Result;
  /** Send the newest save now. `ok` means it is as safe as this page can make it: on OpenGame, or in
   * this browser where cloud saves are not available. */
  flush(): Promise<Result>;
  /** Empty the slot, for a "delete save" button. You can still put back the save it had, with
   * `opengame saves restore`. */
  clear(): Result;
  /** Called when another save takes this one's place while the game runs: a newer one from another
   * device, two that were merged, one you put back, or somebody else's who signed in. Null means there is none, so begin a new game. Without a
   * listener the page reloads the game's frame instead. Returns an unsubscribe function. */
  onReplace(listener: (save: LoadedSave<T> | null) => void): () => void;
  readonly status: SaveStatus;
  /** Calls the listener now and on each change. Returns an unsubscribe function. */
  onStatus(listener: (status: SaveStatus) => void): () => void;
}
export interface Saves {
  /** One of the player's saves by name: lower case letters, digits, `-` and `_`. The same name gives
   * the same slot. */
  slot<T = unknown>(name: string, options?: SlotOptions<T>): SaveSlot<T>;
  /** Every slot that holds a save, for a load screen. */
  list(): Promise<Result<readonly SaveInfo[]>>;
}

type Meta = { slot: string; rev: number; format: number; label: string | null; kind: Kind; bytes: number; device: string | null; at: string; why: string | null };
type Refused = { ok: false; error: string; reason?: string; status: number; retryMs: number | null; head: Meta | null; fork: Meta | null; differs?: boolean };
type Answer = { ok: true; save: Meta; duplicate: boolean; unchanged: boolean; differs?: boolean } | Refused;
type Cloud = { ok: true; /** The rev of an upload of this page's own that it never heard about, when that is here. */ from: number | null; save: Meta | null; fork: Meta | null; erasedAt: number | null; body: Body };
/** Left for the page that takes this one's place when it is started again, and how long it holds. */
const BACK_KEY = 'og-saves:back', BACK_MS = 30_000;
/** When a page last took over from another because its player was at this one, and how long until it may
 *  again without their leaving and coming back. Two people on one account would pass it to and fro. */
const STEP_KEY = 'og-saves:stepped', STEP_MS = 600_000;
/** A merge that took longer than this was a person deciding. */
const SLOW_MS = 1500;
/** Why a slot sends nothing until something happens. */
type Hold = 'moved' | 'behind' | 'not_loaded' | 'deleted' | 'session' | 'newer_format' | 'upgrade_failed' | null;
type Line = Pick<Copy, 'base' | 'baseSha' | 'merges' | 'id' | 'after' | 'pending' | 'format' | 'kind' | 'label' | 'at'> & { body: Body };

/** Every upload that may have been taken without this page hearing: the next one's own id among them, since it is used
 *  again until it is answered. */
const unheard = ({ id, after }: Pick<Copy, 'id' | 'after'>) => [id, ...after ?? []];
const encoder = new TextEncoder(), decoder = new TextDecoder();
const encoded = (body: Body) => (typeof body === 'string' ? encoder.encode(body) : body) as Uint8Array<ArrayBuffer>;
const text = (value: unknown) => (typeof value === 'string' ? value : null);
function readMeta(value: unknown): Meta | null {
  const { slot, rev, format, label, kind, bytes, device, at, why } = record(value);
  if (!Number.isSafeInteger(rev) || typeof slot !== 'string' || (kind !== 'json' && kind !== 'bytes' && kind !== 'empty') || typeof at !== 'string') return null;
  return { slot, rev: rev as number, format: Number(format) || 1, label: text(label), kind, bytes: Number(bytes) || 0, device: text(device), at, why: text(why) };
}
function same(a: Body, b: Body): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
/** Null outside a secure context. What it is compared with is then unknown, and unknown claims nothing. */
async function sha(body: Body): Promise<string | null> {
  try { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoded(body))), byte => byte.toString(16).padStart(2, '0')).join(''); } catch { return null; }
}
/** What a game handed over, as the bytes that are kept, or null when it is not a save. */
function readData(data: unknown): { kind: Kind; body: Body } | null {
  const buffer = Object.prototype.toString.call(data) === '[object ArrayBuffer]';
  if (buffer || ArrayBuffer.isView(data)) {
    const view = buffer ? new Uint8Array(data as ArrayBuffer) : new Uint8Array((data as ArrayBufferView).buffer, (data as ArrayBufferView).byteOffset, (data as ArrayBufferView).byteLength);
    return view.length ? { kind: 'bytes', body: new Uint8Array(view) } : null;
  }
  const body = JSON.stringify(data) as string | undefined;
  return body === undefined ? null : { kind: 'json', body };
}

/** A game's own function may never answer, and everything it holds up is somebody's progress. */
async function inTime<T>(answer: T | Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([answer, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('it took too long')), 2 * __SAVES_CONFIG__.timeoutMs); })]); }
  finally { clearTimeout(timer); }
}

class Slot implements SaveSlot<unknown> {
  options: SlotOptions<any> = {};
  /** The newest state, whether or not it has been sent. */
  private line: (Line & { n: number }) | null = null;
  private base: number | null = null;
  private baseSha: string | null = null;
  private merges: number | null = null;
  private id = newId();
  /** Which save was sent under `id`. -1 when it cannot be told: more than one was, or another page's. */
  private tried: number | null = null;
  /** Rises when the line itself is replaced, so an answer about the old one changes nothing. */
  private epoch = 0;
  /** Who this state belongs to. `undefined` until the slot is used, null for somebody not named yet. */
  private owner: string | null | undefined;
  private count = 0;
  private hold: Hold = null;
  private rejected: string | null = null;
  private takeover = false;
  private both: { head: Meta; fork: Meta } | null = null;
  /** The save the server is known to have in the history, refused as it was. Any made since is only here. */
  private stored = -1;
  /** Whether this page has asked what is there. A save sent before that is made from nothing. */
  private asked = false;
  /** Merging the two did not work, so they are not kept side by side for it. */
  private apart = false;
  /** The head as of the last refusal. */
  private head: Meta | null = null;
  private merged = 0;
  /** The save that was refused for what it is. The same one is not sent again by a timer. */
  private unwanted = -1;
  /** Another save is taking this one's place, and what the game says until it has it is about the old one. */
  private replacing: 'session_changed' | 'moved' | null = null;
  /** Signed in, and `base` is still the guest's number for it. */
  private adrift = false;
  /** The player key this state was last written under. */
  private wroteAs: string | null = null;
  /** The size that was refused for being too much, or 0. */
  private full = 0;
  private busy: Promise<void> | null = null;
  private loading: Promise<Result<LoadedSave | null>> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sentAt = -Infinity;
  private waitUntil = 0;
  private limited = false;
  private failures = 0;
  written: Promise<boolean> = Promise.resolve(true);
  private refusal: { ok: false; error: string; reason?: string } | null = null;
  private current: SaveStatus;
  private readonly replaced = new Set<(save: LoadedSave<any> | null) => void>();
  private readonly watchers = new Set<(status: SaveStatus) => void>();

  constructor(readonly name: string, private readonly all: SaveBook, readonly invalid: { ok: false; error: string; reason?: string } | null) {
    this.current = Object.freeze({ state: invalid ? 'failed' : 'browser', slot: String(name), label: null, at: null, reason: invalid?.error ?? null });
  }
  private get version() { return this.options.version ?? 1; }
  get status() { return this.current; }
  readonly onStatus = (listener: (status: SaveStatus) => void) => { this.watchers.add(listener); try { listener(this.current); } catch { /* a game's callback cannot break its saves */ } return () => { this.watchers.delete(listener); }; };
  readonly onReplace = (listener: (save: LoadedSave<any> | null) => void) => { this.replaced.add(listener); return () => { this.replaced.delete(listener); }; };

  // ---- Saving -------------------------------------------------------------------------------------

  readonly save = (data: unknown, options?: { label?: string }): Result => {
    try {
      if (this.invalid) return this.invalid;
      const read = readData(data);
      return read ? this.keep(read.kind, read.body, cleanLabel(options?.label, __SAVES_CONFIG__)) : fail('invalid_save', 'Save a JSON value, a Uint8Array or an ArrayBuffer that is not empty. clear() empties a slot.');
    } catch (error) { return fail('invalid_save', `This could not be turned into JSON: ${String((error as Error | null)?.message ?? error).slice(0, 200)}`); }
  };
  readonly clear = (): Result => { try { return this.invalid ?? this.keep('empty', '', null); } catch { return fail('invalid_save'); } };

  private keep(kind: Kind, body: Body, label: string | null): Result {
    void this.all.link.ready();
    const who = this.all.link.who();
    if (who.disposed) return fail('disposed');
    if (this.replacing) return fail(this.replacing, 'Another save is taking this one\u2019s place.');
    if (this.hold === 'newer_format' || this.hold === 'upgrade_failed') return fail(this.hold, 'The save in this slot could not be read, so nothing replaces it.');
    if (this.owner === undefined) this.owner = who.id;
    const { line } = this;
    if (line && line.kind === kind && line.format === this.version && same(line.body, body)) { this.pump(); return { ok: true, value: undefined }; }
    this.line = { kind, body, label, format: this.version, at: Date.now() + this.all.skew, pending: true, n: ++this.count, base: null, baseSha: null, merges: null, id: '' };
    // Deleted for good while the game ran: at the player's asking, or with their account.
    if (this.hold === 'deleted') return fail('save_deleted', 'This save was deleted while the game was running.');
    this.store();
    const size = typeof body === 'string' && body.length * 3 > __SAVES_CONFIG__.saveBytesMax ? encoded(body).length : body.length;
    if (size > __SAVES_CONFIG__.saveBytesMax) {
      this.unwanted = this.count;
      this.show('full', 'too_large');
      return this.refusal = fail('too_large', `A save may be ${__SAVES_CONFIG__.saveBytesMax} bytes and this one is ${size}. It is kept in this browser only.`);
    }
    // A smaller one may fit now. One no smaller waits its turn, or a timer's autosave would send it for ever.
    if (this.full && body.length < this.full) { this.full = 0; this.waitUntil = 0; }
    if (!this.hold && !this.full) this.show(this.state());
    // They have gone on playing here for a while, so this is the page that is being played after all.
    if (this.hold === 'moved' && !this.busy && this.all.stepsUp(this.name)) void this.newest(); else this.pump();
    return { ok: true, value: undefined };
  }
  private copy(line = this.line!): Copy {
    const { body: _body, ...rest } = line;
    const who = this.all.link.who();
    // While nobody is named, as when a session could not be renewed, it is still theirs.
    if (who.id !== null && who.id === this.owner) this.under = who.key;
    return { ...rest, player: this.under ?? who.key, slot: this.name, writer: this.all.writer, base: this.base, baseSha: this.baseSha, merges: this.merges, id: this.id, after: this.after };
  }
  private under: string | null = null;
  private store() {
    const { line } = this;
    if (!line) return;
    const copy = this.copy(), old = this.wroteAs, wrote = this.written = this.all.store.write(copy, line.body, this.all.link.leaving);
    this.wroteAs = copy.player;
    void wrote.then(ok => {
      // Written under another key before this one: a guest's, whose account it is now.
      if (ok && old !== null && old !== copy.player) void this.all.store.remove(this.all.store.key({ ...copy, player: old }));
      if (ok || this.line !== line || !line.pending) return;
      this.all.link.tell('storage', 'this browser would not store the save, so it is only in memory until it is uploaded.');
      if (this.current.state === 'browser') this.show('failed', 'storage_unavailable');
    });
  }

  // ---- Sending ------------------------------------------------------------------------------------

  private offered() { return this.all.link.client.capabilities.includes('saves') && (!this.all.link.who().local || this.all.link.who().cloud); }
  /** What there is to say when nothing in particular has just happened. */
  private state(): SaveState {
    if (!this.offered()) return 'browser';
    return !this.line?.pending ? 'saved' : this.failures || !this.all.link.who().cloud ? 'waiting' : 'saving';
  }
  /** Whether two saves can become one here. The server then keeps both until they have. */
  get joins() { return !!this.options.merge && !this.apart; }
  /** Send the newest state if there is one to send and nothing is in its way. `now` goes ahead of the
   *  space between uploads and of a delay we chose, and never of one we were asked for. */
  pump(now = this.all.link.leaving) {
    clearTimeout(this.timer);
    const { line } = this, who = this.all.link.who();
    if (!line?.pending || this.loading || this.hold || !who.cloud || this.owner !== who.id || this.unwanted === line.n) return;
    if (this.busy) {
      /* Closing, with an earlier save still on its way: there is no later moment to send this one in, so it goes now and
         says which it follows. From here it is the one upload there is. What becomes of the earlier one is read from
         the answer to this, and an answer to that one is not listened to. */
      if (!this.all.link.leaving || !this.flying || this.flying.epoch !== this.epoch || this.flying.n === line.n || this.after.length > 6) return;
      this.after = [this.id, ...this.after]; this.id = newId(); this.tried = null;
      this.store();
      this.work(this.send(who));
      return;
    }
    const wait = Math.max(now ? 0 : this.all.link.due(this.sentAt), now && !this.limited ? 0 : this.waitUntil) - Date.now();
    // Looked at again every little while, because when it is due depends on whether they are still playing.
    if (wait > 0 || !now) { this.timer = setTimeout(() => this.pump(wait <= 0), Math.min(Math.max(wait, 0), __SAVES_CONFIG__.uploadEveryMs)); return; }
    this.work(this.adrift ? this.carry(who) : this.send(who));
  }
  /** Stats are due: send what is waiting here, if it may go at all, and take them with it. */
  carries(): boolean {
    if (!this.line?.pending || this.busy || this.waitUntil > Date.now() || Date.now() - this.sentAt < __SAVES_CONFIG__.uploadEveryMs) return false;
    this.pump(true);
    return this.all.stats.away();
  }
  /** The upload whose answer is being waited for. */
  private flying: { n: number; epoch: number } | null = null;
  private after: readonly string[] = [];
  /** The id of a copy another page left, which that page or its next visit may have used too. */
  private opened: string | null = null;
  private work(job: Promise<void>) {
    const busy = this.busy = job.catch(() => { /* every job reads its own failures; one that did not leaves the save where it is */ }).finally(() => {
      if (this.busy === busy) this.busy = null;
      /* Hidden, there may not be another moment, so the next is not spaced out. After a failure it is,
         or a hidden tab with no connection would ask as fast as it was refused. */
      if (!this.waiting) this.pump(this.all.link.leaving && !this.failures);
    });
  }
  /** Somebody is waiting on this slot and sends the next one themselves. */
  private waiting = 0;

  private async send(who: Who): Promise<void> {
    const line = this.line!, { epoch, id } = this, { n } = line;
    this.tried = this.tried === null || this.tried === n ? n : -1;
    this.sentAt = Date.now();
    if (!this.both) this.show('saving');
    // Hashed beside the upload and not before it: a page that is closing has one turn to send in.
    const asked = this.all.put(who, this.copy(), line.body, this.takeover, this.joins, true), hash = sha(line.body);
    const flight = this.flying = { n, epoch };
    const answer = await asked, bytesSha = await hash;
    if (this.flying === flight) this.flying = null;
    if (epoch !== this.epoch || id !== this.id) return;
    /* A lost answer is asked for again under the same id, by which time the save may be a later one.
       `duplicate`, and any refusal, may be about the first; only a new `ok` is surely about this. Two tabs that both
       began from one unsent copy have its id between them, and `differs` is an answer about the other's. */
    const certain = !answer.differs && (answer.ok && !answer.duplicate || this.tried === n);
    /* The page that left this copy got it there, and may still be named as the one playing. Asked like this, og-saves
       remembers that its player is here now, and takes the next save. */
    if (answer.ok && answer.duplicate && id === this.opened) void this.all.fetch(who, this.name, answer.save.rev);
    const taken = (save: Meta) => {
      this.base = save.rev; this.baseSha = certain ? bytesSha : null; this.merges = null; this.takeover = false; this.id = newId(); this.tried = null; this.after = [];
      if (certain && this.line?.n === n) this.line.pending = false;
    };
    if (answer.ok) {
      const { save } = answer, { both } = this;
      this.failures = 0; this.waitUntil = 0; this.limited = false; this.refusal = null; this.full = 0;
      if (!answer.duplicate && !answer.unchanged) this.all.skew = Date.parse(save.at) - Date.now() || 0;
      const head = both?.head ?? this.head, begun = save.why === 'fork' && !both;
      // Still two lines: this page is on the fork, or on the head while the other waits to be merged.
      this.both = save.why === 'fork' ? (head && { head, fork: save }) : both && this.merges === null && this.base === both.head.rev ? { head: save, fork: both.fork } : null;
      if (!this.both) { this.merged = 0; this.apart = false; this.head = save; }
      taken(save);
      // The one before it was refused for another line of play, and nobody here heard. This is on that line now.
      if (begun) { await this.parted(who, epoch); return; }
      if (this.line?.pending) this.store(); else { void this.all.store.mark(this.copy()); void this.all.tidy(who, this.name); }
      this.show(this.state());
      return;
    }
    this.head = answer.head ?? this.head;
    if (certain && (answer.error === 'conflict' || answer.error === 'moved')) this.stored = n;
    if (answer.head && (answer.error === 'conflict' || answer.error === 'moved') && !this.asked) {
      this.hold = 'not_loaded';
      this.refusal = fail('not_loaded', 'This player already has a save. Call load() before save().');
      this.all.link.tell('not_loaded', `slot "${this.name}" was saved before it was loaded, and this player already has a save there. Call load() first.`);
      this.show('failed', 'not_loaded');
      return;
    }
    if (answer.error === 'conflict' && answer.head) {
      if (answer.fork) {
        // They have it now, as the other line of play. This page goes on along that line until the two are one.
        taken(answer.fork);
        this.both = { head: answer.head, fork: answer.fork };
        await this.parted(who, epoch);
        return;
      }
      // The save on OpenGame stays, and is what the game goes on from. This one is in the history.
      this.hold = 'behind';
      void this.newest();
      return;
    }
    if (answer.error === 'moved') {
      if (answer.reason === 'playing' && this.tried === -1) {
        /* The page this save came from is still open, and its own upload under this id was refused
           because this page is the one playing. The same id gets the same answer, so it is not used. */
        this.id = newId(); this.tried = null; this.sentAt = -Infinity; this.waitUntil = 0; this.refusal = null; this.store();
        return;
      }
      if (answer.reason === 'erased') {
        this.hold = 'deleted'; this.epoch++; this.base = null; this.baseSha = null; this.merges = null; this.id = newId(); this.tried = null; this.after = [];
        void this.all.store.remove(this.all.store.key(this.copy()));
        this.refusal = fail('save_deleted', 'This save was deleted while the game was running.');
        this.show('failed', 'save_deleted');
        return;
      }
      this.hold = 'moved';
      const { base, baseSha, after } = this;
      if (answer.head) { taken(answer.head); this.base = base; this.baseSha = baseSha; this.after = after; }
      this.store();
      /* A save somebody put back is to be played. Otherwise the page its player is at is the one that is
         playing: either way this page goes on from the newest, and what it had is in the history. */
      if (answer.reason === 'restored' || this.all.link.justBack(line.at - this.all.skew) || this.all.stepsUp(this.name)) { void this.newest(); return; }
      this.refusal = fail('moved', answer.reason);
      this.show('moved', answer.reason);
      return;
    }
    this.refuse(answer, who, n);
  }
  /** Two lines of play, and this page is on the other one: make them one, or go on from the one in front. */
  private async parted(who: Who, epoch: number) {
    this.store();
    if (!this.replaced.size) { this.show(this.state()); return; }
    if (this.merged++ < 2 && await this.mergeHere(who) || epoch !== this.epoch) return;
    this.apart = true; this.hold = 'behind';
    void this.newest();
  }
  /** A refusal that leaves the line as it was. */
  private refuse(answer: Refused, who: Who, n: number) {
    const { error, status } = answer;
    const session = error === 'signed_in' || status === 401;
    this.refusal = session ? fail('session_changed') : status === 0 ? fail('network') : status === 429 ? fail('rate_limited') : status >= 500 ? fail('unavailable', answer.reason) : fail(error, answer.reason);
    if (session) { this.hold = 'session'; this.rejected = who.token; this.show('waiting', 'session'); }
    else if (error === 'newer_format') { this.hold = 'newer_format'; this.show('failed', error); }
    else if (unanswered(status)) {
      // Nothing has gone, so what is waited for is the delay and not the space after an upload.
      this.limited = status === 429 || answer.retryMs !== null; this.sentAt = -Infinity;
      this.waitUntil = Date.now() + delay(this.failures++, answer.retryMs);
      this.show('waiting', status === 0 ? 'network' : answer.reason ?? error);
    } else {
      this.unwanted = n; this.limited = false;
      this.waitUntil = Date.now() + delay(this.failures++, answer.retryMs);
      if (status === 413) { this.full = this.line ? this.line.body.length : 1; this.show('full', error); return; }
      this.all.link.tell(`save:${error}`, `a save was refused: ${answer.reason ?? error}.`); this.show(error === 'unavailable_in_embed' ? 'browser' : 'failed', error);
    }
  }

  readonly flush = async (): Promise<Result> => {
    if (this.invalid) return this.invalid;
    await this.all.link.ready();
    this.waiting++;
    try {
      // A lost answer takes a second upload to settle, and a save made meanwhile a third.
      for (let tries = 0; tries < 3; tries++) {
        if (this.loading) await this.loading;
        if (this.busy) await this.busy;
        if (!this.line?.pending || this.hold) break;
        this.unwanted = -1;
        this.pump(true);
        if (!this.busy) break;
        await this.busy;
        if (this.refusal && this.line?.pending) break;
      }
    } finally { this.waiting--; this.pump(); }
    if (!this.line?.pending && !this.hold) return { ok: true, value: undefined };
    if (this.offered()) return this.refusal ?? fail('unavailable');
    return await this.written ? { ok: true, value: undefined } : fail('storage_unavailable', 'This browser would not store the save.');
  };

  // ---- Loading ------------------------------------------------------------------------------------

  readonly load = (): Promise<Result<LoadedSave<any> | null>> => {
    if (this.invalid) return Promise.resolve(this.invalid);
    return this.loading ??= this.read().catch(() => fail('invalid_response')).finally(() => {
      this.loading = null;
      // It asked as a game under its poster, and somebody has pressed Play since. What is sent now says so.
      if (this.pressed) { this.pressed = false; void this.catchUp(true); }
      this.pump();
    });
  };

  private async read(): Promise<Result<LoadedSave | null>> {
    const { link, store } = this.all;
    await link.ready();
    this.asked = true;
    while (this.busy) await this.busy;
    const who = link.who(), epoch = this.epoch;
    if (who.disposed) return fail('disposed');
    const mine = store.key({ player: who.key, slot: this.name, writer: this.all.writer });
    const found = (await store.list(who.keys, this.name)).filter(copy => !copy.aside && (copy.key !== mine || !this.line));
    // What this page holds in memory is newer than anything it wrote.
    if (this.hold === 'deleted') this.line = null;
    if (this.line && this.owner !== undefined && link.same(this.owner, who)) found.push({ ...this.copy(), key: mine, body: this.line.body });
    const newest = (copies: Found[]) => copies.reduce<Found | null>((best, copy) => (best && best.at >= copy.at ? best : copy), null);
    /* Revs are counted for one player. A copy made as this browser's guest names one of the guest's, which would be
       another save's number here, so only its bytes can say what it was made from, and the uploads it follows, whose
       ids go with a guest's saves to the account. */
    const own = (copy: Found) => copy.player === who.key || copy.player === who.id, foreign = { base: null, merges: null };
    const asks = newest(found.filter(copy => copy.pending && own(copy)));
    const cloud = who.cloud ? await this.all.fetch(who, this.name, undefined, false, asks ? unheard(asks) : []) : null;
    const now = link.who();
    if (epoch !== this.epoch || now.id !== who.id) return this.read();
    /* Somebody else may sign in at every wait below, and what was read is then not theirs: it would be written under
       their name and given to the game as their save. So it is asked again before any of it is used, and read again. */
    const open = async (...args: Parameters<Slot['open']>): Promise<Result<LoadedSave | null>> => {
      const opened = await this.open(...args);
      return !opened.ok && opened.error === 'session_changed' && epoch !== this.epoch ? this.read() : opened;
    };
    this.owner = who.id; this.both = null; this.adrift = false;

    if (cloud?.ok) void this.all.sendAside(who);
    if (!cloud || !cloud.ok) {
      // It has been asked for now. What was saved before that is made from nothing, and the server says so.
      if (this.hold === 'not_loaded') this.hold = null;
      const copy = newest(found), body = copy && await store.body(copy);
      if (epoch !== this.epoch) return this.read();
      if (cloud) this.refuse(cloud, who, -1); else { this.refusal = null; this.show(this.state()); }
      if (copy && body !== null) {
        const mine = own(copy), opened = await open(mine ? copy : { ...copy, ...foreign }, body, 'browser', who, found, copy);
        // Found again among theirs by what it holds, before it is sent.
        if (!mine && who.cloud) this.adrift = true;
        /* The load that failed is what would have said this page is the one playing now, so the tab
           the player closed a minute ago still is, and would have this one refused. The first upload
           says it instead. */
        this.takeover = this.offered();
        return opened;
      }
      // Nothing here either, and no telling what they have. A new game from here claims nothing.
      this.begin(null, null);
      return this.refusal ?? (this.offered() ? fail('unavailable', 'session_unavailable') : { ok: true, value: null });
    }
    this.failures = 0; this.waitUntil = 0; this.limited = false; this.hold = null; this.refusal = null; this.head = cloud.save;

    if (!cloud.save) {
      const { erasedAt } = cloud, gone = found.filter(copy => erasedAt !== null && copy.at <= erasedAt);
      for (const copy of gone) void store.remove(copy.key);
      const copy = newest(found.filter(each => !gone.includes(each))), body = copy && await store.body(copy);
      if (epoch !== this.epoch) return this.read();
      // One they cleared is sent as well: the save they cleared may be on its way.
      if (!copy || body === null || copy.kind === 'empty' && !copy.pending) { this.begin(null, null); this.show(this.state()); return { ok: true, value: null }; }
      // The cloud's first save is the one this browser already had.
      return open({ ...copy, base: null, baseSha: null, merges: null, id: copy.base === null ? copy.id : newId(), pending: true }, body, 'browser', who, found, copy);
    }
    if (cloud.save.format > this.version) { this.hold = 'newer_format'; this.show('failed', 'newer_format'); return this.refusal = fail('newer_format', 'This save was made by a newer version of the game.'); }

    const { save } = cloud, headSha = await sha(cloud.body);
    const unsent = newest(found.filter(copy => copy.pending)), body = unsent && await store.body(unsent);
    if (epoch !== this.epoch) return this.read();
    const head: Line = { base: save.rev, baseSha: headSha, merges: null, id: newId(), pending: false, format: save.format, kind: save.kind, label: save.label, at: Date.parse(save.at), body: cloud.body };
    let both = this.joins && cloud.fork ? { head: save, fork: cloud.fork } : null, forked: Line | null = null;
    // It had arrived, and only the answer was lost.
    const landed = unsent && body !== null && unsent.kind === save.kind && unsent.format === save.format && same(body, cloud.body) ? unsent : undefined;
    /* Or it had not, and is the same as what is there: they went back to it. What they went back from may still come, so
       it is sent once more, and says that it is after that. */
    if (landed && own(landed)) { head.after = unheard(landed).slice(0, 7); head.pending = !!landed.after?.length || cloud.from !== save.rev; }

    if (unsent && body !== null && !landed) {
      if (unsent.format > this.version) { this.hold = 'newer_format'; this.show('failed', 'newer_format'); return this.refusal = fail('newer_format', 'This save was made by a newer version of the game.'); }
      const ours = own(unsent), heard = ours && unsent === asks ? cloud.from : null, base = ours ? heard ?? unsent.base : null;
      const from = base === save.rev || (unsent.baseSha !== null && unsent.baseSha === headSha) ? save.rev : base, line = { ...unsent, ...(ours ? {} : foreign), ...(heard === null ? {} : { merges: null }), base: from };
      if (from === save.rev) return open(line, body, 'browser', who, found, unsent);
      // Made from some other save: the server knows which, and says what becomes of it.
      const settled = await this.settle(who, line, body, cloud.fork);
      if (epoch !== this.epoch) return this.read();
      if (settled === 'ours') return open({ ...unsent, base: this.base, baseSha: null, merges: null, id: newId(), pending: false }, body, 'browser', who, found, unsent);
      if (settled) {
        void store.remove(unsent.key);
        if (settled !== 'kept') { if (this.joins) both = settled; forked = { ...unsent, base: settled.fork.rev, baseSha: null, body }; }
      }
      /* Anything else could not be sent. It stays where it is for the next visit, and the head is played.
         This page's own copy is about to be written over, so it goes under a key of its own first. */
      else if (unsent.key === mine && !await store.write({ ...unsent, after: [], writer: newId(), aside: true }, body, link.leaving)) return this.refusal = fail('unavailable', 'busy');
    }
    if (both && both.head.rev === save.rev) {
      const other = forked ?? await this.all.fork(who, this.name, both.fork), synced = found.find(copy => !copy.pending && copy.base === both!.fork.rev);
      // `mine` is the line this browser was on, when it was on one of them.
      const made = other && await this.combine(forked || synced ? other : head, forked || synced ? head : other);
      if (epoch !== this.epoch) return this.read();
      if (made) { this.merged++; return open({ ...made, base: save.rev, baseSha: headSha, merges: both.fork.rev }, made.body, 'cloud', who, found); }
      this.apart = true; both = null;
    }
    this.both = both;
    return open(head, head.body, 'cloud', who, found, landed);
  }

  /** Send a copy that was made from another save than the head. */
  private async settle(who: Who, copy: Found, body: Body, fork: Meta | null): Promise<'ours' | 'kept' | { head: Meta; fork: Meta } | null> {
    let { base, merges, id, after } = copy;
    for (let tries = 0; tries < 3; tries++) {
      const answer = await this.all.put(who, { ...copy, base, merges, id, after }, body, false, this.joins);
      /* An earlier try had arrived and only its answer was lost. This may be a later save than that one, and `differs` is
         when it is: the line that one began, or is on, is what this goes on from. */
      const was = answer.ok ? answer.duplicate && answer.save : answer.differs && answer.fork;
      // The very bytes, so there is nothing to send, and what was played on from them is not another line of play.
      if (was && answer.ok && !answer.differs) { this.base = was.rev; return was.rev === fork?.rev && this.head ? { head: this.head, fork: was } : was.rev === this.head?.rev ? 'ours' : 'kept'; }
      if (was) { this.base = base = was.rev; merges = null; id = newId(); after = []; continue; }
      if (answer.ok) {
        this.base = answer.save.rev;
        return answer.save.why === 'fork' && this.head ? { head: this.head, fork: answer.save } : 'ours';
      }
      if (answer.error === 'conflict' && answer.head && answer.fork) return { head: answer.head, fork: answer.fork };
      if (answer.error === 'conflict') return 'kept';
      if (answer.error !== 'moved') return null;
      /* The page that made this copy may still be open. Its own upload under this id is refused now
         that this page is the one playing, and the same id would be given the same answer. */
      if (answer.reason !== 'playing' || tries) return 'kept';
      id = newId();
    }
    return null;
  }

  /** Make this line the slot's, and give the game what it holds. `source` is the copy it was, which has
   *  been taken over once this page has written its own. */
  private async open(line: Omit<Line, 'body'>, body: Body, from: SaveSource, who: Who, found: readonly Found[], source?: Found): Promise<Result<LoadedSave | null>> {
    if (line.format > this.version) { this.hold = 'newer_format'; this.show('failed', 'newer_format'); return this.refusal = fail('newer_format', 'This save was made by a newer version of the game.'); }
    const { kind, label, at, format, pending } = line, { epoch } = this, { store, writer } = this.all;
    const data = kind === 'empty' ? null : await this.upgraded({ ...line, body });
    if (epoch !== this.epoch) return fail('session_changed');
    if (data && !data.ok) { this.hold = 'upgrade_failed'; this.show('failed', 'upgrade_failed'); return this.refusal = data; }
    /* Saved before the load had answered, so not from what was loaded. It gets a key of its own and
       is treated as any other save nobody has seen. */
    const early = this.line;
    if (early?.pending && !found.some(copy => copy.writer === writer && copy.n === early.n)) void store.write({ ...this.copy(early), writer: newId() }, early.body, this.all.link.leaving);
    this.begin(line, { kind, label, at, format, pending, body, n: ++this.count, base: null, baseSha: null, merges: null, id: '' });
    // Another page may have sent something under this id that nobody here knows about.
    this.id = line.id; this.tried = pending ? -1 : null; this.after = line.after ?? []; this.opened = pending ? line.id : null;
    // Left by somebody nobody named, on an earlier visit: not to be carried to whoever is named next.
    if (who.id === null && source) this.owner = '?';
    this.store();
    void this.written.then(ok => { if (ok) for (const copy of found) if (copy === source || (!copy.pending && who.cloud)) { if (copy.key !== store.key({ player: who.key, slot: this.name, writer })) void store.remove(copy.key); } });
    if (!this.refusal) this.show(this.state());
    return { ok: true, value: data && Object.freeze({ data: data.value, label, savedAt: new Date(at).toISOString(), from, version: format }) };
  }
  private begin(from: Pick<Line, 'base' | 'baseSha' | 'merges'> | null, line: (Line & { n: number }) | null) {
    this.base = from?.base ?? null; this.baseSha = from?.baseSha ?? null; this.merges = from?.merges ?? null;
    this.id = newId(); this.tried = null; this.after = []; this.takeover = false; this.unwanted = -1; this.adrift = false;
    // Something saved while the load was on its way was made from nothing, and says so.
    if (line || !this.line?.pending) this.line = line;
  }
  private async upgraded({ kind, body, format }: Pick<Line, 'kind' | 'body' | 'format'>): Promise<{ ok: true; value: unknown } | { ok: false; error: string; reason?: string }> {
    try {
      const data: unknown = kind === 'json' ? JSON.parse(body as string) : kind === 'bytes' ? new Uint8Array(body as Uint8Array) : null;
      return { ok: true, value: format < this.version && this.options.upgrade ? await inTime(this.options.upgrade(data, format)) : data };
    } catch (error) { return fail('upgrade_failed', `upgrade() from version ${format} threw: ${String((error as Error | null)?.message ?? error).slice(0, 200)}`); }
  }

  // ---- Two lines of play --------------------------------------------------------------------------

  /** The game's own merge of two saves, or null when it has none to give: it said so, it threw, or what it
   *  returned is not a save. The one on OpenGame stays then. Never hurried: it may be asking the player. */
  private async combine(mine: Pick<Line, 'kind' | 'body' | 'format' | 'label' | 'at'>, theirs: Pick<Line, 'kind' | 'body' | 'format' | 'label' | 'at'>): Promise<(Line & { chose: 'mine' | null; slow: boolean }) | null> {
    // One side cleared is not something to add to the other.
    if (mine.kind === 'empty' || theirs.kind === 'empty' || mine.format > this.version || theirs.format > this.version) return null;
    const [a, b] = await Promise.all([this.upgraded(mine), this.upgraded(theirs)]);
    if (!a.ok || !b.ok) return null;
    try {
      // Written out first: a merge may change what it was given.
      const own = readData(a.value), asked = Date.now(), answer = await this.options.merge!(a.value, b.value);
      if (answer === null) return null;
      const made = readData(answer);
      if (!made) throw new Error('it returned nothing to save');
      return { ...made, chose: own && own.kind === made.kind && same(own.body, made.body) ? 'mine' : null, slow: Date.now() - asked > SLOW_MS, format: this.version, label: (mine.at >= theirs.at ? mine : theirs).label, at: Date.now() + this.all.skew, pending: true, base: null, baseSha: null, merges: null, id: newId() };
    } catch (error) { this.all.link.tell('merge', `merge() was not used, so the save on OpenGame stays: ${String((error as Error | null)?.message ?? error)}.`); return null; }
  }
  /** While the game runs. It goes on from the merged save the moment there is one, so nothing it does
   *  after that is made from only one of the two. */
  private async mergeHere(who: Who): Promise<boolean> {
    const { epoch } = this, cloud = await this.all.fetch(who, this.name);
    // Another device's line may have taken the fork's place, and ours is then not in either.
    if (epoch !== this.epoch || !cloud.ok || !cloud.save || !cloud.fork || cloud.fork.rev !== this.base) return false;
    const theirs = { ...cloud.save, at: Date.parse(cloud.save.at), body: cloud.body }, headSha = await sha(cloud.body);
    for (let tries = 0; tries < 3; tries++) {
      const mine = this.line;
      if (!mine) return false;
      const made = await this.combine(mine, theirs);
      if (epoch !== this.epoch || !made) return false;
      /* The game saved again while it was merging, so what it merged is no longer what it has. A merge that is worked
         out is made again. One that took a person's time is theirs: nobody is asked twice, and `mine` then means
         what they are playing now. */
      const line = this.line!;
      if (line !== mine) { if (!made.slow && tries < 2) continue; if (made.chose === 'mine') Object.assign(made, { kind: line.kind, body: line.body, label: line.label, format: line.format, at: line.at }); }
      if (made.chose !== 'mine') for (let was; was !== this.line;) { was = this.line; if (!await this.aside(who)) return false; }
      this.begin({ base: cloud.save.rev, baseSha: headSha, merges: cloud.fork.rev }, { ...made, n: ++this.count });
      this.epoch++; this.both = null; this.store();
      this.show(this.state());
      void this.all.sendAside(who);
      this.hand(made.kind === 'empty' ? null : Object.freeze({ data: made.kind === 'json' ? JSON.parse(made.body as string) : new Uint8Array(made.body as Uint8Array), label: made.label, savedAt: new Date(made.at).toISOString(), from: 'cloud', version: made.format }));
      return true;
    }
    return false;
  }
  /** Give the running game another save, or start it again so that it loads one. */
  private hand(save: LoadedSave | null) {
    if (!this.replaced.size) { this.replacing ??= 'moved'; void this.all.reload(this.synced && !this.played); return; }
    this.replacing = null;
    for (const listener of this.replaced) { try { listener(save); } catch { /* a game's callback cannot break its saves */ } }
  }

  // ---- Going on from the newest ------------------------------------------------------------------

  /** Another save is in front of the one here, or another page was playing: go on from the newest, whichever
   *  that is. What this page had and is not that is in the history. */
  private async newest(): Promise<void> {
    clearTimeout(this.retry);
    if (this.owner === undefined) return;
    while (this.loading || this.busy) await (this.loading ?? this.busy);
    this.work((async () => {
      const who = this.all.link.who(), { epoch } = this;
      // Said as somebody who is back and not as one playing: another page may be the one they are at.
      const cloud = await this.all.fetch(who, this.name, this.base, false, unheard({ id: this.id, after: this.after }));
      if (epoch !== this.epoch || (this.hold !== 'moved' && this.hold !== 'behind')) return;
      const { hold } = this;
      if (!cloud.ok) {
        this.refuse(cloud, who, -1);
        if (this.hold === hold) this.again();
        return;
      }
      // One of its own was taken after all, and this page never heard: it is on that one.
      if (cloud.from !== null) { this.base = cloud.from; this.baseSha = this.merges = null; }
      // The line this page is on already.
      if (cloud.save && cloud.save.rev === this.base) {
        this.hold = null; this.both = null; this.merged = 0; this.head = cloud.save; this.refusal = null;
        /* Refused for the page playing elsewhere, which has saved nothing since. So this is the newest there
           is, and saying "saved" would leave it in the history with the older one in front. */
        if (this.line) { this.line.pending = true; this.takeover = true; this.id = newId(); this.tried = null; this.store(); }
        this.sentAt = -Infinity; this.show(this.state()); return;
      }
      // Once more when the game saved in the very moment that took.
      for (let was; was !== this.line;) { was = this.line; if (!await this.aside(who)) { if (epoch === this.epoch) this.again(); return; } }
      this.hold = null; this.both = null; this.merged = 0; this.head = cloud.save; this.refusal = null;
      this.replacing = 'moved'; this.line = null; this.epoch++; this.synced = true;
      await this.replaceWith(cloud, who).finally(() => { this.synced = false; });
      void this.all.sendAside(who);
    })());
  }
  private retry: ReturnType<typeof setTimeout> | undefined;
  private again() { clearTimeout(this.retry); this.retry = setTimeout(() => void this.newest(), Math.max(this.waitUntil - Date.now(), __SAVES_CONFIG__.uploadEveryMs)); }
  /**
   * Another save is about to take this one's place. The refused upload is in the history. What the game has saved
   * since is only here, so it is put aside in this browser and goes to the history once the swap is done
   * (`sendAside`). Nothing is waited for but this browser: the game goes on playing meanwhile, and what it saves
   * in that moment is put aside as well. False when it is in neither place, or somebody else is playing now, and
   * then nothing may take its place.
   */
  private async aside(who: Who): Promise<boolean> {
    const { epoch } = this, writer = newId();
    for (;;) {
      const { line } = this;
      if (!line?.pending || this.stored === line.n) return true;
      const copy: Copy = { ...this.copy(line), merges: null, id: newId(), after: [], writer, aside: true };
      let kept = await this.all.store.write(copy, line.body, this.all.link.leaving);
      if (epoch !== this.epoch) return false;
      if (!kept) {
        const answer = await this.all.put(who, copy, line.body, false, false);
        if (epoch !== this.epoch) return false;
        kept = answer.ok || answer.error === 'conflict' || answer.error === 'moved';
        if (!kept && !answer.ok) this.waitUntil = Date.now() + delay(this.failures++, answer.retryMs);
      }
      if (!kept || this.line === line) return kept;
    }
  }
  /** Whether this page has nothing of its own to add: every state it was given is on OpenGame. */
  private settled(): boolean {
    return this.owner !== undefined && this.owner === this.all.link.who().id && !this.line?.pending && !this.both && this.hold === null && !this.busy && !this.loading && !this.replacing;
  }
  /**
   * They are back at this page, or have only now pressed Play in it, and may have played somewhere else
   * in between. With nothing here that is not already on OpenGame there is nothing to lose, so the game
   * is simply given the newer save, as it would be had they reloaded. Left alone it would be found out at
   * the next save, by which time there are two. Asking stops no other page: this one takes over with its next save.
   * True when nobody answered.
   */
  async catchUp(played = false): Promise<unknown> {
    if (this.loading) { this.pressed ||= played; return; }
    const { base, epoch } = this, who = this.all.link.who();
    if (!who.cloud || who.local) return;
    // Stopped for a page they have now left for this one.
    if (this.hold === 'moved') { void this.newest(); return; }
    // Something is waiting to go, and says it instead.
    if (!this.settled()) { if (this.line?.pending && this.hold === null) this.takeover = true; return; }
    // Until og-saves has heard that this is the page being played, the next upload has to say so.
    if (played) this.takeover = true;
    const cloud = await this.all.fetch(who, this.name, base, played);
    // One that says when to come back is not asked sooner: the next save or the next return finds out.
    if (!cloud.ok) return cloud.retryMs === null && cloud.status !== 429 && unanswered(cloud.status);
    if (played && base === this.base) this.takeover = false;
    // They have started playing here meanwhile, or somebody else has signed in.
    if (epoch !== this.epoch || base !== this.base || !this.settled() || cloud.fork || (cloud.save?.rev ?? null) === base) return;
    this.head = cloud.save; this.replacing = 'moved'; this.line = null; this.epoch++; this.synced = true;
    this.played = played;
    this.work(this.replaceWith(cloud, who).finally(() => {
      this.synced = this.played = false;
      // It was behind when it said that Play was pressed, and is not now.
      if (played && !this.replacing) void this.all.fetch(who, this.name, this.base, true);
    }));
  }
  private synced = false;
  /** What is being brought in is for somebody who pressed Play, and not only came back. */
  private played = false;
  /** Play was pressed while the load was still on its way. */
  private pressed = false;
  private async replaceWith(cloud: Cloud, who: Who) {
    const { save, body } = cloud, { epoch } = this;
    if (!save) { this.begin(null, null); this.hand(null); return; }
    const baseSha = await sha(body);
    if (epoch !== this.epoch) return;
    const opened = await this.open({ base: save.rev, baseSha, merges: null, id: newId(), pending: false, format: save.format, kind: save.kind, label: save.label, at: Date.parse(save.at) }, body, 'cloud', who, []);
    if (opened.ok) this.hand(opened.value); else this.replacing = null;
  }

  /** Another player, or another token for the same one. docs/cloud-saves.md, "Guest to account". */
  person(who: Who) {
    if (this.owner === undefined || this.invalid) return;
    if (who.id === null || (who.id === this.owner && !who.token && !who.local && this.offered())) { if (this.line?.pending) this.show(this.offered() ? 'waiting' : 'browser', 'session'); return; }
    if (this.owner === who.id) {
      if (this.hold === 'session' && this.rejected !== who.token) { this.hold = null; this.waitUntil = 0; this.failures = 0; }
      if (this.line && this.wroteAs !== who.key) this.store();
      if (!this.hold && !this.busy) this.show(this.state());
      this.pump(); return;
    }
    const linked = this.all.link.same(this.owner, who);
    this.epoch++; this.waitUntil = 0; this.failures = 0; this.both = null; this.refusal = null; this.owner = who.id;
    if (this.hold !== 'newer_format' && this.hold !== 'upgrade_failed') this.hold = null;
    // Theirs was making way for a newer one, which that left unfinished: they are given the newest under the new name.
    if (linked && !this.replacing) this.work(this.carry(who)); else void this.change();
  }

  /** The same person under another id. What they are playing goes on, and `base` is found again among
   *  the account's saves by what it holds, since its number was the guest's. */
  private async carry(who: Who): Promise<void> {
    const { epoch } = this;
    // What nobody heard about goes to the account with the rest of the guest's, under the same ids.
    if (this.tried !== null) this.after = unheard({ id: this.id, after: this.after }).slice(0, 7);
    this.id = newId(); this.tried = null; this.merges = null; this.base = null; this.adrift = false;
    this.store();
    if (!who.cloud) { this.adrift = this.offered(); this.show(this.state()); return; }
    const cloud = await this.all.fetch(who, this.name, undefined, false, this.after), headSha = cloud.ok ? await sha(cloud.body) : null;
    if (epoch !== this.epoch) return;
    if (!cloud.ok) { this.adrift = true; if (this.line) this.line.pending = true; this.refuse(cloud, who, -1); return; }
    // Nothing was saved here yet, so there is nothing to lose by giving them what they have.
    if (!this.line) { if (cloud.save) await this.replaceWith(cloud, who); return; }
    this.head = cloud.save; this.refusal = null; this.failures = 0;
    const { line } = this, mine = await sha(line.body);
    const made = (hash: string | null) => hash !== null && (hash === this.baseSha || hash === mine);
    let on = cloud.save && made(headSha) ? { rev: cloud.save.rev, hash: headSha } : null;
    if (cloud.save && cloud.fork && !on && this.joins) {
      const fork = await this.all.fork(who, this.name, cloud.fork), hash = fork && await sha(fork.body);
      if (hash && made(hash)) { on = { rev: cloud.fork.rev, hash }; this.both = { head: cloud.save, fork: cloud.fork }; }
    }
    if (epoch !== this.epoch) return;
    if (!on && cloud.save && cloud.from !== null) {
      on = { rev: cloud.from, hash: null };
      if (cloud.fork?.rev === on.rev && this.joins) this.both = { head: cloud.save, fork: cloud.fork };
    }
    this.base = on?.rev ?? null; this.baseSha = on?.hash ?? null;
    // With no save of theirs that it was made from, it goes up as what it is: another line of play.
    if (!on?.hash) this.line!.pending = true; else if (on.hash === mine && this.line === line) line.pending = false;
    this.store();
    if (this.both && this.replaced.size && !(this.merged++ < 2 && await this.mergeHere(who)) && epoch === this.epoch) { this.apart = true; this.hold = 'behind'; void this.newest(); return; }
    if (epoch === this.epoch) this.show(this.state());
  }
  /** Somebody else. What was here stays under the name of who made it, and the game is given theirs. */
  private async change(): Promise<void> {
    this.replacing = 'session_changed'; this.wroteAs = null; this.line = null; this.merged = 0; this.hold = null;
    this.begin(null, null);
    const loaded = await this.load();
    this.hand(loaded.ok ? loaded.value : null);
  }

  private show(state: SaveState, reason: string | null = this.synced && state === 'saved' ? 'synced' : null) {
    this.current = Object.freeze({ state, slot: this.name, label: this.line?.label ?? null, at: this.line ? new Date(this.line.at).toISOString() : null, reason });
    for (const listener of this.watchers) { try { listener(this.current); } catch { /* a game's callback cannot break its saves */ } }
  }
}

/** Every slot of the game that is running, and the requests they share. */
class SaveBook implements Saves {
  readonly writer = newId();
  /** How far the server's clock is ahead of this one, learned from each save it accepts, so that a
   *  save made here can be told to be older than one deleted there. */
  skew = 0;
  readonly link = new Link({
    person: () => { const who = this.link.who(); for (const slot of this.slots.values()) slot.person(who); this.stats.person(); },
    leave: () => { for (const slot of this.slots.values()) slot.pump(true); this.stats.leave(); },
    back: () => { for (const slot of this.slots.values()) slot.pump(true); void this.sendAside(this.link.who()); this.stats.back(); },
    returned: played => { void this.look(played); },
  });
  private looking: ReturnType<typeof setTimeout> | undefined;
  /** Asks what is newest for somebody who is back. A computer that has just woken has no connection for a moment, so
   *  a question nobody answered is put again: after about one, two, four and eight seconds. */
  private async look(played: boolean, wait = 1000): Promise<void> {
    const missed = await Promise.all([this.stats.refresh(), ...[...this.slots.values()].map(slot => slot.catchUp(played))]);
    clearTimeout(this.looking);
    if (wait < 9000 && missed.includes(true)) this.looking = setTimeout(() => void this.look(played, 2 * wait), delay(0, wait));
  }
  readonly store = new SaveStore(() => this.link.win, () => this.link.scope());
  readonly stats = new StatBook(this.link, () => [...this.slots.values()].some(slot => slot.carries()));
  private readonly slots = new Map<string, Slot>();

  readonly slot = <T>(name: string, options?: SlotOptions<T>): SaveSlot<T> => {
    let slot = this.slots.get(name);
    if (!slot) {
      slot = new Slot(name, this, validSlot(name, __SAVES_CONFIG__) ? null : fail('invalid_slot', `A slot is up to ${__SAVES_CONFIG__.slotCharsMax} lower case letters, digits, - and _, and does not begin with og-.`));
      if (!slot.invalid) this.slots.set(name, slot);
    }
    if (options) {
      const { version } = options;
      if (version !== undefined && (!Number.isSafeInteger(version) || version < 1 || version > __SAVES_CONFIG__.formatMax)) return new Slot(name, this, fail('invalid_slot', 'version is a whole number from 1.')) as SaveSlot<any>;
      Object.assign(slot.options, options);
    }
    return slot as SaveSlot<any>;
  };

  readonly list = async (): Promise<Result<readonly SaveInfo[]>> => {
    try {
      await this.link.ready();
      const who = this.link.who(), found = new Map<string, SaveInfo & { empty: boolean }>();
      const reply = who.cloud ? await this.link.call(who, 'GET', '/v1/saves') : null;
      if (this.link.who().id !== who.id) return fail('session_changed');
      const slots = reply?.status === 200 ? record(json(reply.bytes)).slots : null;
      for (const save of Array.isArray(slots) ? slots.map(readMeta) : []) if (save) found.set(save.slot, { slot: save.slot, label: save.label, savedAt: save.at, bytes: save.bytes, device: save.device, from: 'cloud', empty: save.kind === 'empty' });
      for (const copy of await this.store.list(who.keys)) {
        if (copy.aside) continue;
        const known = found.get(copy.slot);
        // Where the cloud answered, a copy here counts only for what it has not been sent.
        if (slots && !copy.pending || known && Date.parse(known.savedAt) >= copy.at) continue;
        found.set(copy.slot, { slot: copy.slot, label: copy.label, savedAt: new Date(copy.at).toISOString(), bytes: encoded(await this.store.body(copy) ?? '').length, device: null, from: 'browser', empty: copy.kind === 'empty' });
      }
      if (!found.size && reply && !slots) return fail(reply.status ? 'unavailable' : 'network');
      const saved = [...found.values()].filter(save => !save.empty && validSlot(save.slot, __SAVES_CONFIG__)).sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
      return { ok: true, value: Object.freeze(saved.map(({ empty: _empty, ...save }) => Object.freeze(save))) };
    } catch { return fail('invalid_response'); }
  };

  /** Once this browser has every slot, or the page would start without one of them. */
  /** `back` is a page started again under somebody who came back to it and has done nothing in it yet. */
  async reload(back = false) {
    await Promise.all([...this.slots.values()].map(slot => slot.written));
    try { if (back) this.link.win?.sessionStorage.setItem(BACK_KEY, String(Date.now())); } catch { /* it then counts as playing */ }
    try { this.link.win?.location.reload(); } catch { /* not a page that can */ }
  }
  /** Whether this is that page, so that starting it does not stop the one they are playing. Read once. */
  private restarted(): boolean {
    if (this.wasBack === undefined) {
      try { const store = this.link.win?.sessionStorage, at = Number(store?.getItem(BACK_KEY)); store?.removeItem(BACK_KEY); this.wasBack = Date.now() - at < BACK_MS ? Date.now() : 0; } catch { this.wasBack = 0; }
    }
    return Date.now() - this.wasBack < BACK_MS;
  }
  private wasBack: number | undefined;
  /** Whether this page may take over from the one that is playing, because its player is at this one now.
   *  Remembered over a reload, which is how a game without `onReplace` goes on from the newest. */
  stepsUp(slot: string): boolean {
    if (!this.link.touching()) return false;
    const key = `${STEP_KEY}:${slot}`, now = Date.now();
    let last = this.steppedAt.get(slot) ?? 0;
    try { last = Math.max(last, Number(this.link.win?.sessionStorage.getItem(key)) || 0); } catch { /* this page's own memory then */ }
    if (now - last < STEP_MS) return false;
    this.steppedAt.set(slot, now);
    try { this.link.win?.sessionStorage.setItem(key, String(now)); } catch { /* as above */ }
    return true;
  }
  private readonly steppedAt = new Map<string, number>();

  /** Send what was put aside to the history, one at a time, and let go of each that is there. */
  async sendAside(who: Who): Promise<void> {
    if (this.sendingAside || !who.cloud) return;
    this.sendingAside = true;
    try {
      const copies = (await this.store.list(who.keys)).filter(copy => copy.aside).sort((a, b) => b.at - a.at), refused = new Map<string, number>();
      for (const copy of copies) {
        const body = await this.store.body(copy), own = copy.player === who.key || copy.player === who.id;
        if (this.link.who().id !== who.id) return;
        const answer = body === null ? null : await this.put(who, { ...copy, base: own ? copy.base : null }, body, false, false);
        if (answer && !answer.ok && (answer.status === 401 || unanswered(answer.status))) return;
        // Refused for what it is, such as too large for the room they have left. The newest few stay in this browser.
        const held = answer && !answer.ok && answer.error !== 'conflict' && answer.error !== 'moved' ? (refused.get(copy.slot) ?? 0) + 1 : 0;
        if (held) refused.set(copy.slot, held);
        if (held === 0 || held > 3) void this.store.remove(copy.key);
      }
    } catch { /* they are asked about again on the next load */ } finally { this.sendingAside = false; }
  }
  private sendingAside = false;
  /** The cloud has a save from this page, so what earlier pages left that it already had can go. */
  async tidy(who: Who, slot: string) {
    if (this.tidied.has(slot)) return;
    this.tidied.add(slot);
    for (const copy of await this.store.list([who.key], slot)) if (!copy.pending && copy.writer !== this.writer) void this.store.remove(copy.key);
  }
  private readonly tidied = new Set<string>();

  // ---- The wire -----------------------------------------------------------------------------------

  /** `along` takes the stat changes that are waiting too: one request and not two. */
  async put(who: Who, copy: Copy, body: Body, takeover: boolean, joins: boolean, along = false): Promise<Answer> {
    const { id, base, merges, format, kind, label, after } = copy, data = encoded(body);
    // Not with a body past what the browser goes on sending for a page that closes: they would go down with it, and wait for it.
    const stats = along && this.link.outlives(data.length + __SAVES_CONFIG__.headerBytesMax) ? this.stats.ride(who) : null;
    const bytes = encodeSave({ id, base, ...(merges === null ? {} : { merges }), format, kind, ...(label === null ? {} : { label }), ...(takeover ? { takeover } : {}), ...(joins ? { joins } : {}), ...(after?.length ? { after } : {}), ...(stats ? { stats } : {}) }, data) as Uint8Array<ArrayBuffer>;
    const reply = await this.link.call(who, 'POST', `/v1/saves/${copy.slot}`, { bytes, type: SAVE_TYPE });
    const answer = record(json(reply.bytes));
    if (stats) this.stats.rode(who, stats, reply, answer);
    const save = readMeta(answer.save);
    return reply.status === 200 && save ? { ok: true, save, duplicate: answer.duplicate === true, unchanged: answer.unchanged === true, differs: answer.differs === true } : this.refused(reply, answer);
  }
  private refused(reply: Reply, answer = record(json(reply.bytes))): Refused {
    // A 200 that cannot be read is no answer: the same id is sent again.
    return { ok: false, error: text(answer.error) ?? 'invalid_response', reason: text(answer.reason) ?? undefined, status: reply.status === 200 ? 502 : reply.status, retryMs: reply.retryMs, head: readMeta(answer.head), fork: readMeta(answer.fork), differs: answer.differs === true };
  }
  private async read(who: Who, path: string, body: object): Promise<{ header: Record<string, unknown>; body: (save: Meta | null) => Body } | Refused> {
    const reply = await this.link.call(who, 'POST', path, { type: 'application/json', bytes: encoder.encode(JSON.stringify(body)) as Uint8Array<ArrayBuffer> });
    // Two saves are described in the answer to a load, and an SDK already published outlives today's fields.
    const read = reply.status === 200 ? decodeSave(reply.bytes, { headerBytesMax: 4 * __SAVES_CONFIG__.headerBytesMax }) : null;
    return read ? { header: read.header, body: save => (save?.kind === 'bytes' ? read.bytes.slice() : decoder.decode(read.bytes)) } : this.refused(reply);
  }
  /** `have` is a rev this page is on already, whose bytes are then not sent again. `played` is a press of
   *  Play, which makes this the page that is playing where merely being back at it does not. */
  async fetch(who: Who, slot: string, have?: number | null, played = false, after?: readonly string[]): Promise<Cloud | Refused> {
    const read = await this.read(who, `/v1/saves/${slot}/load`, { ...(have === undefined ? {} : { have }), ...(after?.length ? { after } : {}), ...(this.link.waiting() ? { waiting: true } : played ? { played: true } : have === undefined && this.restarted() ? { back: true } : {}) });
    if ('ok' in read) return read;
    const save = readMeta(read.header.save), erased = Date.parse(text(read.header.erasedAt) ?? '');
    if (!save && read.header.save) return { ok: false, error: 'invalid_response', status: 502, retryMs: null, head: null, fork: null };
    return { ok: true, from: Number(read.header.from) || null, save, fork: readMeta(read.header.fork), erasedAt: Number.isFinite(erased) ? erased : null, body: read.body(save) };
  }
  async fork(who: Who, slot: string, fork: Meta): Promise<Line | null> {
    const read = await this.read(who, `/v1/saves/${slot}/fork`, { rev: fork.rev });
    return 'ok' in read ? null : { ...fork, at: Date.parse(fork.at), body: read.body(fork), base: fork.rev, baseSha: null, merges: null, id: newId(), pending: false };
  }
}

type Installed = { saves: Saves; stats: Stats };
const made = () => { const book = new SaveBook(), { slot, list, stats } = book; return { saves: Object.freeze({ slot, list }), stats: Object.freeze({ add: stats.add, max: stats.max, min: stats.min, set: stats.set, get: stats.get, flush: stats.flush, onChange: stats.onChange }) }; };
/* One for the page. A game that bundles this beside the injected SDK gets the one already there, since
   two would be two writers of every slot. */
export const { saves, stats }: Installed = installed<Installed>('saves') ?? install('saves', made());
