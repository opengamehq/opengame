import { createHash, webcrypto } from 'node:crypto';
import { harness, limits } from './harness.mjs';

/**
 * A browser, a page and OpenGame's side of cloud saves, for saves.test.mjs and stats.test.mjs.
 *
 * `Server` keeps the service's rules for uploading, for a guest who signs in and for deleting, in the
 * order the service applies them, for as much as the SDK can meet. It is a second telling of them on
 * purpose: the service has tests of its own that hold it to those rules, and these hold the SDK to them. Nothing is ever dropped from `rows`, so a test can ask whether a save was lost.
 */
// By whole paths, as in build.mjs, so the public repository is not given the limits on abuse with them.
export const caps = {
  accountBytesMax: limits.platform.saves.accountBytesMax, keepaliveBytesMax: limits.platform.saves.keepaliveBytesMax,
  leaseSeconds: limits.platform.saves.leaseSeconds, saveBytesMax: limits.platform.saves.saveBytesMax, uploadEveryMs: limits.platform.saves.uploadEveryMs, uploadPlayingMs: limits.platform.saves.uploadPlayingMs,
  stats: { flushMs: limits.platform.saves.stats.flushMs, opsPerRequestMax: limits.platform.saves.stats.opsPerRequestMax },
};
const text = new TextEncoder(), untext = new TextDecoder();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const tokenFor = claims => `og1.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;

export class Server {
  players = new Map();
  /** Called before each request: return 'down' to never see it, 'lost' to act on it and lose the answer,
   *  or `{ status, body, headers }` to answer instead. */
  fault = () => null;
  requests = [];
  now = () => Date.now();
  declared = [];

  player(id) { if (!this.players.has(id)) this.players.set(id, { slots: new Map(), rows: [], stats: {}, batches: new Set(), claimed: null, erased: new Map(), rev: 0, adopted: false }); return this.players.get(id); }
  /** Every save kept for this player, newest last, as the game's own values. */
  kept(id, slot = 'main') { return this.player(id).rows.filter(row => row.slot === slot).map(value); }
  headOf(id, slot = 'main') { const held = this.player(id).slots.get(slot); return held ? value(this.row(id, held.head)) : undefined; }
  forkOf(id, slot = 'main') { const held = this.player(id).slots.get(slot); return held?.fork ? value(this.row(id, held.fork)) : undefined; }
  row(id, rev) { return this.player(id).rows.find(row => row.rev === rev); }
  meta(row, sid) { return { slot: row.slot, rev: row.rev, parent: row.parent, format: row.format, label: row.label, kind: row.kind, bytes: row.bytes.length, build: 'v1', device: 'Chrome on Mac', at: new Date(row.at).toISOString(), why: row.why, here: row.session === sid }; }

  async fetch(url, init) {
    const { pathname: path } = new URL(url), claims = JSON.parse(Buffer.from(init.headers.Authorization.split('.')[1], 'base64url'));
    const body = init.body ? new Uint8Array(init.body) : null, request = { path, method: init.method, claims, keepalive: init.keepalive === true, bytes: body };
    if (/^\/v1\/saves\/[^/]+$/.test(path)) { const end = body.indexOf(10); request.header = JSON.parse(untext.decode(body.subarray(0, end))); request.data = body.subarray(end + 1); }
    else if (body) request.json = JSON.parse(untext.decode(body));
    this.requests.push(request);
    const fault = await this.fault(request);
    if (fault === 'down') throw new TypeError('Failed to fetch');
    if (fault && fault !== 'lost') return reply(fault.status, fault.body, null, fault.headers);
    const answer = this.answer(request);
    if (fault === 'lost') throw new TypeError('Failed to fetch');
    return answer;
  }
  answer({ path, method, claims, header, data, json }) {
    const { aid, sid } = claims, me = this.player(aid);
    if (claims.gst && !me.adopted) this.adopt(aid, claims.gst);
    if (path === '/v1/saves') return reply(200, { slots: [...me.slots.values()].map(slot => this.meta(this.row(aid, slot.head), sid)), bytes: 0, bytesMax: caps.accountBytesMax, signedIn: claims.acc === true });
    if (path === '/v1/stats') return method === 'GET' ? reply(200, { stats: me.stats }) : this.stats(me, json);
    const [, name, action] = /^\/v1\/saves\/([^/]+)(?:\/(\w+))?$/.exec(path), slot = me.slots.get(name);
    if (action === 'load') {
      if (!slot) return reply(200, { save: null, fork: null, erasedAt: me.erased.get(name) ?? null }, new Uint8Array());
      const head = this.row(aid, slot.head), made = this.arrived(me, name, json.after ?? []), from = made ? { from: made.rev } : {};
      if (made && json.have !== undefined) json = { ...json, have: made.rev };
      if (!json.waiting) {
        const glance = !json.played && (json.have !== undefined || json.back), behind = json.have !== undefined && json.have !== head.rev;
        if (behind || (glance && slot.lease && slot.lease !== sid && slot.until > this.now())) slot.back = [...(slot.back ?? []).filter(page => page !== sid), sid].slice(-8);
        else Object.assign(slot, { lease: sid, until: this.now() + caps.leaseSeconds * 1000 }, glance ? {} : { back: null });
      }
      if (json.have === head.rev) return reply(200, { save: this.meta(head, sid), fork: slot.fork ? this.meta(this.row(aid, slot.fork), sid) : null, erasedAt: null, same: true, ...from }, new Uint8Array());
      return reply(200, { save: this.meta(head, sid), fork: slot.fork ? this.meta(this.row(aid, slot.fork), sid) : null, erasedAt: null, ...from }, head.bytes);
    }
    if (action === 'fork') return slot?.fork === json.rev ? reply(200, { save: this.meta(this.row(aid, json.rev), sid) }, this.row(aid, json.rev).bytes) : reply(404, { error: 'not_found' });
    const put = this.put(aid, sid, name, header, data);
    if (!header.stats) return put;
    const { status, body } = this.stats(me, header.stats);
    return reply(put.status, { ...put.body, stats: { status, ...body } });
  }
  /** The newest of these uploads that was taken, as the service finds it. */
  arrived(me, name, ids) {
    for (const [at, id] of ids.entries()) { const row = me.rows.findLast(each => each.slot === name && each.id === id && (!each.why || each.why === 'fork')); if (row) return { rev: row.rev, at }; }
    return null;
  }
  put(aid, sid, name, { id, base, merges = null, format, label = null, kind, takeover = false, joins = false, after = [] }, data) {
    const me = this.player(aid), slot = me.slots.get(name), now = this.now(), meta = row => this.meta(row, sid);
    if (me.claimed) return reply(409, { error: 'signed_in' });
    if (!slot && base !== null && me.erased.has(name)) return reply(409, { error: 'moved', head: null, reason: 'erased' });
    const made = this.arrived(me, name, after);
    if (made) { if (base === null || made.rev > base) { base = made.rev; merges = null; } after = after.slice(0, made.at); }
    const overtakes = () => { if (slot && after.length) slot.overtaken = [...after, ...(slot.overtaken ?? [])]; };
    const head = slot && this.row(aid, slot.head), fork = slot?.fork ? this.row(aid, slot.fork) : null;
    const seen = slot && me.rows.findLast(row => row.slot === name && row.id === id);
    const reason = from => (slot.restored && (from === null || from < slot.restored) ? 'restored' : 'playing');
    if (seen && !(hash(seen.bytes) !== hash(data) && ['moved', 'older'].includes(seen.why))) {
      const differs = hash(seen.bytes) !== hash(data) ? { differs: true } : {};
      if (seen.why === 'moved') return reply(409, { error: 'moved', head: meta(head), reason: reason(seen.parent) });
      if (seen.why === 'older') return reply(409, { error: 'conflict', head: meta(head), fork: null });
      if (seen.why === 'fork' && fork && !me.rows.some(row => row.rev === seen.parent && row.why === 'fork')) return reply(409, { error: 'conflict', head: meta(head), fork: meta(fork), ...differs });
      return reply(200, { ok: true, save: meta(seen), duplicate: true, unchanged: false, ...differs });
    }
    const elsewhere = slot?.lease && slot.lease !== sid && slot.until > now && !takeover && !(base === head.rev && (slot.back?.includes(sid) || made?.rev === head.rev && slot.lease === head.session));
    if (head && format < head.format) return reply(409, { error: 'newer_format', head: meta(head) });
    for (const line of [head, joins && fork]) if (line && merges === null && base === line.rev && hash(line.bytes) === hash(data) && line.format === format && line.kind === kind) { overtakes(); if (line === head && !elsewhere) Object.assign(slot, { lease: sid, until: now + caps.leaseSeconds * 1000 }); return reply(200, { ok: true, save: meta(line), duplicate: false, unchanged: true }); }
    const add = why => { const row = { slot: name, rev: ++me.rev, parent: base, format, label, kind, bytes: data.slice(), session: sid, at: now, why, id }; me.rows.push(row); return row; };
    const lease = { lease: sid, until: now + caps.leaseSeconds * 1000 }, ok = row => reply(200, { ok: true, save: meta(row), duplicate: false, unchanged: false });
    if (!slot) { const row = add(null); me.slots.set(name, { head: row.rev, fork: null, restored: null, overtaken: [...after], ...lease }); return ok(row); }
    if (slot.overtaken?.includes(id)) { add('older'); return reply(409, { error: 'conflict', head: meta(head), fork: null }); }
    const restored = slot.restored && base !== head.rev && (base === null || base < slot.restored);
    if (restored || (elsewhere && base !== null && base !== slot.fork)) { add('moved'); return reply(409, { error: 'moved', head: meta(head), reason: restored ? 'restored' : 'playing' }); }
    if (base === head.rev && (merges === null || merges === slot.fork)) { overtakes(); const row = add(null), settled = merges || !joins; if (settled && fork) fork.why = 'not_chosen'; Object.assign(slot, { head: row.rev, fork: settled ? null : slot.fork, ...lease }); return ok(row); }
    if (!joins) { add('older'); return reply(409, { error: 'conflict', head: meta(head), fork: null }); }
    overtakes();
    if (slot.fork && base === slot.fork && merges === null) { const row = add('fork'); slot.fork = row.rev; return ok(row); }
    if (fork) fork.why = 'not_chosen';
    const row = add('fork'); slot.fork = row.rev;
    return reply(409, { error: 'conflict', head: meta(head), fork: meta(row) });
  }
  stats(me, { id, ops }) {
    if (me.claimed) return reply(409, { error: 'signed_in' });
    for (const { stat, op } of ops) {
      const own = this.declared.find(each => each.key === stat);
      if (!own || own.op !== op) return reply(400, { error: 'invalid_stat', reason: `${stat} is not in this version's stats` });
      if (own.by === 'server') return reply(403, { error: 'server_only', reason: `${stat} is changed by the game's own server` });
    }
    const duplicate = me.batches.has(id), held = [];
    if (!duplicate) {
      me.batches.add(id);
      for (const { stat, op, value } of ops) {
        const own = this.declared.find(each => each.key === stat), was = me.stats[stat];
        const next = op === 'add' ? (was ?? 0) + value : op === 'max' ? Math.max(was ?? value, value) : op === 'min' ? Math.min(was ?? value, value) : value;
        me.stats[stat] = Math.min(next, own.max ?? Infinity); if (me.stats[stat] !== next) held.push(stat);
      }
    }
    return reply(200, { ok: true, stats: me.stats, held, duplicate });
  }
  /** On an account's first request, what this browser saved as a guest. New revs, as the Worker gives them. */
  adopt(account, guest) {
    const me = this.player(account), them = this.player(guest);
    me.adopted = true; them.claimed = account;
    // Counted on from the account's own, so a guest's number for a save is never the account's for it.
    const revs = new Map(); if (them.rows.length) me.rev += 100;
    for (const row of them.rows) { const rev = ++me.rev; revs.set(row.rev, rev); me.rows.push({ ...row, rev, parent: revs.get(row.parent) ?? null }); }
    for (const [name, slot] of them.slots) {
      const mine = me.slots.get(name), head = revs.get(slot.head);
      if (!mine) me.slots.set(name, { head, fork: slot.fork ? revs.get(slot.fork) : null, restored: null, lease: null, until: 0 });
      else if (hash(this.row(account, mine.head).bytes) !== hash(this.row(account, head).bytes)) { mine.fork = head; this.row(account, head).why = 'fork'; }
    }
    for (const [stat, value] of Object.entries(them.stats)) me.stats[stat] = (me.stats[stat] ?? 0) + value;
    for (const id of them.batches) me.batches.add(id);
    them.slots.clear(); them.rows = [];
  }
  restore(id, rev, slot = 'main') { const me = this.player(id), held = me.slots.get(slot), row = { ...this.row(id, rev), rev: ++me.rev, parent: rev, why: null, id: `restore:${me.rev}`, session: 'restore' }; me.rows.push(row); Object.assign(held, { head: row.rev, fork: null, restored: row.rev, lease: null, until: 0 }); }
  erase(id, slot = 'main') { const me = this.player(id); me.slots.delete(slot); me.rows = me.rows.filter(row => row.slot !== slot); me.erased.set(slot, new Date(this.now()).toISOString()); }
}
const value = row => (row.kind === 'json' ? JSON.parse(untext.decode(row.bytes)) : row.kind === 'empty' ? null : row.bytes);
function reply(status, body, bytes = null, headers = {}) {
  let whole = text.encode(JSON.stringify(body));
  if (bytes) whole = Buffer.concat([whole, Buffer.from('\n'), bytes]);
  const copy = new Uint8Array(whole);
  return { status, body, ok: status < 300, headers: { get: name => (name === 'content-length' ? String(copy.length) : headers[name] ?? null) }, arrayBuffer: async () => copy.buffer };
}

/** Enough of IndexedDB for two object stores with keys given from outside: what saves-store.ts uses. */
export function fakeIndexedDB() {
  const stores = new Map(), later = fn => void Promise.resolve().then(fn);
  const db = {
    createObjectStore: name => stores.set(name, new Map()), close() {},
    transaction() {
      const transaction = { objectStore: name => {
        const held = stores.get(name), ask = run => { const request = {}; later(() => { if (api.fail) { transaction.error = new Error('QuotaExceededError'); request.onerror?.(); transaction.onabort?.(); return; } request.result = run(); request.onsuccess?.(); }); return request; };
        return { put: (value, key) => { const copy = structuredClone(value); return ask(() => { held.set(key, copy); }); }, get: key => ask(() => structuredClone(held.get(key))), delete: key => ask(() => { held.delete(key); }),
          getAll: range => ask(() => [...held].filter(([key]) => key >= range.lower && key <= range.upper).map(([, each]) => structuredClone(each))) };
      }, commit() {} };
      setImmediate(() => transaction.oncomplete?.());
      return transaction;
    },
  };
  const api = { fail: false, stores, opens: true, open() { const request = { result: db }; if (api.opens) later(() => { if (!stores.size) request.onupgradeneeded?.(); request.onsuccess?.(); }); return request; } };
  return api;
}

/** One person's browser: what is stored in it outlives each page. */
export class Browser {
  storage = new Map();
  indexedDB = fakeIndexedDB();
}

const pages = new WeakMap();
export const turn = async (times = 12) => { for (let i = 0; i < times; i++) await new Promise(resolve => setImmediate(resolve)); };
/** Let time pass in small steps, so what a timer starts can finish before the next one fires. */
export async function pass(page, ms = 0) {
  await turn();
  for (let left = ms; left > 0;) { const step = Math.min(left, 500); page.advance(step); left -= step; await turn(3); }
  await turn();
}

let sessions = 0;
/** Open the game. `who` is `{ id, account, guest }`. `offered: false` is a page without cloud saves. */
export async function open(server, browser, who = { id: 'guest-1' }, { offered = true, origin, embedded = true, beforeLoad, blocked = false, locks, start = true, held = false, console, tab = new Map() } = {}) {
  const reloads = { count: 0 };
  const h = harness({ full: true, embedded, ...(origin ? { origin } : {}), storage: browser.storage, locks, console, fetcher: (url, init) => server.fetch(url, init),
    beforeLoad: context => {
      context.indexedDB = context.window.indexedDB = browser.indexedDB;
      context.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
      context.crypto = { getRandomValues: array => webcrypto.getRandomValues(array), subtle: { digest: async (_name, bytes) => { const made = createHash('sha256').update(bytes).digest(); return new Uint8Array(made).buffer; } } };
      context.window.location.reload = () => { reloads.count++; };
      // One tab's own, which outlives the page in it: hand `page.tab` to the next to start it again.
      context.window.sessionStorage = { getItem: key => tab.get(key) ?? null, setItem: (key, value) => tab.set(key, value), removeItem: key => tab.delete(key) };
      if (blocked) Object.defineProperty(context.window, 'localStorage', { get() { throw new Error('SecurityError'); } });
      beforeLoad?.(context);
    } });
  if (server) server.now = () => h.context.Date.now();
  const sid = `session-${++sessions}`, capabilities = ['leaderboards', 'analytics', 'identity', ...(offered ? ['saves'] : [])];
  /* Every status any slot has told the game, in order: what a game would draw. */
  const heard = [], known = new Set(), slot = (name, options) => { const made = h.global.saves.slot(name, options); if (!known.has(made)) { known.add(made); made.onStatus(status => heard.push(plain(status))); } return made; };
  const page = Object.assign(h, { sid, saves: { ...h.global.saves, slot }, states: () => heard, stats: h.global.stats, reloads, tab,
    session(next, extra = {}) { h.send({ type: 'session', token: next ? tokenFor({ aid: next.id, sid, n: extra.rotated ?? 0, ...(next.account ? { acc: true } : {}), ...(next.guest ? { gst: next.guest } : {}) }) : null, capabilities,
      ...(next ? { player: { id: next.id, handle: null, ogNumber: null, signedIn: next.account === true } } : {}), ...extra }); },
    uploads: () => server.requests.filter(request => request.header && request.claims.sid === sid),
    hide() { h.win.document.visibilityState = 'hidden'; h.fire('visibilitychange'); h.fire('pagehide'); },
    show() { h.win.document.visibilityState = 'visible'; h.fire('visibilitychange'); h.fire('pageshow'); } });
  pages.set(page, who);
  if (start) { const ready = page.og.init(); if (embedded) page.session(who, held ? { held: true } : {}); await ready; await turn(); }
  return page;
}
/** Two results from the page's own realm, compared by value. */
export const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
