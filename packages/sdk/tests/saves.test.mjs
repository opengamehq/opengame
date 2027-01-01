import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { limits } from './harness.mjs';
import { Browser, Server, caps, open, pass, plain, turn } from './saves-world.mjs';

/**
 * Cloud saves from the game's side (docs/cloud-saves.md). The server here keeps the contract's rules
 * and never forgets a save, so a test asks two things: what the game was told, and whether anything a
 * player did is missing from `kept`.
 */
const guest = { id: 'guest-1' }, account = { id: 'account-1', account: true, guest: 'guest-1' };
const loaded = async slot => { const result = plain(await slot.load()); assert.equal(result.ok, true, JSON.stringify(result)); return result.value; };
const gap = caps.uploadPlayingMs;
/** Everything the browser still holds that the cloud has not been sent, as the game's own values. */
const unsent = browser => [...browser.storage].filter(([key]) => key.startsWith('og:saves:1:')).map(([, raw]) => { const at = raw.indexOf('\n'); return { ...JSON.parse(raw.slice(0, at)), data: raw.slice(at + 1) }; }).filter(copy => copy.pending).map(copy => JSON.parse(copy.data || 'null'));

// ---- The ordinary day -------------------------------------------------------------------------------

test('a save made on one device is there on the next, with its label', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main');
  assert.equal(await loaded(slot), null);
  assert.deepEqual(plain(slot.save({ level: 3 }, { label: 'World 3, 41 stars' })), { ok: true });
  assert.deepEqual(plain(await slot.flush()), { ok: true });
  assert.equal(slot.status.state, 'saved');
  const phone = await open(server, new Browser(), account), there = await loaded(phone.saves.slot('main'));
  assert.deepEqual({ data: there.data, label: there.label, from: there.from, version: there.version }, { data: { level: 3 }, label: 'World 3, 41 stars', from: 'cloud', version: 1 });
  assert.ok(Date.parse(there.savedAt) > 0);
});

test('save() has written to this browser before it returns, and changing the object afterwards changes nothing', async () => {
  const browser = new Browser(), server = new Server(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot);
  const state = { coins: 5 };
  slot.save(state); state.coins = 9;
  assert.deepEqual(unsent(browser), [{ coins: 5 }], 'nothing was awaited');
  await slot.flush();
  assert.deepEqual(server.headOf('guest-1'), { coins: 5 });
});

test('a save a frame is one upload each half minute, always the newest, never two at once', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot);
  let going = 0, most = 0;
  server.fault = async () => { most = Math.max(most, ++going); await turn(2); going--; return null; };
  for (let i = 1; i <= 600; i++) { page.fire('pointermove'); slot.save({ tick: i }); await pass(page, 200); }
  const sent = page.uploads();
  assert.ok(sent.length <= 600 * 200 / gap + 1, `${sent.length} uploads in two minutes`);
  assert.ok(sent.length >= 4);
  assert.equal(most, 1);
  await slot.flush();
  assert.deepEqual(server.headOf('guest-1'), { tick: 600 });
  const bases = page.uploads().map(({ header }) => header.base);
  assert.equal(new Set(bases).size, bases.length, 'each was made from the one before');
});

test('while they play an upload waits for the next, and the moment they pause, leave or come to a quiet spell it goes', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main'), sent = () => page.uploads().length;
  const play = async (ms, each = () => {}) => { for (let left = ms; left > 0; left -= 500) { page.fire('pointermove'); each(); await pass(page, 500); } };
  await loaded(slot); await play(20_000);
  slot.save({ level: 1 }); await play(1000); assert.equal(sent(), 1, 'the first after a quiet spell goes at once');
  slot.save({ level: 2 }); await play(15_000); assert.equal(sent(), 1, 'still playing, so it waits');
  await pass(page, 4000); assert.equal(sent(), 1); await pass(page, 1500); assert.equal(sent(), 2, 'they have paused'); assert.deepEqual(server.headOf('guest-1'), { level: 2 });
  let n = 2; await pass(page, 60_000); const before = sent(); for (let i = 0; i < 120; i++) { slot.save({ level: ++n }); await pass(page, 500); }
  assert.ok(sent() - before <= 3, `a game that goes on by itself sent ${sent() - before} in a minute`);
  await play(2000, () => slot.save({ level: ++n })); page.hide(); await turn(); assert.deepEqual(server.headOf('guest-1'), { level: n }, 'and hiding the page waits for nothing');
  page.show(); await play(1000); slot.save({ level: ++n }); await slot.flush(); assert.deepEqual(server.headOf('guest-1'), { level: n }, 'nor does flush()');
  const pad = { mapping: 'standard', buttons: [{ pressed: true }], axes: [0, 0, 0, 0] }; page.win.navigator.getGamepads = () => [pad];
  await pass(page, 31_000); const were = sent(); for (let i = 0; i < 120; i++) { slot.save({ level: ++n }); await pass(page, 500); }
  assert.ok(sent() - were <= 3, 'somebody holding a pad is playing');
});

test('what is waiting goes when the pointer or the focus leaves the game, which is before anything takes it away', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main'), sent = () => page.uploads().length;
  await loaded(slot); page.fire('pointermove'); slot.save({ level: 1 }); await pass(page, 500); assert.equal(sent(), 1);
  page.fire('pointermove'); slot.save({ level: 2 }); page.fire('mouseout', { relatedTarget: {} }); await turn(); assert.equal(sent(), 1, 'from one thing in the game to another');
  page.fire('mouseout', { relatedTarget: null }); await turn(); assert.deepEqual(server.headOf('guest-1'), { level: 2 });
  page.fire('pointermove'); slot.save({ level: 3 }); page.fire('mouseout', { relatedTarget: null }); await pass(page, 1000); assert.equal(sent(), 2, 'in and out again is not a request each time');
  await pass(page, 5000); page.fire('pointermove'); slot.save({ level: 4 }); page.fire('blur'); await turn(); assert.deepEqual(server.headOf('guest-1'), { level: 4 });
  // With one already on its way, the next goes the moment that has its answer.
  await pass(page, 60_000); let go; server.fault = () => new Promise(done => { go = () => done(null); }); page.fire('pointermove'); slot.save({ level: 5 }); await pass(page, 100);
  slot.save({ level: 6 }); page.fire('blur'); await turn(); server.fault = () => null; go(); await pass(page, 100); assert.deepEqual(server.headOf('guest-1'), { level: 6 });
});

test('saving what is already saved sends nothing', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot);
  slot.save({ level: 1 }); await slot.flush();
  const before = server.requests.length;
  for (let i = 0; i < 20; i++) { slot.save({ level: 1 }); await pass(page, 1000); }
  assert.equal(server.requests.length, before);
  // Nor on the next visit, for a game that saves what it just loaded.
  const again = await open(server, new Browser()), same = again.saves.slot('main');
  same.save((await loaded(same)).data);
  await pass(again, 2 * gap);
  assert.equal(again.uploads().length, 0);
});

test('bytes come back as bytes, from a view into a larger buffer or a whole one, and are copied at once', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main'), whole = new Uint8Array([9, 0, 10, 255, 13, 9]);
  await loaded(slot);
  slot.save(whole.subarray(1, 5)); whole.fill(7);
  await slot.flush();
  const there = (await open(server, new Browser())).saves.slot('main'), got = await there.load();
  assert.deepEqual([...got.value.data], [0, 10, 255, 13]);
  there.save(new Uint8Array([1, 2]).buffer); await there.flush();
  assert.deepEqual([...server.headOf('guest-1')], [1, 2]);
});

test('clear() empties the slot everywhere, and the save it had is still in the history', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot);
  slot.save({ level: 4 }); await slot.flush();
  assert.equal(slot.clear().ok, true); await slot.flush();
  assert.equal(await loaded((await open(server, new Browser())).saves.slot('main')), null);
  assert.deepEqual(server.kept('guest-1'), [{ level: 4 }, null]);
  assert.deepEqual(plain(await page.saves.list()).value, []);
  server.player('guest-1').slots.get('main').until = 0;
  slot.save({ level: 1 }); await slot.flush();
  assert.deepEqual(server.headOf('guest-1'), { level: 1 });
});

test('list() is every slot, newest first, with one that has not been sent yet in its place', async () => {
  const server = new Server(), page = await open(server, new Browser());
  for (const name of ['main', 'slot-2']) { const slot = page.saves.slot(name); await slot.load(); slot.save({ name }, { label: name }); await slot.flush(); await pass(page, 1000); }
  server.fault = ({ path }) => (path === '/v1/saves' ? null : 'down');
  page.saves.slot('main').save({ name: 'later' }, { label: 'later' }); await pass(page, 1000);
  const list = plain(await page.saves.list()).value;
  assert.deepEqual(list.map(({ slot, label, from }) => [slot, label, from]), [['main', 'later', 'browser'], ['slot-2', 'slot-2', 'cloud']]);
  server.fault = () => 'down';
  assert.deepEqual(plain(await page.saves.list()).value.map(each => each.slot).sort(), ['main', 'slot-2'], 'and from this browser when nobody answers');
});

test('the same name is the same slot, and a bad name or version says so without throwing', async () => {
  const page = await open(new Server(), new Browser());
  assert.equal(page.saves.slot('main'), page.saves.slot('main', { version: 2 }));
  for (const [name, options] of [['Main'], ['og-auto'], [''], [undefined], [{}], ['a'.repeat(65)], ['ok', { version: 0 }], ['ok', { version: 1.5 }]]) {
    const slot = page.saves.slot(name, options);
    assert.equal(slot.save({}).error, 'invalid_slot', String(name));
    assert.equal((await slot.load()).error, 'invalid_slot'); assert.equal((await slot.flush()).error, 'invalid_slot'); assert.equal(slot.clear().error, 'invalid_slot');
  }
});

// ---- Nothing throws ---------------------------------------------------------------------------------

test('save() never throws, whatever it is given and whatever is broken around it', async () => {
  const cyclic = {}; cyclic.self = cyclic;
  const trap = { get coins() { throw new Error('boom'); } }, bad = { toJSON() { throw null; } };
  const nothing = [undefined, () => {}, Symbol('s'), cyclic, 10n, trap, bad, new Uint8Array(0), new ArrayBuffer(0)];
  const breaks = {
    ordinary: {}, blocked: { blocked: true },
    'no fetch': { beforeLoad: context => { context.fetch = () => { throw new Error('refused'); }; } },
    'no crypto.subtle': { beforeLoad: context => { delete context.crypto.subtle; } },
    'no IndexedDB': { beforeLoad: context => { delete context.indexedDB; delete context.window.indexedDB; } },
    'full storage': { beforeLoad: context => { context.window.localStorage.setItem = () => { throw new Error('QuotaExceededError'); }; } },
  };
  for (const [name, options] of Object.entries(breaks)) for (const start of [true, false]) {
    const page = await open(new Server(), new Browser(), guest, { ...options, start });
    const slot = page.saves.slot('main', { merge: () => { throw new Error('merge'); }, upgrade: () => { throw new Error('upgrade'); } });
    slot.onStatus(() => { throw new Error('a listener'); }); slot.onReplace(() => { throw new Error('a listener'); });
    for (const data of nothing) assert.equal(slot.save(data).error, 'invalid_save', name);
    for (const label of [null, 7, 'x'.repeat(5000), '\u0000\n', {}]) assert.equal(slot.save({ label: String(label) }, { label }).ok, true, name);
    assert.equal(slot.save({}, null).ok, true);
    page.hide(); assert.equal(slot.save({ late: true }).ok, true); page.show();
    page.og.dispose();
    assert.equal(slot.save({ after: true }).ok, false);
    for (const op of ['add', 'max', 'min', 'set']) for (const value of [NaN, Infinity, '1', undefined, null, {}]) assert.equal(page.stats[op]('xp', value).error, 'invalid_stat');
    for (const key of ['XP', '', undefined, {}, 'a'.repeat(60)]) assert.equal(page.stats.add(key, 1).error, 'invalid_stat');
  }
});

// ---- When the connection is not there ---------------------------------------------------------------

test('a lost answer is asked for again under the same id, and one save is kept', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot);
  let lose = 1; server.fault = request => (request.header && lose-- > 0 ? 'lost' : null);
  slot.save({ level: 1 }); await pass(page, 4 * gap);
  const ids = page.uploads().map(({ header }) => header.id);
  assert.equal(ids.length, 2); assert.equal(ids[0], ids[1]);
  assert.deepEqual(server.kept('guest-1'), [{ level: 1 }]);
  assert.equal(slot.status.state, 'saved');
});

test('a later save sent under the id of a lost answer still arrives, and nobody is asked to choose', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot);
  slot.save({ level: 1 }); await slot.flush();
  let lose = 1; server.fault = request => (request.header && lose-- > 0 ? 'lost' : null);
  slot.save({ level: 2 }); await pass(page, gap);
  slot.save({ level: 3 }); await pass(page, 5 * gap);
  assert.deepEqual(server.headOf('guest-1'), { level: 3 });
  assert.equal(server.forkOf('guest-1'), undefined);
  assert.equal(page.states().some(({ state }) => state === 'conflict'), false);
});

test('offline, the wait doubles and never ends, and the newest save is what arrives', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot);
  server.fault = () => 'down';
  slot.save({ level: 1 }); await pass(page, 120_000);
  const tries = page.uploads().length;
  assert.ok(tries >= 3 && tries <= 7, `${tries} tries in two minutes`);
  assert.equal(slot.status.state, 'waiting'); assert.equal(slot.status.reason, 'network');
  assert.equal((await slot.flush()).error, 'network');
  slot.save({ level: 2 });
  server.fault = () => null;
  page.fire('online'); await pass(page);
  assert.deepEqual(server.headOf('guest-1'), { level: 2 }, 'as soon as the browser says it is back');
});

test('a hidden tab with no connection does not ask as fast as it is refused', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot); server.fault = () => 'down';
  page.hide(); slot.save({ level: 1 }); await pass(page, 60_000);
  assert.ok(page.uploads().length <= 6, `${page.uploads().length} tries in a minute`);
  server.fault = () => null; page.show(); await pass(page);
  assert.deepEqual(server.headOf('guest-1'), { level: 1 });
});

test('a wait we are asked for is kept, even by flush() and a page that hides', async () => {
  for (const answer of [{ status: 429, body: { error: 'rate_limited' }, headers: { 'retry-after': '60' } }, { status: 429, body: { error: 'rate_limited', retryAfter: 60 } }]) {
    const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
    await loaded(slot);
    server.fault = request => (request.header ? answer : null);
    slot.save({ level: 1 }); await pass(page, 1000);
    assert.equal(page.uploads().length, 1);
    server.fault = () => null;
    assert.equal((await slot.flush()).error, 'rate_limited'); page.hide(); page.show(); await pass(page, 50_000);
    assert.equal(page.uploads().length, 1);
    await pass(page, 45_000);
    assert.deepEqual(server.headOf('guest-1'), { level: 1 });
  }
});

test('503 keeps the save here and says why, and an answer that cannot be read is no answer', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot);
  server.fault = request => (request.header ? { status: 503, body: { error: 'unavailable', reason: 'read_only' }, headers: { 'retry-after': '30' } } : null);
  slot.save({ level: 1 }); await pass(page, 1000);
  assert.deepEqual([slot.status.state, slot.status.reason], ['waiting', 'read_only']);
  server.fault = request => (request.header ? { status: 200, body: { ok: true, save: 'soon' } } : null);
  await pass(page, 60_000);
  assert.equal(slot.status.state, 'waiting');
  server.fault = () => null; await pass(page, 120_000);
  assert.deepEqual(server.headOf('guest-1'), { level: 1 });
  assert.equal(new Set(page.uploads().map(({ header }) => header.id)).size, 1);
});

test('with nobody to ask, load() gives this browser its copy and says where it came from', async () => {
  const server = new Server(), browser = new Browser(), first = await open(server, browser), one = first.saves.slot('main');
  await loaded(one); one.save({ level: 7 }); await one.flush();
  server.fault = () => 'down';
  const page = await open(server, browser), there = await loaded(page.saves.slot('main'));
  assert.deepEqual([there.data, there.from], [{ level: 7 }, 'browser']);
  // A browser that never had it says it could not tell, rather than that there is none.
  const other = await open(server, new Browser());
  assert.deepEqual(plain(await other.saves.slot('main').load()), { ok: false, error: 'network' });
});

test('a page opened while nobody answered is the one playing once somebody does, whatever tab was closed before it', async () => {
  for (const elsewhere of [false, true]) {
    const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
    await loaded(slot); slot.save({ at: 'before' }); await slot.flush(); page.og.dispose();
    server.fault = () => 'down';
    const next = await open(server, browser), again = next.saves.slot('main'); await loaded(again);
    if (elsewhere) server.put('guest-1', 'phone', 'main', { id: 'from-the-phone', base: 1, format: 1, kind: 'json', takeover: true }, new TextEncoder().encode('{"at":"phone"}'));
    server.fault = () => null; again.save({ at: 'after' }); await again.flush();
    await pass(next);
    assert.equal(again.status.state, 'saved');
    assert.deepEqual(server.headOf('guest-1'), { at: elsewhere ? 'phone' : 'after' });
    assert.equal(next.reloads.count, elsewhere ? 1 : 0); assert.ok(server.kept('guest-1').some(save => save.at === 'after'));
  }
});

test('a new game begun offline never replaces the save in the cloud', async () => {
  const server = new Server(), home = await open(server, new Browser()), one = home.saves.slot('main');
  await loaded(one); one.save({ hours: 20 }); await one.flush();
  server.player('guest-1').slots.get('main').until = 0;
  server.fault = () => 'down';
  const page = await open(server, new Browser()), slot = page.saves.slot('main');
  assert.equal((await slot.load()).ok, false);
  slot.save({ hours: 0 }); await pass(page, 1000);
  server.fault = () => null; page.fire('online'); await pass(page, 2 * gap);
  assert.deepEqual(server.headOf('guest-1'), { hours: 20 });
  assert.deepEqual(server.kept('guest-1'), [{ hours: 20 }, { hours: 0 }]);
  assert.equal(page.reloads.count, 1, 'and the game goes on from the twenty hours, with nobody asked');
});

test('the same is true of a game that never calls load()', async () => {
  const server = new Server(), home = await open(server, new Browser()), one = home.saves.slot('main');
  await loaded(one); one.save({ hours: 20 }); await one.flush();
  const page = await open(server, new Browser()), slot = page.saves.slot('main');
  slot.save({ hours: 0 }); await pass(page, 2 * gap);
  assert.deepEqual(server.headOf('guest-1'), { hours: 20 });
  assert.ok(server.kept('guest-1').some(save => save.hours === 0));
});

// ---- Closing the tab --------------------------------------------------------------------------------

test('a page that is closing sends the newest save at once, in a request that outlives it', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush();
  slot.save({ level: 2 });
  const before = page.uploads().length;
  page.hide();
  assert.equal(page.uploads().length, before + 1, 'nothing was awaited');
  assert.equal(page.uploads().at(-1).keepalive, true);
  // A game that saves from its own pagehide handler, after ours has run.
  await turn(); slot.save({ level: 3 });
  assert.deepEqual(JSON.parse(new TextDecoder().decode(page.uploads().at(-1).data)), { level: 3 });
});

test('keepalive requests stay inside what a browser allows together, and what does not fit is here next time', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), big = 'x'.repeat(caps.keepaliveBytesMax / 2);
  const slots = ['a', 'b', 'c'].map(name => page.saves.slot(name));
  for (const slot of slots) await loaded(slot);
  server.fault = request => (request.header ? 'down' : null);
  for (const slot of slots) slot.save({ big });
  page.hide();
  const sent = page.uploads();
  assert.ok(sent.filter(request => request.keepalive).reduce((sum, request) => sum + request.bytes.length, 0) <= caps.keepaliveBytesMax);
  assert.equal(sent.filter(request => !request.keepalive).length, 2);
  server.fault = () => null;
  const next = await open(server, browser);
  for (const name of ['a', 'b', 'c']) { const slot = next.saves.slot(name); assert.equal((await loaded(slot)).from, 'browser'); await slot.flush(); assert.equal(server.headOf('guest-1', name).big, big); }
});

test('a tab closed before anything was sent loses nothing: the next visit has it, and sends it', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush();
  server.fault = () => 'down';
  slot.save({ level: 2 }, { label: 'the boss' }); page.hide(); page.og.dispose();
  server.fault = () => null;
  const next = await open(server, browser), again = next.saves.slot('main'), there = await loaded(again);
  assert.deepEqual([there.data, there.label, there.from], [{ level: 2 }, 'the boss', 'browser']);
  await pass(next, gap);
  assert.deepEqual(server.kept('guest-1'), [{ level: 1 }, { level: 2 }]);
  assert.deepEqual(unsent(browser), []);
});

test('a tab closed between an upload and its answer is settled by the next visit, not asked about', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush();
  server.fault = request => (request.header ? 'lost' : null);
  slot.save({ level: 2 }); await pass(page, gap + 100);
  assert.deepEqual(server.headOf('guest-1'), { level: 2 });
  slot.save({ level: 3 }); page.og.dispose();
  server.fault = () => null;
  const next = await open(server, browser), again = next.saves.slot('main');
  assert.deepEqual((await loaded(again)).data, { level: 3 });
  await again.flush();
  assert.deepEqual(server.headOf('guest-1'), { level: 3 });
  assert.equal(server.forkOf('guest-1'), undefined);
  assert.equal(next.states().some(({ state }) => state === 'conflict'), false);
});

test('an upload that landed as the tab closed is not asked about two visits later', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush();
  server.fault = request => (request.header ? 'lost' : null);
  slot.save({ level: 2 }); await pass(page, gap + 100); page.og.dispose(); server.fault = () => null;
  for (const level of [3, 4]) {
    const next = await open(server, browser), again = next.saves.slot('main');
    assert.deepEqual((await loaded(again)).data, { level: level - 1 }); again.save({ level }); await again.flush();
    assert.equal(again.status.state, 'saved');
  }
  assert.equal(server.forkOf('guest-1'), undefined);
});

test('the page around the game hears nothing about saves, whatever happens to one', async () => {
  const { server, laptop, mine } = await apart();
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, gap); laptop.stats.add('xp', 1); await pass(laptop, gap);
  server.fault = () => 'down'; mine.save({ coins: 4, at: 'laptop' }); await pass(laptop, gap); laptop.hide(); laptop.show(); await pass(laptop, gap);
  assert.deepEqual(laptop.messages.filter(({ data }) => String(data.type).startsWith('save')), []);
  // And a page that says something about them is not listened to.
  for (const type of ['save-choice', 'save-takeover', 'save-flush']) laptop.send({ type, slot: 'main', rev: 1 });
  await pass(laptop); assert.equal(server.player('account-1').rows.length, 3);
});

test('a game that saves before it loads never replaces a save, and is told to load', async () => {
  const server = new Server(), old = await open(server, new Browser(), account), first = old.saves.slot('main');
  await loaded(first); first.save({ hours: 20 }); await first.flush();
  const page = await open(server, new Browser(), account), slot = page.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data));
  slot.save({ hours: 0 }); await pass(page, 3 * gap);
  assert.deepEqual([slot.status.state, slot.status.reason, (await slot.flush()).error], ['failed', 'not_loaded', 'not_loaded']);
  assert.deepEqual([server.headOf('account-1'), page.reloads.count, given], [{ hours: 20 }, 0, []], 'and is not started again, which it would do for ever');
  assert.deepEqual((await loaded(slot)).data, { hours: 20 });
  slot.save({ hours: 21 }); await slot.flush();
  assert.deepEqual([server.headOf('account-1'), slot.status.state], [{ hours: 21 }, 'saved']);
  // A first save for somebody who has none needs no load.
  const fresh = await open(server, new Browser(), { id: 'account-9', account: true }), one = fresh.saves.slot('main');
  one.save({ hours: 1 }); await one.flush(); assert.deepEqual(server.headOf('account-9'), { hours: 1 });
});

// ---- Two devices ------------------------------------------------------------------------------------

/** Two devices that loaded the same save, with nobody holding the lease. */
async function apart(options = {}) {
  const server = new Server(), laptop = await open(server, new Browser(), account), phone = await open(server, new Browser(), account);
  const [mine, theirs] = [laptop.saves.slot('main', options), phone.saves.slot('main')];
  await loaded(mine); mine.save({ coins: 1, at: 'start' }); await mine.flush();
  await loaded(theirs); await pass(laptop, 1); await pass(phone, 1);
  const lease = () => { server.player('account-1').slots.get('main').until = 0; };
  theirs.save({ coins: 5, at: 'phone' }); await theirs.flush(); lease();
  return { server, laptop, phone, mine, theirs, lease };
}

test('both went on from one save: the one on OpenGame stays, the game is given it, and the other is kept', async () => {
  const { server, laptop, mine } = await apart(), given = [];
  mine.onReplace(save => given.push(plain(save)));
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, gap);
  assert.deepEqual(given.map(save => [save.data, save.from]), [[{ coins: 5, at: 'phone' }, 'cloud']]);
  assert.deepEqual([laptop.reloads.count, mine.status.state, mine.status.reason], [0, 'saved', 'synced']);
  mine.save({ coins: 6, at: 'on' }); await mine.flush();
  assert.deepEqual([server.headOf('account-1'), server.forkOf('account-1')], [{ coins: 6, at: 'on' }, undefined]);
  assert.ok(server.kept('account-1').some(save => save.at === 'laptop'));
});

test('the newest that cannot be fetched is asked for again, and until then nothing is sent over it', async () => {
  const { server, laptop, mine } = await apart(), given = [];
  mine.onReplace(save => given.push(plain(save).data));
  server.fault = request => (request.path.endsWith('/load') ? 'down' : null);
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, 2 * gap); mine.save({ coins: 4, at: 'laptop' }); await pass(laptop, 2 * gap);
  assert.deepEqual([given, laptop.uploads().filter(({ header }) => header.base !== null).length, mine.status.state], [[], 1, 'waiting']);
  server.fault = () => null; await pass(laptop, 60_000);
  assert.deepEqual([given, mine.status.state], [[{ coins: 5, at: 'phone' }], 'saved']);
});

test('with nobody listening the frame starts again, and what it saves meanwhile goes nowhere', async () => {
  const { server, laptop, mine } = await apart();
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, gap);
  assert.equal(laptop.reloads.count, 1);
  assert.equal(mine.save({ coins: 3, at: 'laptop, still' }).ok, false);
  await pass(laptop, 2 * gap);
  assert.deepEqual(server.headOf('account-1'), { coins: 5, at: 'phone' }); assert.equal(server.forkOf('account-1'), undefined);
});

test('a game can ask its player on a screen of its own, for as long as they take, and answer with either save', async () => {
  for (const [keep, coins] of [['mine', 3], ['theirs', 5], [null, 5]]) {
    let answer; const asked = [], given = [], { server, laptop, mine } = await apart({ merge: (a, b) => new Promise(resolve => { asked.push([a.at, b.at]); answer = () => resolve(keep === 'mine' ? a : keep === 'theirs' ? b : null); }) });
    mine.onReplace(save => given.push(plain(save).data));
    mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, 600_000);
    assert.deepEqual([asked, given, server.headOf('account-1').coins], [[['laptop', 'phone']], [], 5], 'ten minutes, and nothing has been decided for them');
    answer(); await pass(laptop, 2 * gap);
    assert.deepEqual([given.map(save => save.coins), server.headOf('account-1').coins, mine.status.state, asked.length], [[coins], coins, 'saved', 1]);
    assert.ok(server.kept('account-1').some(save => save.coins === 3) && server.kept('account-1').some(save => save.coins === 5));
  }
});

test('merge() is given this one and that one, and the game goes on from what it made of them', async () => {
  const calls = [], given = [], { server, laptop, mine } = await apart({ merge: (a, b) => { calls.push(plain([a, b])); return { ...b, coins: Math.max(a.coins, b.coins), at: 'both' }; } });
  mine.onReplace(save => given.push(plain(save).data));
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, 2 * gap);
  assert.deepEqual(calls, [[{ coins: 3, at: 'laptop' }, { coins: 5, at: 'phone' }]]);
  assert.deepEqual(given, [{ coins: 5, at: 'both' }]);
  assert.deepEqual(server.headOf('account-1'), { coins: 5, at: 'both' }); assert.equal(server.forkOf('account-1'), undefined);
  assert.equal(laptop.uploads().at(-1).header.merges, 3);
  assert.equal(server.kept('account-1').length, 4, 'and both it was made from are kept');
  assert.equal(laptop.states().some(({ state }) => state === 'conflict'), false, 'the player is not asked');
});

test('a merge overtaken by the other device is made once more, and then the save on OpenGame stays', async () => {
  let overtakes = 0;
  for (const times of [1, 5]) {
    const { server, laptop, phone, theirs, mine, lease } = await apart({ merge: (a, b) => ({ coins: Math.max(a.coins, b.coins), at: 'both' }) });
    mine.onReplace(() => {}); overtakes = 0;
    server.fault = async request => {
      // The phone saves again between the merge being made and its upload arriving.
      if (request.header?.merges && overtakes < times) { overtakes++; server.put('account-1', 'phone', 'main', { id: `phone-${overtakes}`, base: server.player('account-1').slots.get('main').head, format: 1, kind: 'json', takeover: true }, new TextEncoder().encode(JSON.stringify({ coins: 10 * overtakes, at: 'phone' }))); lease(); }
      return null;
    };
    mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, 6 * gap);
    if (times === 1) { assert.deepEqual(server.headOf('account-1'), { coins: 10, at: 'both' }); assert.equal(server.forkOf('account-1'), undefined); }
    else { assert.equal(overtakes, 2); assert.equal(mine.status.state, 'saved'); assert.deepEqual(server.headOf('account-1'), { coins: 20, at: 'phone' }); }
    void phone; void theirs;
  }
});

test('a merge that throws or returns nothing loses nothing: the save on OpenGame stays, and the other is kept', async () => {
  for (const merge of [() => { throw new Error('boom'); }, () => undefined, () => null, async () => { throw null; }]) {
    const { server, laptop, mine } = await apart({ merge }), given = [];
    mine.onReplace(save => given.push(plain(save).data));
    mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, gap);
    assert.deepEqual([given, mine.status.state], [[{ coins: 5, at: 'phone' }], 'saved']);
    mine.save({ coins: 6, at: 'laptop' }); await mine.flush();
    assert.deepEqual([server.headOf('account-1'), server.forkOf('account-1')], [{ coins: 6, at: 'laptop' }, undefined]);
    assert.ok(server.kept('account-1').some(save => save.coins === 3));
  }
});

test('a slow merge takes in what was saved while it worked', async () => {
  const waits = [], { server, laptop, mine } = await apart({ merge: async (a, b) => { await new Promise(resolve => waits.push(resolve)); return { coins: Math.max(a.coins, b.coins), steps: a.at }; } }), given = [];
  mine.onReplace(save => given.push(plain(save).data));
  mine.save({ coins: 3, at: 'before' }); await pass(laptop, gap);
  assert.equal(waits.length, 1);
  mine.save({ coins: 8, at: 'during' }); waits[0](); await turn(); waits[1](); await pass(laptop, 2 * gap);
  assert.deepEqual(given, [{ coins: 8, steps: 'during' }]);
  assert.deepEqual(server.headOf('account-1'), { coins: 8, steps: 'during' });
});

test('a running game that gave no onReplace goes on along its own line, and the next load() merges', async () => {
  const merge = (a, b) => ({ coins: Math.max(a.coins, b.coins), at: 'both' }), { server, laptop, mine, lease } = await apart({ merge });
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, gap);
  mine.save({ coins: 4, at: 'laptop' }); await pass(laptop, gap);
  assert.deepEqual([mine.status.state, laptop.reloads.count, server.headOf('account-1').coins, server.forkOf('account-1').coins], ['saved', 0, 5, 4]); lease();
  const later = await open(server, new Browser(), account), slot = later.saves.slot('main', { merge });
  assert.deepEqual((await loaded(slot)).data, { coins: 5, at: 'both' });
  await slot.flush();
  assert.deepEqual(server.headOf('account-1'), { coins: 5, at: 'both' }); assert.equal(server.forkOf('account-1'), undefined);
});

test('play left unsent on this browser and gone past elsewhere is sent up and kept, and load() gives the head', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser, account), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ at: 'start' }); await slot.flush();
  server.fault = () => 'down'; slot.save({ at: 'on the train' }); page.hide(); page.og.dispose(); server.fault = () => null;
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main');
  await loaded(theirs); theirs.save({ at: 'phone' }); await theirs.flush();
  const back = await open(server, browser, account), again = back.saves.slot('main');
  assert.deepEqual((await loaded(again)).data, { at: 'phone' });
  assert.equal(again.status.state, 'saved');
  assert.ok(server.kept('account-1').some(save => save.at === 'on the train'));
  again.save({ at: 'phone, later' }); await again.flush();
  assert.equal(again.status.state, 'saved'); assert.deepEqual(server.headOf('account-1'), { at: 'phone, later' });
  assert.deepEqual(unsent(browser), []);
});

test('the same with a merge() makes one of the two as the game loads', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser, account), slot = page.saves.slot('main'), calls = [];
  await loaded(slot); slot.save({ stars: 1 }); await slot.flush();
  server.fault = () => 'down'; slot.save({ stars: 4 }); page.hide(); page.og.dispose(); server.fault = () => null;
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main');
  await loaded(theirs); theirs.save({ stars: 2 }); await theirs.flush();
  const back = await open(server, browser, account), again = back.saves.slot('main', { merge: (a, b) => { calls.push(plain([a, b])); return { stars: Math.max(a.stars, b.stars), merged: true }; } });
  assert.deepEqual((await loaded(again)).data, { stars: 4, merged: true });
  assert.deepEqual(calls, [[{ stars: 4 }, { stars: 2 }]]);
  await again.flush();
  assert.deepEqual(server.headOf('account-1'), { stars: 4, merged: true }); assert.equal(server.forkOf('account-1'), undefined);
});

// ---- Coming back ------------------------------------------------------------------------------------

test('back at a page with nothing unsent, the game is given what they played elsewhere, and nobody is asked', async () => {
  const server = new Server(), laptop = await open(server, new Browser(), account), slot = laptop.saves.slot('main'), given = [], states = [];
  slot.onReplace(save => given.push(plain(save).data)); slot.onStatus(({ state, reason, label }) => states.push([state, reason, label]));
  await loaded(slot); slot.save({ stars: 41 }); await slot.flush();
  laptop.hide();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main');
  await loaded(theirs); await pass(phone, gap); theirs.save({ stars: 44 }, { label: 'World 3, 44 stars' }); await theirs.flush();
  laptop.advance(60_000); laptop.show(); await pass(laptop);
  assert.deepEqual(given, [{ stars: 44 }]);
  assert.deepEqual(states.at(-1), ['saved', 'synced', 'World 3, 44 stars']);
  slot.save({ stars: 45 }); await slot.flush();
  assert.deepEqual([server.headOf('account-1'), server.forkOf('account-1')], [{ stars: 45 }, undefined], 'and goes on from it, as one line of play');
  assert.ok(!states.some(([state]) => state === 'moved'));
});

test('back with nothing new there is one small question, and none at all for a glance away', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ stars: 41 }); await slot.flush();
  const loads = () => server.requests.filter(({ path }) => path.endsWith('/load')).length, before = loads();
  page.hide(); page.show(); await pass(page); assert.equal(loads(), before);
  page.hide(); page.advance(60_000); page.show(); await pass(page);
  assert.equal(loads(), before + 1); assert.deepEqual(server.requests.at(-1).json, { have: 1 });
  assert.equal(slot.status.state, 'saved');
});

test('back with something unsent, theirs is not thrown away: it goes up and the two are asked about', async () => {
  const server = new Server(), laptop = await open(server, new Browser(), account), slot = laptop.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(save));
  await loaded(slot); slot.save({ stars: 41 }); await slot.flush();
  server.fault = ({ claims }) => (claims.sid === laptop.sid ? 'down' : null);
  await pass(laptop, gap); slot.save({ stars: 42 }); await pass(laptop, gap); laptop.hide();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main');
  await loaded(theirs); await pass(phone, gap); theirs.save({ stars: 60 }); await theirs.flush();
  server.fault = () => null; laptop.advance(600_000); laptop.show(); await pass(laptop, 5 * gap);
  // Which question depends on whether the hidden tab had already tried again. Either way it is one.
  assert.deepEqual(given, []); assert.ok(['conflict', 'moved'].includes(slot.status.state), slot.status.state);
  assert.ok(server.kept('account-1').some(({ stars }) => stars === 42));
});

test('a game waiting under its poster stops nobody, and pressing Play there starts from the newest', async () => {
  const server = new Server(), phone = await open(server, new Browser(), account), playing = phone.saves.slot('main');
  await loaded(playing); playing.save({ stars: 10 }); await playing.flush();
  const laptop = await open(server, new Browser(), account, { held: true }), slot = laptop.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data));
  await loaded(slot);
  await pass(phone, gap); playing.save({ stars: 12 }); await playing.flush();
  assert.equal(playing.status.state, 'saved', 'the phone was not told somebody else is playing');
  laptop.send({ type: 'play' }); await pass(laptop);
  assert.deepEqual(given, [{ stars: 12 }]);
  slot.save({ stars: 13 }); await slot.flush(); assert.equal(slot.status.state, 'saved');
  assert.deepEqual(server.headOf('account-1'), { stars: 13 });
});

test('Play pressed while the save is still on its way makes this the page that is playing', async () => {
  const server = new Server(), laptop = await open(server, new Browser(), account), mac = laptop.saves.slot('main');
  await loaded(mac); mac.save({ stars: 41 }); await mac.flush();
  const phone = await open(server, new Browser(), account, { held: true }), slot = phone.saves.slot('main');
  // Asked for as a game under its poster, and answered after the press.
  server.fault = async ({ claims }) => { if (claims.sid === phone.sid) { server.fault = () => null; phone.send({ type: 'play' }); await new Promise(resolve => setImmediate(resolve)); } return null; };
  assert.deepEqual(plain(await loaded(slot)).data, { stars: 41 });
  slot.save({ stars: 42 }); await slot.flush();
  assert.deepEqual([slot.status.state, server.headOf('account-1')], ['saved', { stars: 42 }]);
  assert.ok(!phone.states().some(({ state }) => state === 'moved' || state === 'conflict'), 'nothing was asked');
});

test('a glance at the laptop does not stop the phone, and a save made on the laptop then takes over', async () => {
  const server = new Server(), laptop = await open(server, new Browser(), account), mac = laptop.saves.slot('main');
  mac.onReplace(() => {}); await loaded(mac); mac.save({ stars: 41 }); await mac.flush();
  const phone = await open(server, new Browser(), account), slot = phone.saves.slot('main');
  await loaded(slot); laptop.advance(120_000); laptop.fire('pointermove', { isTrusted: true }); await pass(laptop);
  slot.save({ stars: 42 }); await slot.flush(); assert.equal(slot.status.state, 'saved');
  laptop.advance(120_000); laptop.fire('pointermove', { isTrusted: true }); await pass(laptop);
  mac.save({ stars: 43 }); await mac.flush();
  assert.deepEqual([mac.status.state, server.headOf('account-1')], ['saved', { stars: 43 }]);
});

/** A laptop left open at 41, and the phone they are playing on. */
async function leftOpen({ replace = true } = {}) {
  const server = new Server(), home = new Browser(), laptop = await open(server, home, account), mac = laptop.saves.slot('main');
  if (replace) mac.onReplace(() => {});
  await loaded(mac); mac.save({ stars: 41 }); await mac.flush();
  const phone = await open(server, new Browser(), account), slot = phone.saves.slot('main');
  slot.onReplace(() => {}); await loaded(slot);
  const back = page => { page.advance(120_000); page.fire('pointermove', { isTrusted: true }); };
  const unasked = (...pages) => assert.ok(!pages.some(page => page.states().some(({ state }) => state === 'moved' || state === 'conflict')), 'nobody was asked');
  return { server, home, laptop, mac, phone, slot, back, unasked };
}

test('a glance that finds the laptop behind, with a save already going out, does not stop the phone', async () => {
  const { server, laptop, mac, phone, slot, back, unasked } = await leftOpen();
  slot.save({ stars: 42 }); await slot.flush();
  back(laptop); mac.save({ stars: 41, played: 9 }); await mac.flush(); await pass(laptop);
  slot.save({ stars: 43 }); await slot.flush(); unasked(phone, laptop);
  assert.deepEqual([server.headOf('account-1'), slot.status.state], [{ stars: 43 }, 'saved']);
});

test('nor does one that starts the laptop’s game again, which goes on from the phone when it is played', async () => {
  const { server, home, laptop, phone, slot, back, unasked } = await leftOpen({ replace: false });
  slot.save({ stars: 42 }); await slot.flush(); back(laptop); await pass(laptop);
  assert.equal(laptop.reloads.count, 1);
  const again = await open(server, home, account, { tab: laptop.tab }), mac = again.saves.slot('main');
  assert.deepEqual(plain(await loaded(mac)).data, { stars: 42 });
  slot.save({ stars: 43 }); await slot.flush(); assert.equal(slot.status.state, 'saved'); unasked(phone);
  // Once only: started again by hand, it is a page somebody is playing.
  const by = await open(server, home, account, { tab: laptop.tab }), last = by.saves.slot('main');
  await loaded(last); last.save({ stars: 44 }); await last.flush();
  assert.deepEqual([last.status.state, server.headOf('account-1')], ['saved', { stars: 44 }]);
});

test('a save made before the laptop has heard that it is up to date is the newest, and not only said to be', async () => {
  const { server, laptop, mac, back, unasked } = await leftOpen(); let answer; const late = new Promise(resolve => { answer = resolve; });
  server.fault = async ({ claims, json }) => { if (claims.sid === laptop.sid && json?.have !== undefined) await late; return null; };
  back(laptop); mac.save({ stars: 60 }); await mac.flush(); answer(); await pass(laptop, 2 * gap); unasked(laptop);
  assert.deepEqual([mac.status.state, server.headOf('account-1')], ['saved', { stars: 60 }]);
});

test('coming back is not forgotten when the phone is touched, or a third page is looked at', async () => {
  const { server, laptop, mac, phone, back, unasked } = await leftOpen(), other = await open(server, new Browser(), account, { held: true });
  const tab = other.saves.slot('main'); tab.onReplace(() => {}); await loaded(tab); other.session(account, { held: false });
  back(laptop); await pass(laptop); back(phone); await pass(phone); back(other); await pass(other);
  await pass(laptop, 30_000); mac.save({ stars: 60 }); await mac.flush(); unasked(laptop, phone, other);
  assert.deepEqual([mac.status.state, server.headOf('account-1')], ['saved', { stars: 60 }]);
});

test('Play that saved nothing does not have the phone ask later, whether or not it came before the save did', async () => {
  for (const during of [true, false]) {
    const server = new Server(), laptop = await open(server, new Browser(), account), mac = laptop.saves.slot('main');
    mac.onReplace(() => {}); await loaded(mac); mac.save({ stars: 41 }); await mac.flush();
    const phone = await open(server, new Browser(), account, { held: true }), slot = phone.saves.slot('main'); slot.onReplace(() => {});
    if (during) server.fault = async ({ claims }) => { if (claims.sid === phone.sid) { server.fault = () => null; phone.send({ type: 'play' }); await new Promise(resolve => setImmediate(resolve)); } return null; };
    await loaded(slot); if (!during) phone.send({ type: 'play' }); await pass(phone);
    laptop.advance(120_000); laptop.fire('pointermove', { isTrusted: true }); await pass(laptop); mac.save({ stars: 50 }); await mac.flush();
    phone.advance(120_000); phone.fire('pointermove', { isTrusted: true }); slot.save({ stars: 41, played: 3 }); await slot.flush(); await pass(phone);
    assert.deepEqual([slot.status.state, server.headOf('account-1')], ['saved', { stars: 50 }], `during: ${during}`);
    assert.ok(!phone.states().some(({ state }) => state === 'moved' || state === 'conflict'));
  }
});

test('Play whose question to OpenGame was lost still counts as playing', async () => {
  const server = new Server(), laptop = await open(server, new Browser(), account), mac = laptop.saves.slot('main');
  await loaded(mac); mac.save({ stars: 41 }); await mac.flush();
  const phone = await open(server, new Browser(), account, { held: true }), slot = phone.saves.slot('main'); await loaded(slot);
  server.fault = ({ claims, path }) => (claims.sid === phone.sid && path.endsWith('/load') ? 'down' : null);
  phone.send({ type: 'play' }); await pass(phone); server.fault = () => null;
  slot.save({ stars: 42 }); await slot.flush(); assert.deepEqual([slot.status.state, server.headOf('account-1')], ['saved', { stars: 42 }]);
});

test('a page nobody left: the first key after a while on the phone goes on from the phone, unasked', async () => {
  const server = new Server(), laptop = await open(server, new Browser(), account), slot = laptop.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data));
  await loaded(slot); slot.save({ stars: 41 }); await slot.flush();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main');
  await loaded(theirs); await pass(phone, gap); theirs.save({ stars: 44 }); await theirs.flush();
  laptop.advance(120_000);
  // The key that says they are back is also the jump the game saves.
  laptop.fire('keydown', { isTrusted: true }); slot.save({ stars: 42 }); await pass(laptop, 2 * gap);
  assert.deepEqual(given, [{ stars: 44 }]);
  assert.ok(!laptop.states().some(({ state }) => state === 'moved' || state === 'conflict'), 'nothing was asked');
  assert.ok(server.kept('account-1').some(({ stars }) => stars === 42), 'and what they had is kept');
  assert.deepEqual(server.headOf('account-1'), { stars: 44 });
});

// ---- Somewhere else ---------------------------------------------------------------------------------

test('another page is playing: this one stops, keeps what it has, and goes on when its player is back', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ at: 'laptop' }); await slot.flush();
  await loaded((await open(server, new Browser(), account)).saves.slot('main'));
  slot.save({ at: 'laptop, idle' }); await pass(page, gap);
  assert.deepEqual([slot.status.state, slot.status.reason], ['moved', 'playing']);
  const sent = page.uploads().length;
  assert.equal(slot.save({ at: 'laptop, later' }).ok, true); await pass(page, 20 * gap);
  assert.equal(page.uploads().length, sent, 'nothing more is sent'); assert.equal((await slot.flush()).error, 'moved');
  page.fire('keydown'); await pass(page, gap);
  assert.equal(page.uploads().at(-1).header.takeover, true, 'nobody saved since, so what is here is the newest');
  assert.deepEqual(server.headOf('account-1'), { at: 'laptop, later' }); assert.equal(slot.status.state, 'saved');
  assert.ok(server.kept('account-1').some(save => save.at === 'laptop, idle'));
  slot.save({ at: 'on' }); await slot.flush();
  assert.equal(page.uploads().at(-1).header.takeover, undefined, 'said once');
});

test('back at a page that had stopped, after more was played elsewhere: the game is given that', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data));
  await loaded(slot); slot.save({ at: 'laptop' }); await slot.flush();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main'); await loaded(theirs);
  slot.save({ at: 'laptop, idle' }); await pass(page, gap); assert.equal(slot.status.state, 'moved');
  theirs.save({ at: 'phone' }); await theirs.flush();
  page.advance(60_000); page.fire('pointermove'); await pass(page, gap);
  assert.deepEqual([given, slot.status.state, server.headOf('account-1')], [[{ at: 'phone' }], 'saved', { at: 'phone' }]);
});

test('the page its player is at goes on when another only opened the game, and two people do not pass it to and fro', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data));
  await loaded(slot); slot.save({ n: 1 }); await slot.flush();
  const other = await open(server, new Browser(), account), theirs = other.saves.slot('main'); theirs.onReplace(() => {}); await loaded(theirs);
  await pass(page, 20_000); page.fire('keydown'); slot.save({ n: 2 }); await pass(page, 1.2 * gap);
  assert.deepEqual([slot.status.state, server.headOf('account-1'), given], ['saved', { n: 2 }, []]);
  // The other is somebody really playing: it takes over once by the same rule, and this one then waits.
  other.fire('keydown'); theirs.save({ n: 50 }); await pass(other, 2 * gap); theirs.save({ n: 51 }); await theirs.flush();
  page.fire('keydown'); slot.save({ n: 3 }); await pass(page, 2 * gap);
  assert.deepEqual([slot.status.state, server.headOf('account-1')], ['moved', { n: 51 }]);
  assert.ok(server.kept('account-1').some(save => save.n === 3));
});

test('an earlier save was put back by its creator: a running game is given it at its next save', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data));
  await loaded(slot); slot.save({ v: 'good' }); await slot.flush(); await pass(page, gap); slot.save({ v: 'broken' }); await slot.flush();
  server.restore('guest-1', 1);
  slot.save({ v: 'still broken' }); await pass(page, 2 * gap);
  assert.deepEqual([given, slot.status.state, server.headOf('guest-1')], [[{ v: 'good' }], 'saved', { v: 'good' }]);
  slot.save({ v: 'on' }); await slot.flush(); assert.deepEqual(server.headOf('guest-1'), { v: 'on' });
  assert.ok(server.kept('guest-1').some(save => save.v === 'still broken'));
});

test('it was deleted for good: it does not come back from the page that was open, or from this browser', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ v: 1 }); await slot.flush(); await pass(page, 1000);
  server.erase('guest-1');
  slot.save({ v: 2 }); await pass(page, 2 * gap);
  assert.deepEqual([slot.status.state, slot.status.reason], ['failed', 'save_deleted']);
  assert.equal(slot.save({ v: 3 }).error, 'save_deleted'); await pass(page, 2 * gap);
  assert.equal(await loaded((await open(server, browser)).saves.slot('main')), null);
  assert.deepEqual(server.kept('guest-1'), []);
});

test('a copy older than a deletion is dropped, and play from after it is kept', async () => {
  for (const [played, expected] of [['before', null], ['after', { v: 'offline' }]]) {
    const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
    await loaded(slot); slot.save({ v: 1 }); await slot.flush(); await pass(page, 1000);
    if (played === 'after') { server.erase('guest-1'); await pass(page, 1000); }
    server.fault = () => 'down'; slot.save({ v: 'offline' }); page.hide(); page.og.dispose(); server.fault = () => null;
    if (played === 'before') { page.advance(1000); server.erase('guest-1'); }
    const next = await open(server, browser), again = next.saves.slot('main'), there = await loaded(again);
    assert.deepEqual(there && there.data, expected, played);
    await again.flush(); assert.deepEqual(server.headOf('guest-1') ?? null, expected);
  }
});

test('two tabs: neither writes over what the other has not sent, and one page view is the player', async () => {
  const server = new Server(), browser = new Browser(), a = await open(server, browser), b = await open(server, browser);
  const [one, two] = [a.saves.slot('main'), b.saves.slot('main')];
  server.fault = () => 'down';
  one.save({ tab: 'a' }); two.save({ tab: 'b' });
  assert.deepEqual(unsent(browser).map(save => save.tab).sort(), ['a', 'b']);
  a.og.dispose(); b.og.dispose(); server.fault = () => null;
  // Each visit settles one of them, and in the end neither is only here.
  for (let i = 0; i < 2; i++) { const page = await open(server, browser), slot = page.saves.slot('main'); await loaded(slot); await slot.flush(); }
  assert.deepEqual(unsent(browser), []);
  assert.deepEqual(server.kept('guest-1').map(save => save.tab).sort(), ['a', 'b']);
});

test('a second tab opened while the first has something unsent goes on from it, and the first is told', async () => {
  const server = new Server(), browser = new Browser(), a = await open(server, browser), one = a.saves.slot('main');
  await loaded(one); one.save({ step: 1 }); await one.flush();
  one.save({ step: 2 });
  const b = await open(server, browser), two = b.saves.slot('main');
  server.now = () => Date.now();
  assert.deepEqual((await loaded(two)).data, { step: 2 });
  await pass(a, gap);
  assert.equal(one.status.state, 'moved');
  await pass(b, 2 * gap);
  assert.equal(two.status.state, 'saved', 'the first tab’s refusal under the same id is not the second’s');
  assert.deepEqual(server.headOf('guest-1'), { step: 2 });
  two.save({ step: 3 }); await two.flush(); assert.deepEqual(server.headOf('guest-1'), { step: 3 });
});

// ---- Who is playing ---------------------------------------------------------------------------------

test('a new token for the same player changes nothing and is the one used next', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot);
  server.fault = request => (request.header && request.claims.n === 0 ? { status: 401, body: { error: 'expired' } } : null);
  slot.save({ level: 1 }); await pass(page, 4 * gap);
  assert.equal(page.uploads().length, 1, 'a refused token is not sent again');
  assert.deepEqual([slot.status.state, slot.status.reason], ['waiting', 'session']);
  page.session(guest, { rotated: 1 }); await pass(page, 1);
  assert.deepEqual(server.headOf('guest-1'), { level: 1 }); assert.equal(page.reloads.count, 0);
});

test('a page that loses its session keeps saving here, and goes on when it has one again', async () => {
  const browser = new Browser(), server = new Server(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush();
  page.session(null); await turn();
  assert.equal(slot.save({ level: 2 }).ok, true); await pass(page, 2 * gap);
  assert.equal(slot.status.state, 'waiting'); assert.equal(page.reloads.count, 0);
  assert.equal(slot.save({ level: 3 }).ok, true);
  const visit = await open(server, browser); assert.deepEqual((await loaded(visit.saves.slot('main'))).data, { level: 3 }, 'and it is under their name, not nobody’s');
  visit.og.dispose(); server.player('guest-1').slots.get('main').until = 0;
  page.session(guest); await pass(page, gap);
  assert.deepEqual(server.headOf('guest-1'), { level: 3 });
});

test('a guest who signs in goes on with what they were playing, and nothing is asked', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush(); slot.save({ level: 2 });
  page.session(account); await pass(page, 2 * gap);
  assert.deepEqual(server.headOf('account-1'), { level: 2 }); assert.equal(server.forkOf('account-1'), undefined);
  assert.equal(page.reloads.count, 0); assert.equal(slot.status.state, 'saved');
  slot.save({ level: 3 }); await slot.flush(); assert.deepEqual(server.headOf('account-1'), { level: 3 });
  assert.deepEqual([...browser.storage.keys()].filter(key => key.includes('guest-1')), [], 'and the copy is the account’s now');
});

test('told signed_in, the page waits for the account and then carries on under it', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush();
  // Another tab signed in.
  await loaded((await open(server, browser, account)).saves.slot('main'));
  slot.save({ level: 2 }); await pass(page, 3 * gap);
  const sent = page.uploads().length;
  assert.equal(slot.status.state, 'waiting'); await pass(page, 5 * gap); assert.equal(page.uploads().length, sent);
  server.player('account-1').slots.get('main').until = 0;
  page.session(account); await pass(page, 2 * gap);
  assert.deepEqual(server.headOf('account-1'), { level: 2 }); assert.equal(server.forkOf('account-1'), undefined);
});

test('a guest who signs in to an account with a save of its own: the account’s stays, the guest’s is kept, and a merge joins them', async () => {
  for (const merge of [undefined, (mine, theirs) => ({ who: `${mine.who} and ${theirs.who}` })]) {
    const server = new Server(), old = await open(server, new Browser(), { id: 'account-1', account: true }), first = old.saves.slot('main');
    await loaded(first); first.save({ who: 'account' }); await first.flush();
    const page = await open(server, new Browser()), slot = page.saves.slot('main', merge ? { merge } : {}), given = [];
    slot.onReplace(save => given.push(plain(save).data));
    await loaded(slot); slot.save({ who: 'guest' }); await slot.flush();
    page.session(account); await pass(page, 3 * gap);
    const now = { who: merge ? 'guest and account' : 'account' };
    assert.deepEqual([given, server.headOf('account-1'), slot.status.state], [[now], now, 'saved']);
    slot.save({ who: 'on' }); await slot.flush(); assert.deepEqual([server.headOf('account-1'), server.forkOf('account-1')], [{ who: 'on' }, undefined]);
    assert.ok(server.kept('account-1').some(save => save.who === 'guest'));
  }
});

test('a guest who has saved nothing signs in, and is given what the account has', async () => {
  const server = new Server(), old = await open(server, new Browser(), account), first = old.saves.slot('main');
  await loaded(first); first.save({ who: 'account' }); await first.flush();
  const page = await open(server, new Browser()), slot = page.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data)); assert.equal(await loaded(slot), null);
  page.session(account); await pass(page);
  assert.deepEqual(given, [{ who: 'account' }]);
});

test('an unsent save made as a guest is the account’s on the next visit, whatever its rev was called', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush();
  server.fault = () => 'down'; slot.save({ level: 2 }); page.hide(); page.og.dispose(); server.fault = () => null;
  const next = await open(server, browser, account), again = next.saves.slot('main');
  assert.deepEqual((await loaded(again)).data, { level: 2 }); await again.flush();
  assert.deepEqual(server.headOf('account-1'), { level: 2 }); assert.equal(server.forkOf('account-1'), undefined);
});

test('a guest’s rev that happens to be the account’s rev too does not let the guest’s save replace it', async () => {
  const server = new Server(), browser = new Browser(), old = await open(server, new Browser(), { id: 'account-1', account: true }), first = old.saves.slot('main');
  await loaded(first); first.save({ who: 'account' }); await first.flush();
  const page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ who: 'guest' }); await slot.flush();
  assert.equal(server.player('guest-1').slots.get('main').head, server.player('account-1').slots.get('main').head, 'both are rev 1');
  server.fault = () => 'down'; slot.save({ who: 'guest, unsent' }); page.hide(); page.og.dispose(); server.fault = () => null;
  const next = await open(server, browser, account), again = next.saves.slot('main');
  assert.deepEqual((await loaded(again)).data, { who: 'account' });
  assert.deepEqual([server.headOf('account-1'), again.status.state], [{ who: 'account' }, 'saved']);
  assert.ok(server.kept('account-1').some(save => save.who === 'guest, unsent'));
});

test('an answer that arrives after somebody else signed in is not about their save', async () => {
  const server = new Server(), page = await open(server, new Browser(), { id: 'account-1', account: true }), slot = page.saves.slot('main'), other = { id: 'account-2', account: true };
  slot.onReplace(() => {}); await loaded(slot);
  for (let i = 0; i < 3; i++) { slot.save({ i }); await slot.flush(); }
  let answer; server.fault = request => (request.header?.id && request.claims.aid === 'account-1' ? new Promise(resolve => { answer = () => resolve(null); }) : null);
  slot.save({ i: 9 }); await pass(page, gap);
  page.session(other); await pass(page); answer(); await pass(page);
  server.fault = () => null; slot.save({ theirs: true }); await slot.flush();
  assert.equal(page.uploads().at(-1).header.base, null); assert.deepEqual(server.headOf('account-2'), { theirs: true });
});

test('a guest signs in while their save is on its way: its answer, for the guest, does not stop the account', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ level: 1 }); await slot.flush();
  let answer; server.fault = request => (request.header && request.claims.aid === 'guest-1' ? new Promise(resolve => { answer = () => resolve(null); }) : null);
  slot.save({ level: 2 }); await pass(page, gap);
  page.session(account); await pass(page); answer(); await pass(page, 2 * gap);
  assert.equal(slot.status.state, 'saved'); assert.deepEqual(server.headOf('account-1'), { level: 2 });
  slot.save({ level: 3 }); await slot.flush(); assert.deepEqual(server.headOf('account-1'), { level: 3 }); assert.equal(server.forkOf('account-1'), undefined);
});

test('somebody else signs in at any moment of a load: they are given their own save, and the first person’s stays theirs', async () => {
  const other = { id: 'account-2', account: true }; let waited = 0;
  // Held at each hash and each read of this browser's copies in turn, which are all the waits after OpenGame has answered.
  for (const theirs of [{ who: 'second' }, null]) for (const unsent of [false, true]) for (let at = 1; at <= 6; at++) {
    const server = new Server(), browser = new Browser(), name = `${theirs ? 'has a save' : 'has none'}, ${unsent ? 'unsent' : 'sent'}, wait ${at}`;
    const before = await open(server, browser, account), first = before.saves.slot('main'); await loaded(first); first.save({ who: 'first' }); await first.flush();
    if (unsent) { server.fault = () => 'down'; first.save({ who: 'first, unsent' }); await turn(); } before.og.dispose(); server.fault = () => null;
    if (theirs) { const b = await open(server, new Browser(), other), s = b.saves.slot('main'); await loaded(s); s.save(theirs); await s.flush(); b.og.dispose(); }
    let n = 0, go = null; const held = new Promise(done => { go = done; }), hold = async run => { if (++n === at) await held; return run(); };
    const page = await open(server, browser, account, { beforeLoad: context => { const { digest } = context.crypto.subtle; context.crypto.subtle.digest = (...args) => hold(() => digest(...args)); } }), slot = page.saves.slot('main'), given = [];
    slot.onReplace(save => given.push(plain(save)?.data ?? null));
    let early = false; const loading = slot.load(); void loading.then(() => { early = true; }); await turn(6); const ended = early; page.session(other); await turn(6); go(); const got = plain(await loading); await pass(page, 1000);
    // A load that had ended was the first person's to have. One still going is answered for whoever is there now.
    if (!ended) { waited++; assert.deepEqual(got, { ok: true, value: got.value && { ...got.value, data: theirs } }, `${name}: the load is answered for the second`); assert.equal(Boolean(got.value), Boolean(theirs), name); }
    assert.ok(given.length > 0 && given.every(each => JSON.stringify(each) === JSON.stringify(theirs)), `${name}: given ${JSON.stringify(given)}`);
    slot.save({ who: 'second, on' }); await slot.flush();
    assert.ok(!server.kept('account-2').some(save => save?.who?.startsWith('first')), `${name}: nor sent as theirs`);
    assert.deepEqual([...browser.storage].filter(([key, raw]) => key.startsWith('og:saves:1:account-2') && raw.includes('first')), [], `${name}: nor written under their name`);
  }
  assert.ok(waited >= 4, `${waited} of them were caught in the middle`);
});

test('a guest who signs in while a newer save is being brought in can go on saving, online or not', async () => {
  for (const down of [false, true]) for (let at = 1; at <= 4; at++) {
    const server = new Server(), name = `${down ? 'offline' : 'online'}, wait ${at}`; let n = 0, go = null, on = false;
    const held = new Promise(done => { go = done; }), hold = async run => { if (on && ++n === at) await held; return run(); };
    const page = await open(server, new Browser(), guest, { beforeLoad: context => { const { digest } = context.crypto.subtle; context.crypto.subtle.digest = (...args) => hold(() => digest(...args)); } }), slot = page.saves.slot('main'), given = [];
    slot.onReplace(save => given.push(plain(save)?.data ?? null)); await loaded(slot); slot.save({ level: 1 }); await slot.flush();
    const phone = await open(server, new Browser(), guest), theirs = phone.saves.slot('main'); await loaded(theirs); theirs.save({ level: 2 }); await theirs.flush(); phone.og.dispose();
    page.hide(); page.advance(60_000); on = true; page.show(); await turn(6);
    if (down) server.fault = () => 'down'; page.session(account); await turn(6); go(); await pass(page, 1000);
    assert.equal(slot.save({ level: 3 }).ok, true, `${name}: ${JSON.stringify(given)}`);
    server.fault = () => null; await pass(page, 400_000); await slot.flush(); assert.ok(server.kept('account-1').some(save => save?.level === 3), name);
  }
});

test('a shared computer: nobody is given, or sent as, somebody else’s save', async () => {
  const server = new Server(), browser = new Browser(), other = { id: 'account-2', account: true };
  const page = await open(server, browser, { id: 'account-1', account: true }), slot = page.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save)));
  await loaded(slot); slot.save({ whose: 'the first person’s' }); await slot.flush();
  server.fault = request => (request.header ? 'down' : null);
  slot.save({ whose: 'the first person’s, unsent' });
  page.session(other);
  assert.equal(slot.save({ whose: 'the first person’s, still running' }).error, 'session_changed');
  server.fault = () => null; await pass(page, 2 * gap);
  assert.deepEqual(given, [null], 'the game is told to begin again');
  assert.equal(await loaded((await open(server, browser, other)).saves.slot('main')), null);
  // Nor when nobody answers and the browser's copies are all there is, nor to a guest.
  server.fault = () => 'down';
  for (const who of [other, guest]) assert.equal((await (await open(server, browser, who)).saves.slot('main').load()).ok, false);
  server.fault = () => null;
  assert.deepEqual(server.kept('account-2'), []); assert.deepEqual(server.kept('guest-1'), []);
  const back = await open(server, browser, { id: 'account-1', account: true }), again = back.saves.slot('main');
  assert.deepEqual((await loaded(again)).data, { whose: 'the first person’s, unsent' }, 'and it is there when they come back');
});

test('a person named by a page with no token yet is still somebody else', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser, { id: 'account-1', account: true }), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ whose: 'the first' }); await slot.flush();
  page.session(null, { player: { id: 'account-2', handle: null, ogNumber: null, signedIn: true } });
  assert.equal(slot.save({ whose: 'the first, on' }).ok, false); await pass(page, gap);
  assert.equal([...browser.storage.keys()].some(key => key.includes('account-2')), false); assert.equal(page.reloads.count, 1);
});

test('an account that did not claim this browser’s guest is not given the guest’s copy', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
  await loaded(slot); server.fault = () => 'down'; slot.save({ whose: 'the guest' }); page.og.dispose(); server.fault = () => null;
  assert.equal(await loaded((await open(server, browser, { id: 'account-2', account: true })).saves.slot('main')), null);
});

test('a save made before the page has said who is playing belongs to whoever it then names', async () => {
  const server = new Server(), page = await open(server, new Browser(), guest, { start: false }), slot = page.saves.slot('main');
  assert.equal(slot.save({ early: true }).ok, true);
  page.session(guest); await pass(page, gap);
  assert.deepEqual(server.headOf('guest-1'), { early: true });
});

// ---- Versions and limits ----------------------------------------------------------------------------

test('an older save is upgraded on the way in, and one from a newer game is left alone', async () => {
  const server = new Server(), first = await open(server, new Browser()), one = first.saves.slot('main', { version: 2 });
  await loaded(one); one.save({ gold: 5 }); await one.flush();
  const newer = await open(server, new Browser()), three = newer.saves.slot('main', { version: 3, upgrade: (data, from) => ({ coins: data.gold, from }) }), there = await loaded(three);
  assert.deepEqual([there.data, there.version], [{ coins: 5, from: 2 }, 2]);
  three.save({ coins: 6 }); await three.flush(); assert.equal(server.row('guest-1', 2).format, 3);
  const older = await open(server, new Browser()), old = older.saves.slot('main', { version: 2 });
  assert.equal((await old.load()).error, 'newer_format'); assert.equal(old.save({ gold: 0 }).error, 'newer_format');
  await pass(older, 3 * gap); assert.equal(older.uploads().length, 0); assert.equal(old.status.state, 'failed');
  assert.deepEqual(server.headOf('guest-1'), { coins: 6 });
});

test('a newer version saves elsewhere while an old one runs: the old one stops', async () => {
  const server = new Server(), page = await open(server, new Browser()), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ v: 1 }); await slot.flush();
  server.put('guest-1', page.uploads()[0].claims.sid, 'main', { id: 'other-version', base: 1, format: 2, kind: 'json' }, new TextEncoder().encode('{"v":2}'));
  slot.save({ v: 'old' }); await pass(page, 5 * gap);
  assert.deepEqual([slot.status.state, slot.status.reason, page.uploads().length], ['failed', 'newer_format', 2]); assert.deepEqual(server.headOf('guest-1'), { v: 2 });
});

test('an upgrade() that throws leaves the save as it was, and nothing replaces it', async () => {
  const server = new Server(), first = await open(server, new Browser()), one = first.saves.slot('main');
  await loaded(one); one.save({ hours: 20 }); await one.flush();
  const page = await open(server, new Browser()), slot = page.saves.slot('main', { version: 2, upgrade: () => { throw new Error('no field gold'); } }), result = await slot.load();
  assert.equal(result.error, 'upgrade_failed'); assert.match(result.reason, /no field gold/);
  assert.equal(slot.save({ hours: 0 }).ok, false); await pass(page, 2 * gap); assert.deepEqual(server.kept('guest-1'), [{ hours: 20 }]);
});

test('an upgrade() that never finishes is one that failed', async () => {
  const server = new Server(), first = await open(server, new Browser()), one = first.saves.slot('main');
  await loaded(one); one.save({ hours: 20 }); await one.flush();
  const page = await open(server, new Browser()), loading = page.saves.slot('main', { version: 2, upgrade: () => new Promise(() => {}) }).load();
  await pass(page, 3 * limits.platform.sdk.scoreRequestTimeoutMs); assert.equal((await loading).error, 'upgrade_failed');
});

test('no room left: it stays here and says so, and the next smaller save goes up', async () => {
  for (const error of ['quota', 'slots_full', 'too_large']) {
    const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main');
    await loaded(slot);
    server.fault = request => (request.data?.length > 20 ? { status: 413, body: { error, bytes: 9, bytesMax: 8 } } : null);
    slot.save({ long: 'x'.repeat(40) }); await pass(page, 10 * gap);
    assert.deepEqual([slot.status.state, slot.status.reason, page.uploads().length], ['full', error, 1], 'not sent again by a timer');
    assert.equal((await slot.flush()).error, error); assert.equal(unsent(browser).length, 1);
    const before = page.uploads().length;
    for (let i = 0; i < 60; i++) { slot.save({ long: 'y'.repeat(40) + i }); await pass(page, 1000); }
    assert.ok(page.uploads().length - before <= 4, 'nor over and over by an autosave'); assert.equal(slot.status.state, 'full');
    slot.save({ s: 1 }); await pass(page, gap); assert.deepEqual(server.headOf('guest-1'), { s: 1 });
  }
});

test('a save over the limit is refused at once and kept here, and one of ten megabytes is ordinary', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser), slot = page.saves.slot('main'), slot2 = page.saves.slot('big');
  await loaded(slot);
  const over = new Uint8Array(caps.saveBytesMax + 1).fill(1), result = slot.save(over);
  assert.equal(result.error, 'too_large'); await pass(page, 2 * gap); assert.equal(page.uploads().length, 0); assert.equal(slot.status.state, 'full');
  const next = await open(server, browser); assert.equal((await next.saves.slot('main').load()).value.data.length, over.length);
  const big = new Uint8Array(10 * 1024 * 1024).map((_, i) => i * 31); await loaded(slot2); assert.equal(slot2.save(big).ok, true); await slot2.flush();
  assert.equal(browser.storage.size < 5 && [...browser.storage.values()].every(value => value.length < 1000), true, 'and none of it is in localStorage');
  const got = (await (await open(server, new Browser())).saves.slot('big').load()).value.data;
  assert.equal(got.length, big.length); assert.ok(Buffer.from(got).equals(Buffer.from(big)));
});

test('a large save made as the page closes is in localStorage when it fits, since IndexedDB may not get to finish', async () => {
  const browser = new Browser(), server = new Server(), page = await open(server, browser), slot = page.saves.slot('main'), data = { map: 'x'.repeat(caps.keepaliveBytesMax * 2) };
  await loaded(slot); server.fault = () => 'down'; page.hide();
  slot.save(data); assert.equal(unsent(browser).length, 1, 'nothing was awaited'); page.og.dispose();
  server.fault = () => null; assert.equal((await loaded((await open(server, browser)).saves.slot('main'))).data.map.length, data.map.length);
});

test('storage blocked: the cloud still has everything; storage full: IndexedDB has it', async () => {
  const server = new Server(), browser = new Browser(); browser.indexedDB.fail = true;
  const page = await open(server, browser, guest, { blocked: true }), slot = page.saves.slot('main');
  await loaded(slot); assert.equal(slot.save({ level: 1 }).ok, true); assert.equal((await slot.flush()).ok, true);
  slot.save({ level: 2 }); assert.deepEqual((await loaded(slot)).data, { level: 2 }, 'and this page still knows its own'); await slot.flush(); assert.deepEqual(server.headOf('guest-1'), { level: 2 });
  // With no cloud either, it says that it is nowhere but in memory.
  const alone = await open(server, browser, guest, { blocked: true, offered: false }), only = alone.saves.slot('main');
  await only.load(); only.save({ a: 1 }); await turn(); assert.equal(only.status.state, 'failed'); assert.equal((await only.flush()).error, 'storage_unavailable');
  const full = new Browser(), crowded = await open(server, full, { id: 'guest-2' }, { beforeLoad: context => { context.window.localStorage.setItem = () => { throw new Error('QuotaExceededError'); }; } }), kept = crowded.saves.slot('main');
  await loaded(kept); server.fault = () => 'down'; kept.save({ level: 9 }); await turn(); crowded.og.dispose(); server.fault = () => null;
  assert.deepEqual((await loaded((await open(server, full, { id: 'guest-2' })).saves.slot('main'))).data, { level: 9 });
});

test('IndexedDB that never answers does not keep a game from starting', async () => {
  const server = new Server(), browser = new Browser(); browser.indexedDB.opens = false;
  const page = await open(server, browser), loading = page.saves.slot('main').load();
  await pass(page, limits.platform.sdk.scoreRequestTimeoutMs + 500);
  assert.deepEqual(plain(await loading), { ok: true, value: null });
});

// ---- Without cloud saves ----------------------------------------------------------------------------

test('where the page does not offer them, saves stay in this browser and nothing is asked of anybody', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser, { id: 'visit-1' }, { offered: false }), slot = page.saves.slot('main');
  assert.equal(await loaded(slot), null); slot.save({ level: 5 }); assert.deepEqual(plain(await slot.flush()), { ok: true });
  assert.equal(slot.status.state, 'browser'); assert.ok(page.states().every(({ state }) => state === 'browser')); assert.equal(server.requests.length, 0);
  // An embed names a new guest each visit.
  const next = await open(server, browser, { id: 'visit-2' }, { offered: false }), there = await loaded(next.saves.slot('main'));
  assert.deepEqual([there.data, there.from], [{ level: 5 }, 'browser']); assert.equal(plain(await next.saves.list()).value.length, 1);
  // And the day the page does offer them, the first load takes them up.
  const later = await open(server, browser), again = later.saves.slot('main'); assert.deepEqual((await loaded(again)).data, { level: 5 });
  await again.flush(); assert.deepEqual(server.headOf('guest-1'), { level: 5 });
});

test('a page nobody frames keeps saves in this browser too', async () => {
  const browser = new Browser(), at = { embedded: false, origin: 'https://example.com/game/', beforeLoad: context => { delete context.window.__OG_DEV__; } };
  const page = await open(new Server(), browser, guest, at), slot = page.saves.slot('main');
  assert.equal(await loaded(slot), null); slot.save({ level: 1 }); assert.equal((await slot.flush()).ok, true);
  assert.deepEqual((await loaded((await open(new Server(), browser, guest, at)).saves.slot('main'))).data, { level: 1 });
});

test('the local mock keeps them here, moves a guest’s to the account, and shows each state on request', async () => {
  const at = search => ({ embedded: false, origin: `http://localhost:4592/game/${search}`, console: { info() {}, debug() {}, warn() {} } }), browser = new Browser(), server = new Server();
  const page = await open(server, browser, guest, at('')), slot = page.saves.slot('main');
  assert.equal(await loaded(slot), null); slot.save({ level: 1 }); await slot.flush(); assert.equal(slot.status.state, 'browser');
  page.og.player.requestSignIn(); await turn(); slot.save({ level: 2 }); await slot.flush();
  assert.deepEqual((await loaded((await open(server, browser, guest, at('?og-dev-player=signed-in'))).saves.slot('main'))).data, { level: 2 });
  assert.equal(await loaded((await open(server, browser, guest, { ...at(''), origin: 'http://localhost:4592/another/' })).saves.slot('main')), null, 'another game on the same localhost');

  for (const [mode, state] of [['offline', 'waiting'], ['full', 'full'], ['moved', 'moved'], ['conflict', 'saved']]) {
    const dev = await open(server, new Browser(), guest, at(`?og-dev-saves=${mode}`)), one = dev.saves.slot('main'); await one.load();
    one.save({ level: 1 }); await pass(dev, gap); one.save({ level: 2 }); await pass(dev, 2 * gap);
    assert.equal(one.status.state, state, mode);
  }
  const dev = await open(server, new Browser(), guest, at('?og-dev-saves=conflict')), given = [], one = dev.saves.slot('main', { merge: (a, b) => ({ level: Math.max(a.level, b.level), merged: true }) });
  one.onReplace(save => given.push(plain(save).data)); await one.load(); one.save({ level: 1 }); await pass(dev, gap); one.save({ level: 2 }); await pass(dev, 2 * gap);
  assert.deepEqual(given, [{ level: 2, merged: true }]); assert.equal(one.status.state, 'saved');
  assert.equal(server.requests.length, 0);
});

test('an SDK core from before saves existed is an older page: they stay in this browser', async () => {
  const browser = new Browser(), server = new Server(), page = await open(server, browser, guest, { start: false });
  page.og.grant = undefined; const ready = page.og.init(); page.session(guest); await ready; const slot = page.saves.slot('main');
  assert.equal((await slot.load()).ok, false); assert.equal(slot.save({ level: 1 }).ok, true); await pass(page, gap); assert.equal(server.requests.length, 0);
  assert.equal(unsent(browser).length, 1);
});

// ---- The files --------------------------------------------------------------------------------------

test('the entry shares the core, fits its budget, and one page has one copy of it', async () => {
  const read = name => readFileSync(new URL(`../dist/${name}`, import.meta.url), 'utf8'), entry = read('saves.js'), size = JSON.parse(read('size.json'));
  assert.deepEqual([...entry.matchAll(/from\s*["']([^"']+)["']/g)].map(match => match[1]), ['./index.js']);
  assert.equal(size.savesGzipBytes, gzipSync(entry).byteLength); assert.ok(size.savesGzipBytes <= limits.platform.sdk.savesGzipBytesMax);
  assert.doesNotMatch(entry, /__SAVES_CONFIG__|__SDK_CONFIG__/);
  for (const name of ['saves.d.ts', 'stats.d.ts', 'saves-link.d.ts', 'saves-store.d.ts', 'saves-dev.d.ts']) assert.doesNotMatch(read(name).replace(/\/\*[\s\S]*?\*\//g, ''), /@opengame\/shared/, `${name} names a workspace package`);
  const page = await open(new Server(), new Browser()), before = page.global.saves; page.reload(); assert.equal(page.global.saves, before);
  assert.equal(page.listeners.get('pagehide')?.size ?? 0, 1, 'and a game that saves nothing has nothing listening for it');
});

// ---- What a review of the rules without a question found (31 Dec 2026) ------------------------------

test('everything played while a page had stopped is kept, and not only the save that stopped it', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data));
  await loaded(slot); slot.save({ at: 'start' }); await slot.flush();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main'); await loaded(theirs); theirs.save({ at: 'phone' }); await theirs.flush();
  for (let lap = 0; lap < 60; lap++) { slot.save({ lap }); await pass(page, gap); }
  assert.equal(slot.status.state, 'moved');
  page.fire('focus'); await pass(page, 2 * gap);
  assert.deepEqual(given, [{ at: 'phone' }]);
  assert.ok(server.kept('account-1').some(save => save.lap === 59), 'the last of what was played here');
});

test('play that went on after the connection dropped in the middle of a clash is kept', async () => {
  const { server, laptop, mine } = await apart(), given = [];
  mine.onReplace(save => given.push(plain(save).data));
  server.fault = request => (request.path.endsWith('/load') ? 'down' : null);
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, gap);
  server.fault = () => 'down';
  for (let lap = 0; lap < 20; lap++) { mine.save({ coins: 3, at: `offline ${lap}` }); await pass(laptop, gap); }
  server.fault = () => null; laptop.fire('online'); await pass(laptop, 600_000);
  assert.deepEqual([given, mine.status.state], [[{ coins: 5, at: 'phone' }], 'saved']);
  assert.ok(server.kept('account-1').some(save => save.at === 'offline 19'));
});

test('with nowhere to send it, what a newer save takes the place of stays in this browser for the next visit', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser, account), slot = page.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data));
  await loaded(slot); slot.save({ at: 'start' }); await slot.flush();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main'); await loaded(theirs); theirs.save({ at: 'phone' }); await theirs.flush();
  slot.save({ at: 'refused' }); await pass(page, gap); slot.save({ at: 'since' });
  server.fault = request => (request.header ? { status: 503, body: { error: 'unavailable', reason: 'read_only' } } : null);
  page.advance(60_000); page.fire('pointermove'); await pass(page, gap);
  assert.deepEqual([given, unsent(browser)], [[{ at: 'phone' }], [{ at: 'since' }]]);
  server.fault = () => null; page.og.dispose();
  const next = await open(server, browser, account); assert.deepEqual((await loaded(next.saves.slot('main'))).data, { at: 'phone' }); await pass(next);
  assert.ok(server.kept('account-1').some(save => save.at === 'since')); assert.deepEqual(unsent(browser), []);
});

test('a game that saves before it loads is not started again and again by a save that was put back', async () => {
  const server = new Server(), first = await open(server, new Browser(), account), one = first.saves.slot('main');
  await loaded(one); one.save({ hours: 20 }); await one.flush(); await pass(first, gap); one.save({ hours: 21 }); await one.flush(); server.restore('account-1', 1); first.og.dispose();
  const page = await open(server, new Browser(), account), slot = page.saves.slot('main');
  slot.save({ hours: 0 }); await pass(page, 6 * gap);
  assert.deepEqual([page.reloads.count, slot.status.reason, server.headOf('account-1')], [0, 'not_loaded', { hours: 20 }]);
});

test('a later save sent under the id of a refusal nobody heard is kept as well', async () => {
  for (const reopen of [false, true]) {
    const { server, laptop, mine } = await apart();
    mine.onReplace(() => {});
    server.fault = request => (request.header ? 'lost' : null);
    mine.save({ coins: 3, at: 'first' }); await pass(laptop, gap); server.fault = () => 'down';
    mine.save({ coins: 3, at: 'last' }); await pass(laptop, gap); server.fault = () => null;
    if (reopen) { laptop.hide(); laptop.og.dispose(); } else { laptop.fire('online'); }
    await pass(laptop, 600_000);
    const kept = server.kept('account-1').map(save => save.at);
    assert.ok(kept.includes('first') && kept.includes('last'), `${reopen}: ${kept}`);
    assert.deepEqual(server.headOf('account-1'), { coins: 5, at: 'phone' });
  }
});

test('load() called again while nothing can be sent does not write over what was not', async () => {
  const server = new Server(), browser = new Browser(), page = await open(server, browser, account), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ at: 'start' }); await slot.flush();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main'); await loaded(theirs); theirs.save({ at: 'phone' }); await theirs.flush();
  server.fault = request => (request.header ? { status: 503, body: { error: 'unavailable', reason: 'read_only' } } : null);
  slot.save({ at: 'twenty hours' }); await pass(page, gap);
  assert.deepEqual((await loaded(slot)).data, { at: 'phone' });
  assert.deepEqual(unsent(browser), [{ at: 'twenty hours' }]);
});

test('a player asked by their game is asked once, however often the game saves while they decide', async () => {
  for (const keep of ['mine', 'theirs']) {
    let answer, asked = 0; const given = [], { server, laptop, mine } = await apart({ merge: (a, b) => { asked++; return new Promise(resolve => { answer = () => resolve(keep === 'mine' ? a : b); }); } });
    mine.onReplace(save => given.push(plain(save).data));
    mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, gap);
    for (let lap = 0; lap < 12; lap++) { mine.save({ coins: 3, at: `lap ${lap}` }); await pass(laptop, gap); }
    answer(); await pass(laptop, 2 * gap);
    assert.deepEqual([asked, server.headOf('account-1').at, given.at(-1).at, mine.status.state], [1, keep === 'mine' ? 'lap 11' : 'phone', keep === 'mine' ? 'lap 11' : 'phone', 'saved'], keep);
    const kept = server.kept('account-1').map(save => save.at); assert.ok(kept.includes('lap 11') && kept.includes('phone'), `${keep}: ${kept}`);
  }
});

test('each slot of a game goes on with the player, and one played with a pad does too', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slots = ['one', 'two'].map(name => page.saves.slot(name)), pad = { mapping: 'standard', buttons: [{ pressed: true }], axes: [0, 0] };
  for (const slot of slots) { slot.onReplace(() => {}); await loaded(slot); slot.save({ n: 0 }); await slot.flush(); }
  const phone = await open(server, new Browser(), account); for (const name of ['one', 'two']) await loaded(phone.saves.slot(name));
  await pass(page, 20_000); page.win.navigator.getGamepads = () => [null, pad];
  for (let n = 1; n < 8; n++) { for (const slot of slots) slot.save({ n }); await pass(page, gap); }
  for (const [i, name] of ['one', 'two'].entries()) assert.deepEqual([slots[i].status.state, server.headOf('account-1', name).n >= 6], ['saved', true], name);
});

test('a slot saved before it was loaded saves again after a load, even one nobody answered', async () => {
  const server = new Server(), old = await open(server, new Browser(), account), first = old.saves.slot('main'); await loaded(first); first.save({ hours: 20 }); await first.flush(); old.og.dispose();
  server.player('account-1').slots.get('main').until = 0;
  const page = await open(server, new Browser(), account), slot = page.saves.slot('main'), given = []; slot.onReplace(save => given.push(plain(save).data));
  slot.save({ hours: 0 }); await pass(page, 2 * gap); assert.equal(slot.status.reason, 'not_loaded');
  server.fault = () => 'down'; await slot.load(); server.fault = () => null; page.fire('online'); await pass(page, 60_000);
  assert.deepEqual([given, slot.status.state], [[{ hours: 20 }], 'saved']);
  slot.save({ hours: 21 }); await slot.flush(); assert.deepEqual(server.headOf('account-1'), { hours: 21 });
});

/** The laptop has stopped for a phone that has saved since, and has gone on playing. `slow` holds up its next load. */
async function stopped(options = {}, more = {}) {
  const server = new Server(), browser = new Browser(), page = await open(server, browser, account, more), slot = page.saves.slot('main', options), given = [];
  slot.onReplace(save => given.push(plain(save)?.data ?? null));
  await loaded(slot); slot.save({ level: 3, gold: 0, at: 'start' }); await slot.flush();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main', options); await loaded(theirs); await pass(phone, gap); theirs.save({ level: 3, gold: 500, at: 'phone' }); await theirs.flush();
  slot.save({ level: 3, gold: 0, at: 'refused' }); await pass(page, gap); assert.equal(slot.status.state, 'moved');
  slot.save({ level: 3, gold: 0, at: 'since' });
  return { server, browser, page, slot, given, phone, theirs };
}

test('what is played while the newest is on its way is accepted, and kept', async () => {
  const { server, page, slot, given } = await stopped(); let answer;
  server.fault = request => (request.path.endsWith('/load') ? new Promise(resolve => { answer = () => resolve(null); }) : null);
  page.fire('focus'); page.advance(60_000); page.fire('pointermove'); await pass(page);
  for (let lap = 0; lap < 9; lap++) { assert.equal(slot.save({ level: 3, gold: 0, at: `lap ${lap}` }).ok, true, `lap ${lap}`); await pass(page, 1000); }
  server.fault = () => null; answer(); await pass(page, 2 * gap);
  assert.equal(given.at(-1).at, 'phone'); assert.ok(server.kept('account-1').some(save => save.at === 'lap 8'));
});

test('somebody else signing in while a save is being put aside is never given it', async () => {
  const { server, page, slot } = await stopped({}, { blocked: true }); let answer;
  server.fault = request => (request.header?.id && request.claims.aid === 'account-1' ? new Promise(resolve => { answer = () => resolve(null); }) : null);
  page.advance(60_000); page.fire('pointermove'); await pass(page);
  page.session({ id: 'account-2', account: true }); slot.save({ at: 'the first player' }); answer?.(); await pass(page, 4 * gap);
  assert.deepEqual(server.kept('account-2').filter(save => save.at), []);
});

test('a save that was put aside is never merged into what came after it', async () => {
  const best = { merge: (a, b) => (a.level >= b.level ? a : b) }, { server, browser, page, theirs, phone } = await stopped(best);
  server.fault = request => (request.header ? { status: 503, body: { error: 'unavailable', reason: 'busy' } } : null);
  page.advance(60_000); page.fire('pointermove'); await pass(page, gap); page.og.dispose(); server.fault = () => null;
  void theirs; void phone;
  const next = await open(server, browser, account), slot = next.saves.slot('main', best); assert.equal((await loaded(slot)).data.gold, 500); await pass(next, 2 * gap);
  assert.deepEqual([server.headOf('account-1').gold, server.forkOf('account-1')], [500, undefined]);
  assert.ok(server.kept('account-1').some(save => save.at === 'since'));
});

test('a merge that is worked out is made again for what was saved meanwhile, even one that changes what it is given', async () => {
  const later = () => new Promise(resolve => setImmediate(resolve)); let made = 0;
  const { server, laptop, mine } = await apart({ merge: async (a, b) => { made++; await later(); if (made === 1) mine.save({ coins: 900, at: 'laptop, later' }); a.coins = Math.max(a.coins, b.coins); return a; } }), given = [];
  mine.onReplace(save => given.push(plain(save).data));
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, 2 * gap); await mine.flush();
  assert.deepEqual([made, server.headOf('account-1')], [2, { coins: 900, at: 'laptop, later' }]);
});

test('clearing the slot while a player decides, and then keeping this one, is an empty slot', async () => {
  let answer; const given = [], { server, laptop, mine } = await apart({ merge: a => new Promise(resolve => { answer = () => resolve(a); }) });
  mine.onReplace(save => given.push(plain(save)));
  mine.save({ coins: 3, at: 'laptop' }); await pass(laptop, 2 * gap); mine.clear(); await pass(laptop, gap); answer(); await pass(laptop, 2 * gap);
  assert.deepEqual([given.at(-1), server.headOf('account-1')], [null, null]);
});

test('a pad that rests with an axis at one end is nobody playing', async () => {
  const { page, slot, given } = await stopped(); page.win.navigator.getGamepads = () => [{ mapping: '', buttons: [{ pressed: true }], axes: [0, 0, -1, 1.28] }];
  for (let n = 0; n < 20; n++) { await pass(page, gap); slot.save({ level: 3, gold: n, at: 'by itself' }); }
  assert.deepEqual([slot.status.state, given], ['moved', []]);
});

test('two tabs that went on from one unsent copy have its id between them, and neither takes the other\u2019s answer for its own', async () => {
  const server = new Server(), browser = new Browser(), one = await open(server, browser, account), slot = one.saves.slot('main'), given = [];
  slot.onReplace(save => given.push(plain(save).data.at)); await loaded(slot); slot.save({ at: 'start' }); await slot.flush();
  server.fault = () => 'down'; slot.save({ at: 'unsent' }); await pass(one, 1000);
  const two = await open(server, browser, account), other = two.saves.slot('main'); assert.equal((await loaded(other)).data.at, 'unsent');
  slot.save({ at: 'first tab' }); server.fault = () => null; other.save({ at: 'second tab' }); two.fire('online'); await pass(two, 60_000);
  one.fire('online'); await pass(one, 600_000);
  assert.ok(['first tab', 'second tab'].every(at => server.kept('account-1').some(save => save.at === at)), JSON.stringify(server.kept('account-1')));
});

// ---- What real browsers and Cloudflare itself found (31 Dec 2026) ----------------------------------

test('a computer that wakes with no connection is given what was played elsewhere once it has one, saves and stats', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main'), given = [], told = [];
  server.declared = [{ key: 'xp', op: 'add' }];
  slot.onReplace(save => given.push(plain(save).data)); page.stats.onChange(now => told.push(now.xp ?? 0));
  await loaded(slot); slot.save({ at: 'laptop' }); await slot.flush(); page.stats.add('xp', 1); await page.stats.flush();
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main');
  await loaded(theirs); theirs.save({ at: 'phone' }); await theirs.flush(); phone.stats.add('xp', 10); await phone.stats.flush();
  await pass(page, 20_000); server.fault = () => 'down'; page.fire('focus'); await pass(page, 2000);
  assert.deepEqual(given, []);
  server.fault = () => null; await pass(page, 5000);
  assert.deepEqual(given, [{ at: 'phone' }], 'nobody pressed or saved anything');
  assert.equal(told.at(-1), 11);
});

test('and a connection that stays down is asked five times and then left alone', async () => {
  const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main');
  await loaded(slot); slot.save({ at: 'laptop' }); await slot.flush(); await pass(page, 20_000);
  let asked = 0; server.fault = request => { if (request.path.endsWith('/load')) asked++; return 'down'; };
  page.fire('focus'); await pass(page, 600_000);
  assert.equal(asked, 5);
});

test('they quit while the save before is still on its way, and the last one is there on their other computer', async () => {
  for (const [name, options] of [['a simple game', {}], ['a game that merges', { merge: mine => mine }]]) {
    const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main', options);
    await loaded(slot); slot.save({ coins: 1 }); await slot.flush();
    let arrive; const held = new Promise(done => { arrive = done; });
    slot.save({ coins: 2 }); server.fault = () => held; await pass(page, gap); // Uploading, and nobody has answered.
    slot.save({ coins: 3 }); page.hide(); page.og.dispose();
    server.fault = () => null; arrive(null); await turn(20);
    assert.deepEqual(server.headOf('account-1'), { coins: 3 }, name);
    assert.deepEqual((await loaded((await open(server, new Browser(), account)).saves.slot('main', options))).data, { coins: 3 }, name);
    assert.deepEqual(server.kept('account-1').map(save => save.coins).sort(), [1, 2, 3], `${name}: each once`);
  }
});

test('and a page that was only hidden goes on as if nothing had happened, whichever answers were lost', async () => {
  for (const lost of [[], ['first'], ['second'], ['first', 'second']]) {
    const server = new Server(), page = await open(server, new Browser(), account), slot = page.saves.slot('main'), given = [];
    slot.onReplace(save => given.push(plain(save).data));
    await loaded(slot); slot.save({ coins: 1 }); await slot.flush();
    let n = 0; server.fault = async request => { if (!request.path.endsWith('/main') || ++n > 2) return null; const which = n === 1 ? 'first' : 'second'; await turn(3 * n); return lost.includes(which) ? 'lost' : null; };
    slot.save({ coins: 2 }); await pass(page, gap, 1); slot.save({ coins: 3 }); page.hide(); await turn(20);
    page.show(); slot.save({ coins: 4 }); await pass(page, 20 * gap); await slot.flush();
    const why = lost.join(' and ') || 'none';
    assert.equal(slot.status.state, 'saved', why); assert.deepEqual(server.headOf('account-1'), { coins: 4 }, why); assert.deepEqual(given, [], why);
  }
});

// ---- What a review of that found (31 Dec 2026) ------------------------------------------------------

/** One page with coins 1 saved, and a say over each upload it makes from there: `before` it arrives, and what becomes
 *  of the answer `after`. A promise is waited for; 'down' never arrives and 'lost' is never heard. */
async function upload(options = {}, listens = true) {
  const server = new Server(), browser = new Browser(), real = server.fetch.bind(server), plan = { each: null, n: 0 };
  server.fetch = async (url, init) => {
    const own = plan.each && init.method === 'POST' && new URL(url).pathname.endsWith('/v1/saves/main') ? plan.each(++plan.n) ?? {} : {};
    if (own.before === 'down') throw new TypeError('no connection');
    if (await own.before === 'down') throw new TypeError('no connection');
    const answer = await real(url, init);
    if (own.after === 'lost') throw new TypeError('no connection');
    await own.after; return answer;
  };
  const page = await open(server, browser, account), slot = page.saves.slot('main', options), given = [];
  if (listens) slot.onReplace(save => given.push(plain(save)?.data));
  await slot.load(); slot.save({ coins: 1 }); await slot.flush();
  return { server, browser, page, slot, given, plan };
}
const held = () => { let go; const wait = new Promise(done => { go = done; }); return { wait, go }; };
const GAMES = [['a simple game', {}], ['a game that merges', { merge: (a, b) => (a.coins >= b.coins ? a : b) }], ['a game that will not merge', { merge: () => null }]];

test('hidden on a bad connection: the first upload is stored and unheard, the second never arrives, and the game plays on', async () => {
  for (const [name, options] of GAMES) for (const listens of [true, false]) {
    const { server, page, slot, given, plan } = await upload(options, listens);
    plan.each = n => (n === 1 ? { after: 'lost' } : n === 2 ? { before: 'down' } : null);
    slot.save({ coins: 2 }); await pass(page, gap); slot.save({ coins: 3 }); page.hide(); await turn(20); page.show(); await pass(page, 20 * gap);
    assert.deepEqual([server.headOf('account-1'), given, page.reloads.count, slot.status.state], [{ coins: 3 }, [], 0, 'saved'], name);
  }
});

test('a save made after the page was hidden is the one they find, whichever way it was made', async () => {
  const ways = { 'as it hides': async () => {}, 'hidden twice': async page => { page.show(); }, 'while hidden': async page => { await turn(5); void page; } };
  for (const [name, options] of GAMES) for (const [way, between] of Object.entries(ways)) {
    const { server, browser, page, slot, plan } = await upload(options), first = held();
    plan.each = n => (n === 1 ? { before: first.wait } : null);
    slot.save({ coins: 2 }); await pass(page, gap); slot.save({ coins: 3 }); page.hide(); await between(page);
    slot.save({ coins: 4 }); if (way === 'hidden twice') page.hide(); page.og.dispose();
    first.go(); await turn(20); plan.each = null;
    const again = await open(server, browser, account);
    assert.deepEqual((await loaded(again.saves.slot('main', options))).data, { coins: 4 }, `${name}, ${way}`);
    await pass(again, 20 * gap); assert.deepEqual(server.headOf('account-1'), { coins: 4 }, `${name}, ${way}`);
  }
});

test('the second upload arrives first: the page is not given its own older save, and there is no second line of play', async () => {
  for (const [name, options] of GAMES) for (const listens of [true, false]) for (const more of [true, false]) {
    const { server, page, slot, given, plan } = await upload(options, listens), first = held();
    plan.each = n => (n === 1 ? { before: first.wait } : null);
    slot.save({ coins: 2 }); await pass(page, gap); slot.save({ coins: 3 }); page.hide(); await turn(20); page.show();
    if (more) slot.save({ coins: 4 });
    first.go(); await turn(20); await pass(page, 20 * gap);
    assert.deepEqual([server.headOf('account-1'), server.forkOf('account-1') ?? null, given, page.reloads.count], [{ coins: more ? 4 : 3 }, null, [], 0], name);
    assert.ok(server.kept('account-1').some(save => save.coins === 2), 'and the older one is in the history');
  }
});

test('a save made after a merge that is still on its way goes on from the merge, and nobody is asked twice', async () => {
  const asked = [], merge = (mine, theirs) => { asked.push([mine.coins, theirs.coins]); return mine.coins >= theirs.coins ? mine : theirs; };
  const { server, page, slot, given } = await upload({ merge }), first = held(), real = server.fetch; await pass(page, 1000);
  // Their phone went on from the first save too, a while ago.
  server.put('account-1', 'phone', 'main', { id: 'phone-upload-1', base: 1, format: 1, kind: 'json', joins: true, takeover: true }, new TextEncoder().encode('{"coins":3}'));
  server.player('account-1').slots.get('main').until = 0;
  let merging = 0;
  server.fetch = async (url, init) => { const merges = init.body && Buffer.from(init.body).toString().split('\n')[0].includes('"merges"'), answer = await real(url, init); if (merges && ++merging === 1) await first.wait; return answer; };
  slot.save({ coins: 6 }); for (let i = 0; i < 80 && !merging; i++) await pass(page, 1000);
  assert.deepEqual([merging, asked], [1, [[6, 3]]], 'the merge is on its way');
  slot.save({ coins: 9 }); page.hide(); await turn(8);
  assert.deepEqual([server.headOf('account-1'), server.forkOf('account-1') ?? null], [{ coins: 9 }, null], 'and would be there had the page closed');
  first.go(); await turn(8); page.show(); await pass(page, 20 * gap);
  assert.deepEqual([server.headOf('account-1'), server.forkOf('account-1') ?? null, asked.length, given, slot.status.state], [{ coins: 9 }, null, 1, [{ coins: 6 }], 'saved']);
});

// ---- And what a third one found --------------------------------------------------------------------

/** `upload`, closed with coins 2 stored and unheard, and coins 3 made as it went, which is `then`. */
async function closedUnheard(options, then = 'down') {
  const world = await upload(options); await pass(world.page, gap); const stuck = held();
  world.plan.each = n => (n === 1 ? { after: stuck.wait } : n === 2 ? (then === 'down' ? { before: 'down' } : { after: 'lost' }) : null); world.plan.n = 0;
  world.slot.save({ coins: 2 }); await pass(world.page, gap); world.slot.save({ coins: 3 }); world.page.hide(); await turn(20); world.page.og.dispose(); world.plan.each = null;
  return world;
}

test('the same play reached on another device is the same save, and nobody is asked about it', async () => {
  for (const [name, options] of GAMES) for (const listens of [true, false]) {
    let asked = 0; const { server, browser } = await closedUnheard(options), own = options.merge ? { merge: (a, b) => { asked++; return options.merge(a, b); } } : {};
    const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main'); assert.deepEqual((await loaded(theirs)).data, { coins: 2 }); theirs.save({ coins: 3 }); await theirs.flush(); phone.hide(); phone.og.dispose();
    const again = await open(server, browser, account), slot = again.saves.slot('main', own), given = []; if (listens) slot.onReplace(save => given.push(plain(save)?.data));
    assert.deepEqual((await loaded(slot)).data, { coins: 3 }, name); await pass(again, 10 * gap);
    assert.deepEqual([asked, given, again.reloads.count, slot.status.state, server.headOf('account-1')], [0, [], 0, 'saved', { coins: 3 }], name);
  }
});

test('a page under its poster takes nothing from the phone, whatever it finds unsent', async () => {
  const { server, browser } = await closedUnheard({}, 'lost'), phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main'); await theirs.load();
  const again = await open(server, browser, account, { held: true }); await again.saves.slot('main').load(); await pass(again, 2 * gap);
  await pass(phone, 60_000); theirs.save({ coins: 4 }); await pass(phone, gap);
  assert.deepEqual([theirs.status.state, server.headOf('account-1')], ['saved', { coins: 4 }]);
});

test('a tab opened from another’s unsent copy is not taken for it once they are back at the first', async () => {
  for (const [name, options] of GAMES.slice(0, 2)) {
    let asked = 0; const own = options.merge ? { merge: a => { asked++; return a; } } : {}, { server, browser, page, slot, plan } = await upload(own); await pass(page, gap);
    plan.each = n => (n === 1 ? { after: 'lost' } : null); plan.n = 0; slot.save({ coins: 2 }); await pass(page, 100);
    const second = await open(server, browser, account), other = second.saves.slot('main', own), given = []; other.onReplace(save => given.push(plain(save)?.data)); assert.deepEqual((await loaded(other)).data, { coins: 2 }); await pass(second, gap);
    await pass(page, 20_000); page.fire('keydown'); slot.save({ coins: 5 }); await pass(page, 3 * gap); assert.equal(slot.status.state, 'saved');
    other.save({ coins: 2, clock: 1 }); await pass(second, 2 * gap); await pass(page, 60_000); slot.save({ coins: 6 }); await pass(page, 2 * gap);
    assert.deepEqual([asked, slot.status.state, other.status.state, server.headOf('account-1')], [0, 'saved', 'moved', { coins: 6 }], name);
  }
});

test('a tab in the background that tries again takes nothing from the one being played', async () => {
  const { server, browser, page, slot, plan } = await upload(); await pass(page, gap); let down = true;
  plan.each = () => (down ? { before: 'down' } : null); slot.save({ coins: 2 }); await pass(page, 100); down = false;
  const second = await open(server, browser, account), other = second.saves.slot('main'); assert.deepEqual((await loaded(other)).data, { coins: 2 }); await pass(second, gap);
  await pass(page, 60_000); await pass(second, 60_000); other.save({ coins: 3 }); await pass(second, gap);
  assert.deepEqual([other.status.state, server.headOf('account-1')], ['saved', { coins: 3 }]);
});

test('a guest whose last saves nobody heard about has the last of them once signed in, on this visit or the next', async () => {
  for (const [name, options] of GAMES) for (const stays of [true, false]) {
    let asked = 0; const own = options.merge ? { merge: (a, b) => { asked++; return options.merge(a, b); } } : {}, server = new Server(), browser = new Browser(), stuck = held(), real = server.fetch.bind(server); let n = 0;
    let page = await open(server, browser, { id: 'guest-1' }), slot = page.saves.slot('main', own); const given = []; slot.onReplace(save => given.push(plain(save)?.data)); await slot.load(); slot.save({ coins: 1 }); await slot.flush(); await pass(page, gap);
    server.fetch = async (url, init) => { const put = init.method === 'POST' && new URL(url).pathname.endsWith('/v1/saves/main'), at = put ? ++n : 0; if (at === 2) throw new TypeError('no connection'); const answer = await real(url, init); if (at === 1) await stuck.wait; return answer; };
    slot.save({ coins: 2 }); await pass(page, 100); slot.save({ coins: 3 }); page.hide(); await turn(20);
    if (stays) { page.show(); page.session(account); await turn(20); stuck.go(); }
    else { page.og.dispose(); page = await open(server, browser, account); slot = page.saves.slot('main', own); assert.deepEqual((await loaded(slot)).data, { coins: 3 }, name); }
    await pass(page, 10 * gap);
    assert.deepEqual([asked, given, server.headOf('account-1'), server.forkOf('account-1') ?? null, slot.status.state], [0, [], { coins: 3 }, null, 'saved'], `${name}, ${stays ? 'this visit' : 'the next'}`);
  }
});

test('a first save that was cleared before it arrived stays cleared', async () => {
  const server = new Server(), browser = new Browser(), first = held(), real = server.fetch.bind(server), page = await open(server, browser, account), slot = page.saves.slot('main'); let n = 0; await slot.load();
  server.fetch = async (url, init) => { const put = init.method === 'POST' && new URL(url).pathname.endsWith('/v1/saves/main'), at = put ? ++n : 0; if (at === 1) await first.wait; if (at === 2) throw new TypeError('no connection'); return real(url, init); };
  slot.save({ coins: 1 }); await pass(page, 100); slot.clear(); page.hide(); await turn(20); page.og.dispose();
  const again = await open(server, browser, account), next = again.saves.slot('main'), given = []; next.onReplace(save => given.push(plain(save)?.data)); assert.equal(await loaded(next), null); await pass(again, gap);
  first.go(); await turn(20); next.save({ coins: 7 }); await pass(again, 4 * gap);
  assert.deepEqual([given, next.status.state, server.headOf('account-1')], [[], 'saved', { coins: 7 }]);
});

/** `OG_ALONE=100-5000` runs others than the ones kept here. */
const [first, last] = (process.env.OG_ALONE ?? '1-150').split('-').map(Number);
test('one browser, nobody else, and a connection that loses, delays, reorders and refuses: what was saved last is what they have', async () => {
  // And four that failed once.
  for (const seed of [...Array.from({ length: last - first + 1 }, (_, at) => first + at), ...(process.env.OG_ALONE ? [] : [2016, 2350, 20038, 23772])]) {
    let state = seed * 7919; const next = () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const [name, options] = GAMES[seed % 3], listens = seed % 2 === 0, world = await upload(options, listens), { server, browser, given, plan } = world, gates = []; let { page, slot } = world, coins = 1, top = 1, refusal = null;
    const undoes = seed % 4 < 2, why = () => `${name}, seed ${seed}`, gone = new Set(), real = server.fetch;
    // A page that has closed hears nothing more, and its clock is where the next one's begins.
    server.fetch = async (url, init) => { const { sid } = JSON.parse(Buffer.from(init.headers.Authorization.split('.')[1], 'base64url')), answer = await real(url, init).catch(error => ({ error })); if (gone.has(sid)) await new Promise(() => {}); if (answer.error) throw answer.error; return answer; };
    server.fault = request => (request.header ? refusal : null);
    plan.each = () => { const roll = next(), gate = held(); if (roll < 0.12) return { before: 'down' }; if (roll < 0.3) return { after: 'lost' }; if (roll < 0.55) { gates.push(gate); return next() < 0.5 ? { before: gate.wait } : { after: gate.wait }; } return null; };
    for (let step = 0; step < 50; step++) {
      const roll = next();
      // In half the runs they sometimes go back to what it was, which is not a save like any other: its bytes are in the cloud already.
      if (roll < 0.42) { page.fire('keydown'); slot.save({ coins: coins = undoes && next() < 0.25 ? Math.max(1, coins - 1) : ++top }); }
      else if (roll < 0.6) page.hide(); else if (roll < 0.78) page.show();
      else if (roll < 0.86) refusal = refusal ? null : [{ status: 413, body: { error: 'quota', bytes: 9, bytesMax: 8 } }, { status: 429, body: { error: 'rate_limited', retryAfter: 5 } }, { status: 503, body: { error: 'unavailable', reason: 'read_only' } }][Math.floor(next() * 3)];
      else if (roll < 0.92) {
        // Closed, and opened again in the same browser. What was on its way still is.
        page.hide(); page.og.dispose(); gone.add(page.sid); await turn(4);
        const then = page.context.Date.now(); page = await open(server, browser, account); page.advance(then - page.context.Date.now()); slot = page.saves.slot('main', options); if (listens) slot.onReplace(save => given.push(plain(save)?.data));
        assert.deepEqual((await loaded(slot)).data, { coins }, `${why()}, step ${step}: opened again`);
      } else if (gates.length) gates.splice(Math.floor(next() * gates.length), 1)[0].go();
      await pass(page, next() < 0.5 ? 0 : gap);
    }
    plan.each = null; refusal = null; for (const gate of gates) gate.go();
    page.show(); await pass(page, 700_000); page.fire('keydown'); slot.save({ coins }); await pass(page, 10 * gap); await slot.flush();
    assert.deepEqual([server.headOf('account-1'), given, page.reloads.count, server.forkOf('account-1') ?? null], [{ coins }, [], 0, null], why());
  }
});

test('a server that says when to come back is not asked sooner', async () => {
  const { server, page } = await upload(); await pass(page, 20_000);
  let asked = 0; server.fault = request => (request.path.endsWith('/load') ? (asked++, { status: 429, body: { error: 'rate_limited', retryAfter: 60 } }) : null);
  page.fire('focus'); await pass(page, 40_000);
  assert.equal(asked, 1);
});

test('a save played on after its first upload was stored and unheard is not taken for that one on the next visit', async () => {
  for (const [name, options] of GAMES) {
    const server = new Server(), browser = new Browser(), page = await open(server, browser, account), slot = page.saves.slot('main', options);
    await loaded(slot);
    // Their phone was first, so this one is another line of play.
    const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main', options); await loaded(theirs); theirs.save({ coins: 5 }); await theirs.flush();
    server.player('account-1').slots.get('main').until = 0;
    server.fault = () => 'lost'; slot.save({ coins: 1 }); await pass(page, 1000); server.fault = () => 'down';
    slot.save({ coins: 2 }); await pass(page, gap); page.hide(); page.og.dispose(); server.fault = () => null;
    const again = await open(server, browser, account); await loaded(again.saves.slot('main', options)); await pass(again, 20 * gap);
    assert.ok(server.kept('account-1').some(save => save.coins === 2) || unsent(browser).some(save => save.coins === 2), `${name}: what they had last is somewhere`);
  }
});

// ---- What the review of that found (31 Dec 2026) ----------------------------------------------------

test('an upload nobody heard about, and then every one after it is refused: what they had last is what the next visit loads', async () => {
  const refusals = { full: { status: 413, body: { error: 'quota', bytes: 9, bytesMax: 8 } }, busy: { status: 429, body: { error: 'rate_limited', retryAfter: 1 } }, shut: { status: 503, body: { error: 'unavailable', reason: 'read_only' } } };
  for (const [name, options] of GAMES) for (const [why, refusal] of Object.entries(refusals)) {
    const { server, browser, page, slot, plan } = await upload(options);
    plan.each = n => { if (n === 1) return { after: 'lost' }; server.fault = request => (request.header ? refusal : null); return null; };
    slot.save({ coins: 2 }); await pass(page, gap); slot.save({ coins: 3 }); page.hide(); await turn(20); page.show(); plan.each = null;
    for (let coins = 4; coins <= 9; coins++) { slot.save({ coins }); await pass(page, gap); }
    page.hide(); page.og.dispose();
    assert.deepEqual(server.headOf('account-1'), { coins: 2 });
    const again = await open(server, browser, account), next = again.saves.slot('main', options);
    assert.deepEqual((await loaded(next)).data, { coins: 9 }, `${name}, ${why}`);
    server.fault = () => null; await pass(again, 700_000); assert.deepEqual(server.headOf('account-1'), { coins: 9 }, `${name}, ${why}`);
  }
});

test('a glance at their phone while the last upload is on its way does not give this page its own older save', async () => {
  for (const listens of [true, false]) {
    const { server, page, slot, given, plan } = await upload({}, listens), last = held();
    plan.each = n => (n === 1 ? { after: 'lost' } : n === 2 ? { before: last.wait } : null);
    slot.save({ coins: 2 }); await pass(page, gap); slot.save({ coins: 3 }); page.hide(); await turn(10); plan.each = n => null;
    const phone = await open(server, new Browser(), account); assert.deepEqual((await loaded(phone.saves.slot('main'))).data, { coins: 2 }); phone.og.dispose();
    last.go(); await turn(20); await pass(page, 20_000); page.show(); page.fire('keydown'); await pass(page, 700_000);
    assert.deepEqual([server.headOf('account-1'), given, page.reloads.count, slot.status.state], [{ coins: 3 }, [], 0, 'saved']);
  }
});

test('going back to what was already saved, with the change still on its way, stays gone back', async () => {
  for (const [name, options] of GAMES) {
    const { server, page, slot, given, plan } = await upload(options), first = held();
    plan.each = n => (n === 1 ? { before: first.wait } : null);
    slot.save({ coins: 2 }); await pass(page, gap); slot.save({ coins: 1 }); page.hide(); await turn(20);
    first.go(); await turn(20); page.show(); assert.deepEqual(server.headOf('account-1'), { coins: 1 }, name);
    slot.save({ coins: 10 }); await pass(page, 20 * gap);
    assert.deepEqual([server.headOf('account-1'), given, server.forkOf('account-1') ?? null], [{ coins: 10 }, [], null], name);
  }
});

test('load() again after a send that failed gives what they had last, and nothing put aside comes in front later', async () => {
  const { server, page, slot, given, plan } = await upload();
  plan.each = n => (n === 1 ? { after: 'lost' } : null); slot.save({ coins: 2 }); await pass(page, gap); plan.each = null;
  server.fault = request => (request.header ? { status: 503, body: { error: 'unavailable', reason: 'busy' } } : null);
  slot.save({ coins: 3 }); page.hide(); await turn(20); page.show();
  const got = (await loaded(slot)).data; assert.deepEqual(got, { coins: 3 });
  server.fault = () => null; slot.save({ coins: got.coins + 10 }); await pass(page, 700_000);
  assert.deepEqual([server.headOf('account-1'), given], [{ coins: 13 }, []]);
});

test('a guest’s number is never read as the account’s, when the first load after signing in fails', async () => {
  const server = new Server(), browser = new Browser(), other = await open(server, new Browser(), { id: 'account-1', account: true }), theirs = other.saves.slot('main');
  await loaded(theirs); for (const coins of [100, 200, 300]) { theirs.save({ coins }); await theirs.flush(); await pass(other, 1000); }
  const page = await open(server, browser, guest), slot = page.saves.slot('main'); await loaded(slot); for (const coins of [1, 2, 3]) { slot.save({ coins }); await slot.flush(); await pass(page, 1000); }
  page.hide(); page.og.dispose(); server.player('account-1').slots.get('main').until = 0;
  server.fault = request => (request.path.endsWith('/load') ? 'down' : null);
  const again = await open(server, browser, account), next = again.saves.slot('main'); await next.load(); next.save({ coins: 4 }); await pass(again, gap);
  server.fault = () => null; await pass(again, 700_000);
  assert.deepEqual(server.headOf('account-1'), { coins: 300 }, 'the save on OpenGame stays');
  assert.ok(server.kept('account-1').some(save => save.coins === 4));
});

test('a game is not asked to merge a save with what was played on from it', async () => {
  const asked = [], merge = (mine, theirs) => { asked.push([mine.coins, theirs.coins]); return theirs; };
  const { server, browser, page, slot, plan } = await upload({ merge });
  plan.each = () => ({ after: 'lost' }); slot.save({ coins: 2 }); await pass(page, gap); page.og.dispose(); plan.each = null;
  server.player('account-1').slots.get('main').until = 0;
  const phone = await open(server, new Browser(), account), theirs = phone.saves.slot('main', { merge }); assert.deepEqual((await loaded(theirs)).data, { coins: 2 }); theirs.save({ coins: 9 }); await theirs.flush();
  const again = await open(server, browser, account); assert.deepEqual((await loaded(again.saves.slot('main', { merge }))).data, { coins: 9 }); await pass(again, 20 * gap);
  assert.deepEqual([asked, server.forkOf('account-1') ?? null], [[], null]);
});
