/**
 * Numbers a game keeps for each player: XP, a best wave, coins earned (docs/cloud-saves.md,
 * "Stats"). They are declared in opengame.json and the server applies each change, so two tabs that
 * both add add up, which two copies of one save cannot.
 *
 * A CHANGE IS COUNTED ONCE. Changes wait `flushMs` or more (`Link.due`) and go as a batch with an id, with
 * a save that is going anyway when there is one (`ride`). A batch is frozen
 * as it is first sent: sent again after a lost answer it is the same batch, and what the game does in
 * the meantime goes into the next. Until its answer comes it is in localStorage, so a tab that closed
 * leaves it for the next visit.
 *
 * WHOSE QUEUE. Each page has its own, and a page takes over one whose page has gone. It must not
 * take one still in use: the batch both hold would be counted once and what was added to one of
 * them after would be lost. A page holds a Web Lock named after its queue for as long as it lives,
 * and a queue whose lock can be had belongs to nobody.
 */
import { applyStat, mergeStat, parseStats, type StatDeclaration } from '@opengame/shared/saves';
import type { Result } from './index.js';
import { delay, fail, json, newId, record, unanswered, type Link, type Reply, type Who } from './saves-link.js';
import { LAST, SINCE, STATS, boardPath, since, statPath } from './stat-key.js';

declare const __SAVES_CONFIG__: { leaseSeconds: number; uploadEveryMs: number; headerBytesMax: number; stats: { countMax: number; keyCharsMax: number; labelCharsMax: number; opsPerRequestMax: number; flushMs: number } };

/** This player's stats by key. A stat without a value is missing. */
export type StatValues = Readonly<Record<string, number>>;
/** `held` names the stats a bound in opengame.json changed, such as XP already at its `max`. */
export type StatsFlushed = Readonly<{ stats: StatValues; held: readonly string[] }>;
/** Changes return at once and never throw. The SDK groups them and sends them about every 30 seconds
 * during play, and right after a pause. The browser keeps them until OpenGame answers. Use the call that matches the stat's `op` in opengame.json. */
export interface Stats {
  /** Add to a stat declared `"op": "add"`. */
  add(key: string, amount: number): Result;
  /** Keep the higher of this and what they have. */
  max(key: string, value: number): Result;
  /** Keep the lower. */
  min(key: string, value: number): Result;
  /** Replace the value. */
  set(key: string, value: number): Result;
  /** Read them all, with every change made so far counted in. */
  get(): Promise<Result<StatValues>>;
  /** Send what is waiting now. */
  flush(): Promise<Result<StatsFlushed>>;
  /** Calls the listener once they are read, and again whenever they change: here, on another device, or
   * because your server changed one. Changes you make together are told together. Nothing has to ask for them. Returns an unsubscribe function. */
  onChange(listener: (stats: StatValues) => void): () => void;
}

// Written out, because the declarations this is built into may name no workspace package.
type Op = 'add' | 'max' | 'min' | 'set';
type Change = { stat: string; op: Op; value: number };
type Batch = { id: string; ops: Change[] };
type Queue = { at: number; batches: Batch[]; open: Change[] };
/** What a save's own fields may take of the line in front of it. */
const SAVE_FIELDS = 2048;

const joined = (op: Op, was: number, next: number) => {
  if (op !== 'add') return op === 'max' ? Math.max(was, next) : op === 'min' ? Math.min(was, next) : next;
  return Number.isFinite(was + next) ? was + next : was;
};
/** How often one stat may go up and down in one batch and each still be told apart. */
const TURNS = 16;
/** The last of one stat's changes and this one, as one change. Up and then down stay two: a stat may have a bound
 *  that this page does not know, and 8 of 10, plus 5, minus 3 is 7 and not 10. */
function append(ops: Change[], change: Change) {
  const all = ops.filter(each => each.stat === change.stat && each.op === change.op), last = all.at(-1);
  const same = last && (change.op !== 'add' || last.value < 0 === change.value < 0 || all.length >= TURNS) ? last : undefined;
  if (same) same.value = joined(change.op, same.value, change.value); else ops.push({ ...change });
}
const isChange = (value: unknown): value is Change => { const { stat, op, value: number } = record(value); return typeof stat === 'string' && typeof op === 'string' && Number.isFinite(number); };
function readQueue(raw: string | null): Queue | null {
  const { at, batches, open } = record((() => { try { return JSON.parse(raw!); } catch { return null; } })());
  if (typeof at !== 'number' || !Array.isArray(batches) || !Array.isArray(open)) return null;
  return { at, open: open.filter(isChange), batches: batches.filter(batch => typeof batch?.id === 'string' && Array.isArray(batch.ops) && batch.ops.every(isChange)) };
}

export class StatBook implements Stats {
  private owner: Who | null = null;
  private queue: Queue = { at: 0, batches: [], open: [] };
  /** What the cloud said last, or in the local mock the values themselves. */
  private values: Record<string, number> = {};
  private known = false;
  private held = new Set<string>();
  private readonly refused = new Map<string, { ok: false; error: string; reason?: string }>();
  private declared: Map<string, StatDeclaration> | null = null;
  private readonly writer = newId();
  private readonly sending = new Set<string>();
  private running: Promise<Result> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private waitUntil = 0;
  private limited = false;
  private rejected: string | null = null;
  private locked = false;
  private unnamed = false;
  /** `carried` sends a save that is waiting, with these, and says whether there was one. */
  constructor(private readonly link: Link, private readonly carried: () => boolean) {}

  private readonly watchers = new Set<(stats: StatValues) => void>();
  private seen: string | null = null;
  readonly onChange = (listener: (stats: StatValues) => void) => {
    const own = (stats: StatValues) => listener(stats);
    this.watchers.add(own);
    if (this.seen !== null) this.call(own, this.view()); else void this.get();
    return () => { this.watchers.delete(own); };
  };
  private call(listener: (stats: StatValues) => void, stats: StatValues) { try { listener(stats); } catch { /* a game's callback cannot break its stats */ } }
  /** Tells whoever asked, when what they would read is not what they were last told. Once the game's own
   *  code has finished: a coin, its XP and a level are three calls, and none of them alone is what it has. */
  private tellAll() { if (this.telling) return; this.telling = true; void Promise.resolve().then(() => { this.telling = false; this.tell(); }); }
  private telling = false;
  private tell() {
    if (!this.watchers.size || (!this.known && !this.queue.batches.length && !this.queue.open.length)) return;
    const stats = this.view(), said = JSON.stringify(Object.entries(stats).sort());
    if (said === this.seen) return;
    this.seen = said;
    for (const listener of [...this.watchers]) this.call(listener, stats);
  }
  /** They are back at this page: what another device or the game's server did meanwhile. Only for a game
   *  that has used stats, and nothing is waiting to be sent, whose answer brings them anyway. */
  /** True when it was asked and nobody answered. */
  async refresh(): Promise<unknown> { if (this.owner && (this.known || this.watchers.size)) { this.missed = false; await this.get(); return this.missed; } }
  private missed = false;

  readonly add = (key: string, amount: number) => this.change(key, 'add', amount);
  readonly max = (key: string, value: number) => this.change(key, 'max', value);
  readonly min = (key: string, value: number) => this.change(key, 'min', value);
  readonly set = (key: string, value: number) => this.change(key, 'set', value);

  private change(stat: string, op: Op, value: number): Result {
    try {
      const caps = __SAVES_CONFIG__.stats;
      if (typeof stat !== 'string' || stat.length > caps.keyCharsMax || !/^[a-z][a-z0-9_]*$/.test(stat)) return fail('invalid_stat', 'Use a stat key declared in opengame.json.');
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail('invalid_stat', `${stat} takes a finite number.`);
      const no = this.refused.get(stat + op) ?? this.check(stat, op);
      if (no) return no;
      this.begin();
      append(this.queue.open, { stat, op, value });
      this.keep(); this.tellAll();
      if (this.link.leaving) this.leave(); else this.later();
      return { ok: true, value: undefined };
    } catch { return fail('invalid_stat', 'The change could not be read.'); }
  }
  /** Against this machine's opengame.json. Hosted, the running version's own is the server's to read. */
  private check(stat: string, op: Op): { ok: false; error: string; reason?: string } | null {
    if (!this.declared) return null;
    const own = this.declared.get(stat);
    const no = !own ? fail('invalid_stat', `${stat} is not in the stats of opengame.json.`) : own.by === 'server' ? fail('server_only', `${stat} is changed by your game's own server ("by": "server").`)
      : own.op !== op ? fail('invalid_stat', `${stat} is declared with "op": "${own.op}", so call stats.${own.op}().`) : null;
    if (no) { this.refused.set(stat + op, no); this.link.tell(`stat:${stat}${op}`, no.reason!); }
    return no;
  }

  readonly get = async (): Promise<Result<StatValues>> => {
    await this.start();
    const sent = await this.flush(), who = this.link.who();
    if (who.cloud && !who.local && !(sent.ok && this.fresh)) {
      const reply = await this.link.call(who, 'GET', '/v1/stats');
      if (this.owner?.id !== who.id) return fail('session_changed');
      if (reply.status === 200) this.learn(record(json(reply.bytes)).stats);
      else if ((this.missed = reply.retryMs === null && reply.status !== 429 && unanswered(reply.status), !this.known)) return fail(reply.status ? 'unavailable' : 'network');
    } else if (!sent.ok && !this.known) return sent;
    return { ok: true, value: this.view() };
  };
  readonly flush = async (): Promise<Result<StatsFlushed>> => {
    await this.start();
    this.fresh = false;
    const sent = await this.run(true);
    return sent.ok ? { ok: true, value: Object.freeze({ stats: this.view(), held: Object.freeze([...this.held]) }) } : sent;
  };
  /** Whether the flush that just ended brought the values back with it. */
  private fresh = false;

  /** What they have, with what is still waiting counted in. */
  private view(): StatValues {
    const values = { ...this.values };
    for (const { stat, op, value } of [...this.queue.batches.flatMap(batch => batch.ops), ...this.queue.open]) values[stat] = stat in values || op === 'add' ? joined(op, values[stat] ?? 0, value) : value;
    return Object.freeze(values);
  }
  private learn(stats: unknown, from?: string) {
    this.values = Object.fromEntries(Object.entries(record(stats)).filter((entry): entry is [string, number] => Number.isFinite(entry[1])));
    this.known = this.fresh = true;
    const path = this.path(this.owner!.key);
    this.stored = this.put(path + LAST, JSON.stringify(this.values));
    // For the mock's leaderboards that show a stat (leaderboards.ts, `stored`). Hosted, og-api has them.
    if (this.link.who().local) try { since(this.store()!, path, this.values, from); } catch { /* blocked, or not ours */ }
    this.tellAll();
  }

  // ---- This browser -----------------------------------------------------------------------------

  private path(player: string) { return statPath(this.link.scope(), player); }
  private store(): Storage | null { try { return this.link.win?.localStorage ?? null; } catch { return null; } }
  private read(key: string) { try { return this.store()?.getItem(key) ?? null; } catch { return null; } }
  private put(key: string, value: string | null) { try { if (value === null) this.store()!.removeItem(key); else this.store()!.setItem(key, value); return true; } catch { return false; /* full or blocked: it is still in memory */ } }
  /** What this browser remembers of a player's stats. */
  private last(player: string) { return record(json(new TextEncoder().encode(this.read(this.path(player) + LAST) ?? ''))) as Record<string, number>; }
  /** Whether what this page has is what it last put there, and not only in memory. */
  private stored = true;
  private keep() {
    if (!this.owner) return;
    this.queue.at = Date.now();
    this.put(`${this.path(this.owner.key)}/${this.writer}`, this.queue.batches.length || this.queue.open.length ? JSON.stringify(this.queue) : null);
  }

  private begin() {
    if (this.owner) return;
    void this.start();
    this.owner = this.link.who();
    this.values = this.last(this.owner.key);
    this.known = Object.keys(this.values).length > 0;
    if (!this.locked) { this.locked = true; try { void this.link.win?.navigator.locks?.request(STATS + this.writer, () => new Promise(() => {})).catch(() => {}); } catch { /* none here: age decides */ } }
  }
  private async start() { await this.link.ready(); await this.declarations(); this.begin(); this.takeOver(); }
  private async declarations() {
    if (this.declared || !this.link.who().local) return;
    const manifest = await this.link.manifest(), parsed = manifest.ok ? parseStats(record(manifest.value).stats, __SAVES_CONFIG__) : null;
    if (parsed && !parsed.ok) this.link.tell('stats', `the stats in opengame.json: ${parsed.reason}.`);
    this.declared = new Map(parsed?.ok ? parsed.stats.map(stat => [stat.key, stat]) : []);
  }
  /** The queues of pages that have gone, once for each player. */
  private takenFor: string | null = null;
  private takeOver() {
    if (this.takenFor === this.owner!.key) return;
    this.takenFor = this.owner!.key;
    const mine = this.owner!, locks = this.link.win?.navigator?.locks, names: string[] = [];
    try { for (let i = 0; i < this.store()!.length; i++) names.push(this.store()!.key(i)!); } catch { return; }
    for (const player of mine.keys) for (const name of names) {
      const path = `${this.path(player)}/`, writer = name.slice(path.length);
      if (!name.startsWith(path) || writer === LAST.slice(1) || writer === this.writer) continue;
      const take = () => {
        const queue = readQueue(this.read(name));
        if (this.owner?.id !== mine.id || !queue) return;
        this.put(name, null);
        // Left by somebody nobody named, so not to be counted for whoever is named next.
        if (mine.id === null) this.unnamed = true;
        this.queue.batches.push(...queue.batches);
        for (const change of queue.open) append(this.queue.open, change);
        this.keep(); this.plan(0);
      };
      if (locks) void locks.request(STATS + writer, { ifAvailable: true }, lock => { if (lock) take(); }).catch(() => {});
      else if (Date.now() - (readQueue(this.read(name))?.at ?? 0) > __SAVES_CONFIG__.leaseSeconds * 1000) take();
    }
  }

  // ---- Sending ----------------------------------------------------------------------------------

  private plan(ms: number) {
    if (this.timer !== undefined && ms > 0) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.start().then(() => this.run(false)); }, Math.max(ms, this.waitUntil - Date.now()));
  }
  private sentAt = -Infinity;
  /** Once they are due, which moves while somebody plays. */
  private later() {
    if (this.timer !== undefined) return;
    const { uploadEveryMs, stats: { flushMs } } = __SAVES_CONFIG__, left = () => Math.max(this.link.due(this.sentAt), this.waitUntil) - Date.now();
    const look = (ms: number) => { this.timer = setTimeout(() => {
      this.timer = undefined;
      const wait = left();
      if (wait > 0) look(Math.min(wait, uploadEveryMs)); else if (this.queue.open.length + this.queue.batches.length && !this.riding && !this.carried()) this.plan(0);
    }, ms); };
    look(Math.min(Math.max(left(), flushMs), uploadEveryMs));
  }

  /** The next batch, for a save that is being sent now, or null when there is none that may go with it. */
  ride(who: Who): Batch | null {
    if (this.owner?.id !== who.id || who.id === null || who.local || this.rejected === who.token || this.running || this.riding || this.waitUntil > Date.now()) return null;
    if (!this.queue.batches.length && this.queue.open.length) { this.freeze(); this.keep(); }
    const batch = this.queue.batches[0];
    if (!batch || this.sending.has(batch.id) || JSON.stringify(batch).length > __SAVES_CONFIG__.headerBytesMax - SAVE_FIELDS) return null;
    this.sending.add(batch.id); this.sentAt = Date.now();
    clearTimeout(this.timer); this.timer = undefined;
    this.riding = new Promise(done => { this.landed = done; });
    return batch;
  }
  private riding: Promise<void> | null = null;
  private landed = () => {};
  away() { return this.riding !== null; }
  /** The answer to the save it went with. The stats have one of their own in it, unless nobody got that far. */
  rode(who: Who, batch: Batch, reply: Reply, answer: Record<string, unknown>) {
    this.sending.delete(batch.id);
    const own = record(answer.stats), status = Number(own.status) || 0;
    if (status) this.heard(who, batch, { ...reply, status }, own);
    else if (unanswered(reply.status) || reply.status === 401 || answer.error === 'signed_in') this.heard(who, batch, reply, answer);
    this.riding = null; this.landed();
    // More than one save carries, or one the save was refused with: they go by themselves.
    if (this.owner && this.waitUntil <= Date.now()) { if (this.queue.batches.length) this.plan(0); else if (this.queue.open.length) this.later(); }
  }

  /** The next batch, frozen. A batch already sent keeps its place in front. */
  private freeze() {
    const { open, batches } = this.queue, most = __SAVES_CONFIG__.stats.opsPerRequestMax;
    while (open.length) batches.push({ id: newId(), ops: open.splice(0, most) });
  }
  private run(now: boolean): Promise<Result> {
    if (this.running) return this.running;
    const run = this.running = this.drain(now).finally(() => { if (this.running === run) this.running = null; });
    return run;
  }
  private async drain(now: boolean): Promise<Result> {
    this.held.clear();
    for (;;) {
      if (this.riding) await this.riding;
      const who = this.link.who();
      if (who.disposed) return fail('disposed');
      if (who.local) { this.apply(); return { ok: true, value: undefined }; }
      if (!this.queue.batches.length && !this.queue.open.length) return { ok: true, value: undefined };
      // Nowhere to send them, and this browser has them: they wait for a page that can.
      if (!who.cloud) return this.link.client.capabilities.includes('saves') ? fail('unavailable', 'session_unavailable') : { ok: true, value: undefined };
      if (this.owner?.id !== who.id || this.rejected === who.token) return fail('session_changed');
      if (!now && this.waitUntil > Date.now()) { this.plan(1); return fail('unavailable'); }
      if (!this.queue.batches.length) { this.freeze(); this.keep(); }
      const no = await this.send(who, this.queue.batches[0]!);
      if (no) return no;
    }
  }
  /** Null once this batch has been dealt with, one way or the other. */
  private async send(who: Who, batch: Batch): Promise<{ ok: false; error: string; reason?: string } | null> {
    this.sending.add(batch.id); this.sentAt = Date.now();
    const reply = await this.link.call(who, 'POST', '/v1/stats', { type: 'application/json', bytes: new TextEncoder().encode(JSON.stringify({ id: batch.id, ops: batch.ops })) as Uint8Array<ArrayBuffer> });
    this.sending.delete(batch.id);
    return this.heard(who, batch, reply, record(json(reply.bytes)));
  }
  private heard(who: Who, batch: Batch, reply: Pick<Reply, 'status' | 'retryMs'>, body: Record<string, unknown>): { ok: false; error: string; reason?: string } | null {
    const { batches } = this.queue, at = batches.indexOf(batch), error = String(body.error ?? 'unavailable'), reason = typeof body.reason === 'string' ? body.reason : undefined;
    // Answered for somebody who has since left, or by the copy of this request sent as the page hid.
    if (this.owner?.id !== who.id || at < 0) return this.owner?.id === who.id ? null : fail('session_changed');
    if (reply.status === 200) {
      batches.splice(at, 1); this.failures = 0; this.waitUntil = 0;
      this.learn(body.stats);
      if (Array.isArray(body.held)) for (const key of body.held) this.held.add(String(key));
      this.keep();
      return null;
    }
    if (reply.status === 400 || (reply.status === 403 && error === 'server_only')) {
      /* One wrong stat refuses the batch it is in, and nothing in it was counted. Halved, with new
         ids, until the wrong one is alone, so the others are not lost with it. */
      if (batch.ops.length > 1) { const half = batch.ops.length >> 1; batches.splice(at, 1, { id: newId(), ops: batch.ops.slice(0, half) }, { id: newId(), ops: batch.ops.slice(half) }); }
      else { batches.splice(at, 1); this.refused.set(batch.ops[0]!.stat + batch.ops[0]!.op, fail(error, reason)); }
      this.keep();
      return null;
    }
    if (reply.status === 401 || error === 'signed_in') { this.rejected = who.token; return fail('session_changed'); }
    const wait = delay(this.failures++, reply.retryMs);
    this.waitUntil = Date.now() + wait; this.limited = reply.status === 429 || reply.retryMs !== null;
    this.plan(wait);
    return reply.status ? fail(reply.status === 429 ? 'rate_limited' : 'unavailable', reason) : fail('network');
  }
  /** The local mock, which is one browser and has no server to ask: this browser is the server. So what another
   *  tab changed is in it already, and what this page has goes on top. */
  private apply() {
    if (this.stored) this.values = this.last(this.owner!.key);
    this.known = true;
    // Where a player with no value yet begins, as og-api's seedsFor has it. Kept at once, so a board of the stat says what stats.get() did.
    let begun = false;
    for (const { key, startFrom, min, max } of this.declared!.values()) if (startFrom && !(key in this.values)) {
      const { state, entry } = record(json(new TextEncoder().encode(this.read(boardPath(this.link.win!.location.href, startFrom)) ?? ''))), { score } = record(entry);
      if (state === 'ok' && Number.isFinite(score)) { this.values[key] = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, score as number)); begun = true; }
    }
    if (!this.queue.batches.length && !this.queue.open.length) { if (begun) this.learn(this.values); else this.tellAll(); return; }
    this.freeze();
    for (const { stat, op, value } of this.queue.batches.splice(0).flatMap(batch => batch.ops)) {
      if (this.check(stat, op)) continue;
      const next = applyStat(this.declared!.get(stat)!, this.values[stat], value);
      if (next.held) { this.held.add(stat); this.link.tell(`held:${stat}`, `${stat} was held at a bound in opengame.json.`); }
      this.values[stat] = next.value;
    }
    this.keep();
    this.learn(this.values);
  }

  /** The page is going: everything at once, each batch under its own id, with nothing waited for. */
  leave() {
    const who = this.link.who();
    // There is no next visit to leave them for: this one's numbers are what the boards of the next one show.
    if (who.local && this.owner?.id === who.id && this.declared) this.apply();
    if (!this.owner || !who.cloud || who.local || this.owner.id !== who.id || this.rejected === who.token || (this.waitUntil > Date.now())) return;
    this.freeze(); this.keep();
    for (const batch of [...this.queue.batches]) if (!this.sending.has(batch.id)) void this.send(who, batch);
  }
  back() {
    // A delay of our own ends when the connection comes back. One we were asked for does not.
    if (!this.limited) this.waitUntil = 0;
    if (this.owner && (this.queue.batches.length || this.queue.open.length)) this.plan(0);
  }
  /** Another player, or another token for the same one. */
  person() {
    const who = this.link.who(), was = this.owner;
    if (!was || who.id === null) return;
    if (was.id === who.id) { if (was.key !== who.key) this.keepAs(who); this.back(); return; }
    this.running = null; this.failures = 0; this.waitUntil = 0;
    if (this.link.same(was.id, who) && !this.unnamed) {
      // In the mock, with what another tab of theirs has added since.
      const guest = who.local && this.stored ? this.last(was.key) : this.values;
      this.keepAs(who);
      this.values = this.last(who.key);
      // The cloud brings a guest's stats to their account itself. In the mock there is only this browser.
      if (who.local) {
        for (const [stat, value] of Object.entries(guest)) this.values[stat] = mergeStat(this.declared?.get(stat)?.op, this.values[stat], value)!;
        this.learn(this.values, this.path(was.key));
        for (const each of [LAST, SINCE]) this.put(this.path(was.key) + each, null);
      }
      this.takeOver();
      this.back(); this.theirs();
      return;
    }
    // Somebody else's changes stay here under their name, for their next visit.
    this.queue = { at: 0, batches: [], open: [] };
    this.owner = null; this.values = {}; this.refused.clear(); this.unnamed = false;
    this.begin(); this.takeOver(); this.theirs();
  }
  /** Whose numbers a game shows has changed. What this browser remembers of them now, and what they are when that has come. */
  private theirs() { this.tellAll(); void this.refresh(); }
  private keepAs(who: Who) {
    const old = `${this.path(this.owner!.key)}/${this.writer}`;
    this.owner = who; this.keep();
    if (old !== `${this.path(who.key)}/${this.writer}`) this.put(old, null);
  }
}
