import test from 'node:test';
import assert from 'node:assert/strict';
import { Browser, Server, caps, open, pass, plain, turn } from './saves-world.mjs';

/** Stats (docs/cloud-saves.md, "Stats"): every change counted, and counted once, for whoever made it. */
const guest = { id: 'guest-1' }, account = { id: 'account-1', account: true, guest: 'guest-1' };
const declared = [{ key: 'xp', op: 'add', max: 1000 }, { key: 'coins', op: 'add' }, { key: 'best_wave', op: 'max' }, { key: 'fastest', op: 'min' }, { key: 'colour', op: 'set' }, { key: 'rating', op: 'set', by: 'server' }];
const world = () => Object.assign(new Server(), { declared });
const wait = caps.stats.flushMs;
const batches = page => page.calls.filter(({ url, init }) => url.endsWith('/v1/stats') && init.method === 'POST').map(({ init }) => JSON.parse(new TextDecoder().decode(init.body)));
/** Web Locks as a browser has them: a name is held until its page goes. */
const lockManager = held => ({ request: async (name, options, run) => { const fn = run ?? options; if (options?.ifAvailable) return fn(held.has(name) ? null : { name }); held.add(name); return fn({ name }); } });

test('changes go together after a moment, those to one stat as one, and get() counts what has not gone', async () => {
  const server = world(), page = await open(server, new Browser());
  for (let i = 0; i < 50; i++) { assert.equal(page.stats.add('xp', 2).ok, true); page.stats.max('best_wave', i % 14); page.stats.min('fastest', 90 - i); page.stats.set('colour', i); }
  assert.equal(batches(page).length, 0);
  await pass(page, wait);
  assert.equal(batches(page).length, 1);
  assert.deepEqual(batches(page)[0].ops, [{ stat: 'xp', op: 'add', value: 100 }, { stat: 'best_wave', op: 'max', value: 13 }, { stat: 'fastest', op: 'min', value: 41 }, { stat: 'colour', op: 'set', value: 49 }]);
  page.stats.add('xp', 5);
  assert.deepEqual(plain(await page.stats.get()), { ok: true, value: { xp: 105, best_wave: 13, fastest: 41, colour: 49 } });
  assert.equal(server.player('guest-1').stats.xp, 105);
});

test('a lost answer is asked for again with the same id, and what came after it is another batch', async () => {
  const server = world(), page = await open(server, new Browser());
  let lose = 1; server.fault = request => (request.path === '/v1/stats' && lose-- > 0 ? 'lost' : null);
  page.stats.add('xp', 10); await pass(page, wait); page.stats.add('xp', 1); await pass(page, 10 * wait);
  assert.equal(server.player('guest-1').stats.xp, 11);
  const [one, two, three] = batches(page);
  assert.equal(one.id, two.id); assert.deepEqual(one.ops, two.ops); assert.notEqual(three.id, one.id);
});

test('stats go with a save when there is one, are counted once, and by themselves when it cannot take them', async () => {
  const server = world(), page = await open(server, new Browser()), slot = page.saves.slot('main'), rode = () => page.uploads().filter(({ header }) => header.stats).length;
  await slot.load(); page.calls.length = 0;
  slot.save({ level: 1 }); page.stats.add('xp', 10); await pass(page, 1000);
  assert.deepEqual([rode(), page.calls.length, server.player('guest-1').stats], [1, 1, { xp: 10 }], 'one request for both');
  for (let i = 0; i < 240; i++) { page.fire('pointermove'); slot.save({ level: i + 2 }); page.stats.add('xp', 1); await pass(page, 500); }
  assert.ok(page.calls.length <= 6, `${page.calls.length} requests in two minutes`); assert.equal(batches(page).length, 0);
  await slot.flush(); await page.stats.flush(); assert.equal(server.player('guest-1').stats.xp, 250);
  // The answer never comes: the save goes again under its id, and the batch under its own.
  let lose = 1; server.fault = request => (request.header && lose-- > 0 ? 'lost' : null);
  await pass(page, 60_000); slot.save({ level: 'lost' }); page.stats.add('xp', 5); await pass(page, 120_000);
  assert.deepEqual([server.player('guest-1').stats.xp, server.headOf('guest-1')], [255, { level: 'lost' }]);
  // One the version does not declare is alone in being refused, and the save it came with is kept.
  slot.save({ level: 'wrong' }); page.stats.add('exp', 1); page.stats.add('coins', 2); await pass(page, 60_000);
  assert.deepEqual([server.player('guest-1').stats, server.headOf('guest-1'), page.stats.add('exp', 1).error], [{ xp: 255, coins: 2 }, { level: 'wrong' }, 'invalid_stat']);
  // The save is refused for what it is, by something that never looked at the stats.
  server.fault = request => (request.header ? { status: 413, body: { error: 'quota' } } : null);
  slot.save({ level: 'large' }); page.stats.add('coins', 1); await pass(page, 60_000); assert.equal(server.player('guest-1').stats.coins, 3);
  server.fault = () => null; page.stats.add('coins', 1); slot.save({ l: 1 }); page.hide(); await turn(); assert.equal(server.player('guest-1').stats.coins, 4, 'and a page that closes sends both');
  assert.deepEqual(server.headOf('guest-1'), { l: 1 });
});

test('stats do not go with a save too large for the browser to finish sending once the page has gone', async () => {
  const server = world(), page = await open(server, new Browser()), slot = page.saves.slot('main'); await slot.load();
  let go; server.fault = request => (request.header ? new Promise(done => { go = () => done(null); }) : null);
  slot.save({ map: 'x'.repeat(200_000) }); page.stats.add('xp', 10); await pass(page, 1000);
  assert.equal(page.uploads().filter(({ header }) => header.stats).length, 0);
  assert.equal(plain(await page.stats.get()).value.xp, 10, 'and nobody waits for the save to be asked for them');
  page.stats.add('xp', 1); page.hide(); await turn(); assert.equal(server.player('guest-1').stats.xp, 11); go();
});

test('a closing page sends everything at once, and what was not answered is counted by the next visit, once', async () => {
  const server = world(), browser = new Browser(), page = await open(server, browser);
  page.stats.add('xp', 10); await pass(page, 1); page.hide();
  assert.equal(batches(page).length, 1); assert.equal(page.calls.at(-1).init.keepalive, true);
  await turn(); assert.equal(server.player('guest-1').stats.xp, 10);
  server.fault = () => 'lost'; page.show(); page.stats.add('xp', 5); page.hide(); await turn(); page.og.dispose();
  assert.equal(server.player('guest-1').stats.xp, 15, 'it arrived, and nobody here knows');
  server.fault = () => 'down';
  const other = await open(server, browser); other.stats.add('coins', 3); await pass(other, wait); other.og.dispose();
  server.fault = () => null;
  const next = await open(server, browser, guest); next.advance(caps.leaseSeconds * 2000);
  assert.deepEqual(plain(await next.stats.get()).value, { xp: 15, coins: 3 });
  await next.stats.flush(); assert.deepEqual(server.player('guest-1').stats, { xp: 15, coins: 3 });
});

test('a tab still open keeps its own queue, and one that has gone leaves it to the next', async () => {
  const server = world(), browser = new Browser(), held = new Set(), locks = lockManager(held);
  const a = await open(server, browser, guest, { locks }); server.fault = () => 'down';
  a.stats.add('xp', 10); await pass(a, wait);
  const b = await open(server, browser, guest, { locks }); b.stats.add('xp', 1); server.fault = () => null; await pass(b, wait);
  assert.equal(server.player('guest-1').stats.xp, 1, 'the second did not take what the first still has');
  await pass(a, 10 * wait); assert.equal(server.player('guest-1').stats.xp, 11);
  server.fault = () => 'down'; a.stats.add('xp', 100); await pass(a, wait); a.og.dispose(); held.clear(); server.fault = () => null;
  const c = await open(server, browser, guest, { locks }); assert.equal(plain(await c.stats.get()).value.xp, 111);
  await c.stats.flush(); assert.equal(server.player('guest-1').stats.xp, 111);
});

test('one stat the version does not declare loses only itself, and is refused by name from then on', async () => {
  const server = world(), page = await open(server, new Browser());
  page.stats.add('xp', 1); page.stats.add('exp', 5); page.stats.max('best_wave', 3); page.stats.set('rating', 9); page.stats.add('coins', 2); page.stats.max('fastest', 4);
  const sent = plain(await page.stats.flush());
  assert.equal(sent.ok, true); assert.deepEqual(server.player('guest-1').stats, { xp: 1, best_wave: 3, coins: 2 });
  const unknown = page.stats.add('exp', 5); assert.equal(unknown.error, 'invalid_stat'); assert.match(unknown.reason, /exp/);
  assert.equal(page.stats.set('rating', 1).error, 'server_only'); assert.equal(page.stats.max('fastest', 1).error, 'invalid_stat');
  assert.equal(page.stats.min('fastest', 1).ok, true, 'the stat itself is fine');
});

test('a bound that changed the answer is named', async () => {
  const server = world(), page = await open(server, new Browser()); page.stats.add('xp', 5000);
  assert.deepEqual(plain(await page.stats.flush()), { ok: true, value: { stats: { xp: 1000 }, held: ['xp'] } });
});

test('offline they wait, a day’s worth is still a handful, and more than a request takes goes in parts', async () => {
  const many = Array.from({ length: caps.stats.opsPerRequestMax + 20 }, (_, i) => ({ key: `s${i}`, op: 'add' })), server = Object.assign(new Server(), { declared: many }), page = await open(server, new Browser());
  server.fault = () => 'down';
  for (let i = 0; i < 1000; i++) page.stats.add(`s${i % many.length}`, 1);
  await pass(page, 60_000); assert.ok(page.calls.length < 10);
  assert.equal(plain(await page.stats.get()).ok, false, 'never having been told what they have, it does not guess');
  server.fault = () => null; page.fire('online'); await pass(page, wait);
  const sum = Object.values(server.player('guest-1').stats).reduce((total, value) => total + value, 0);
  assert.equal(sum, 1000); assert.ok(batches(page).every(({ ops }) => ops.length <= caps.stats.opsPerRequestMax));
});

test('a game is told its stats without asking: at the start, as they change here, and when they changed elsewhere', async () => {
  const server = world(); server.player('account-1').stats = { xp: 40 };
  const page = await open(server, new Browser(), account), heard = [];
  const stop = page.stats.onChange(stats => heard.push(plain(stats))); await pass(page);
  assert.deepEqual(heard, [{ xp: 40 }]);
  page.stats.add('xp', 5); await Promise.resolve(); assert.deepEqual(heard.at(-1), { xp: 45 }, 'at once, and not when the server has it');
  await pass(page, wait); assert.equal(heard.length, 2, 'the answer says nothing new');
  page.hide(); server.player('account-1').stats = { xp: 45, coins: 300 }; page.advance(60_000); page.show(); await pass(page);
  assert.deepEqual(heard.at(-1), { xp: 45, coins: 300 }, 'coins the game’s own server gave them meanwhile');
  stop(); page.stats.add('xp', 1); assert.equal(heard.length, 3);
});

test('changes a game makes together are told together', async () => {
  const server = world(), page = await open(server, new Browser(), account), heard = [];
  page.stats.onChange(stats => heard.push(plain(stats))); await pass(page);
  page.stats.add('xp', 10); page.stats.add('coins', 1); page.stats.add('xp', 5); await Promise.resolve();
  assert.deepEqual(heard, [{}, { xp: 15, coins: 1 }]);
});

test('a game that listens is given the account’s stats on signing in, with nothing to send and nobody asking', async () => {
  const server = world(); server.player('account-1').stats = { xp: 500, coins: 7 };
  const page = await open(server, new Browser()), heard = []; page.stats.onChange(stats => heard.push(plain(stats)));
  page.stats.add('xp', 10); await page.stats.flush(); assert.deepEqual(heard.at(-1), { xp: 10 });
  page.session(account); await pass(page, 1000); assert.deepEqual(heard.at(-1), { xp: 510, coins: 7 });
  server.player('account-2').stats = { xp: 3 }; page.session({ id: 'account-2', account: true }); await pass(page, 1000); assert.deepEqual(heard.at(-1), { xp: 3 });
});

test('up and then down are two changes, so a bound in between holds; and a flicker is still a handful', async () => {
  const server = Object.assign(new Server(), { declared: [{ key: 'hp', op: 'add', max: 10 }] }), page = await open(server, new Browser());
  page.stats.add('hp', 4); page.stats.add('hp', 4); await page.stats.flush(); assert.equal(server.player('guest-1').stats.hp, 8);
  page.stats.add('hp', 5); page.stats.add('hp', -1); page.stats.add('hp', -2);
  assert.deepEqual(plain(await page.stats.flush()), { ok: true, value: { stats: { hp: 7 }, held: ['hp'] } });
  assert.deepEqual(batches(page).at(-1).ops.map(({ value }) => value), [5, -3]);
  for (let i = 0; i < 1000; i++) page.stats.add('hp', i % 2 ? 1 : -1);
  await page.stats.flush(); assert.ok(batches(page).at(-1).ops.length <= 16); assert.equal(server.player('guest-1').stats.hp, 7);
});

test('signing in takes a guest’s changes along, and another person leaves them behind', async () => {
  const server = world(), browser = new Browser(), page = await open(server, browser);
  page.stats.add('xp', 10); await page.stats.flush(); page.stats.add('xp', 1);
  page.session(account); await pass(page, wait);
  assert.equal(plain(await page.stats.get()).value.xp, 11); assert.equal(server.player('account-1').stats.xp, 11);
  server.fault = () => 'down'; page.stats.add('xp', 100);
  page.session({ id: 'account-2', account: true }); await turn(); server.fault = () => null;
  page.stats.add('xp', 2); assert.equal(plain(await page.stats.get()).value.xp, 2);
  assert.equal(server.player('account-2').stats.xp, 2); assert.equal(server.player('account-1').stats.xp, 11);
});

test('without cloud saves they add up in this browser', async () => {
  const server = world(), browser = new Browser(), page = await open(server, browser, guest, { offered: false });
  page.stats.add('xp', 10); await pass(page, wait); page.stats.max('best_wave', 4); assert.deepEqual(plain(await page.stats.get()).value, { xp: 10, best_wave: 4 });
  page.og.dispose();
  const next = await open(server, browser, guest, { offered: false }); next.advance(caps.leaseSeconds * 2000); next.stats.add('xp', 5);
  assert.deepEqual(plain(await next.stats.get()).value, { xp: 15, best_wave: 4 }); assert.equal(server.requests.length, 0);
});

test('the local mock holds a change to the manifest, and says each mistake once', async () => {
  const said = [], console = { info() {}, debug() {}, warn: message => said.push(message) }, at = { embedded: false, origin: 'http://localhost:4592/game/', console }, browser = new Browser();
  const page = await open(world(), browser, guest, { ...at, start: false }); await page.og.init({ manifest: { stats: declared } });
  page.stats.add('xp', 700); assert.deepEqual(plain(await page.stats.get()).value, { xp: 700 });
  for (let i = 0; i < 3; i++) { assert.equal(page.stats.add('exp', 1).error, 'invalid_stat'); assert.equal(page.stats.max('xp', 1).error, 'invalid_stat'); assert.equal(page.stats.set('rating', 1).error, 'server_only'); }
  assert.equal(said.length, 3); assert.match(said[1], /stats\.add\(\)/);
  page.stats.add('xp', 700); assert.deepEqual(plain(await page.stats.flush()).value, { stats: { xp: 1000 }, held: ['xp'] });
  // A board that shows a stat shows it here too, before the page is loaded again and after.
  const shown = async on => plain(await on.og.leaderboard('top_xp').top()).value.entries.map(({ score, isMe }) => [score, isMe]);
  const boards = await open(world(), browser, guest, { ...at, start: false }); await boards.og.init({ manifest: { stats: declared, leaderboards: [{ key: 'top_xp', label: 'XP', order: 'desc', from: 'stat:xp' }] } });
  assert.deepEqual(await shown(boards), [[1000, true]]); boards.stats.add('coins', 1); await boards.stats.flush(); assert.deepEqual(await shown(boards), [[1000, true]]);
  page.og.player.requestSignIn(); await turn(); assert.equal(plain(await page.stats.get()).value.xp, 1000);
  const again = await open(world(), browser, guest, { ...at, origin: 'http://localhost:4592/game/?og-dev-player=signed-in', start: false }); await again.og.init({ manifest: { stats: declared } });
  assert.equal(plain(await again.stats.get()).value.xp, 1000);
});

test('a local board that shows a stat shows each player their own, and what was kept before this page', async () => {
  const at = { embedded: false, console: { info() {}, debug() {}, warn() {} }, start: false }, here = 'http://localhost:4592/game/', browser = new Browser();
  const manifest = { stats: declared, leaderboards: [{ key: 'top_xp', label: 'XP', order: 'desc', from: 'stat:xp' }] };
  const tab = async origin => { const page = await open(world(), browser, guest, { ...at, origin }); await page.og.init({ manifest }); return page; };
  const shown = async on => { const all = ['top', 'around'].map(view => on.og.leaderboard('top_xp')[view]()); const pages = await Promise.all(all);
    const mine = plain(await on.og.leaderboard('top_xp').me()).value?.score ?? null, row = plain(await on.og.player.stats()).value.boards[0].entry?.score ?? null;
    for (const page of pages) assert.equal(plain(page).value.entries[0]?.score ?? null, mine); assert.equal(row, mine); return mine; };
  const one = await tab(here), two = await tab(`${here}?og-dev-player=signed-in`);
  one.stats.add('xp', 40); await one.stats.flush(); assert.equal(await shown(two), null, 'the guest’s are not the account’s');
  two.stats.add('xp', 7); await two.stats.flush(); assert.equal(await shown(one), 40, 'whoever wrote last'); assert.equal(await shown(two), 7);
  // Nothing here has changed a stat, or read one, so nothing but what the browser kept can say it.
  assert.equal(await shown(await tab(here)), 40); assert.equal(await shown(await tab(`${here}?og-dev-player=signed-in`)), 7);
  assert.equal(await shown(await tab('http://localhost:4592/other/')), null, 'another game on this localhost');
  // Two tabs of one player add up, and each is told what the other did when it asks.
  const same = await tab(here); await same.stats.get(); one.stats.add('xp', 1); await one.stats.flush(); same.stats.add('xp', 1); await same.stats.flush();
  assert.equal(await shown(same), 42); assert.equal(plain(await one.stats.get()).value.xp, 42); assert.equal(plain(await same.stats.get()).value.xp, 42);
  one.og.player.requestSignIn(); await turn(); await one.stats.flush(); assert.equal(await shown(one), 49, 'a guest who signs in brings theirs');
});

test('a local board says when the stat it shows last changed, and not when it was read', async () => {
  const browser = new Browser(), tab = async () => { const page = await open(world(), browser, guest, { embedded: false, console: { info() {}, debug() {}, warn() {} }, start: false, origin: 'http://localhost:4592/game/' });
    await page.og.init({ manifest: { stats: declared, leaderboards: [{ key: 'top_xp', label: 'XP', order: 'desc', from: 'stat:xp' }] } }); return page; };
  const at = async on => { const { createdAt } = plain(await on.og.leaderboard('top_xp').me()).value; assert.equal(plain(await on.og.player.stats()).value.boards[0].entry.createdAt, createdAt); return Date.parse(createdAt); };
  const page = await tab(); page.stats.add('xp', 40); await page.stats.flush();
  const first = await at(page); page.advance(5000); assert.equal(await at(page), first, 'asked again');
  page.stats.add('coins', 1); await page.stats.flush(); assert.equal(await at(page), first, 'another stat');
  page.stats.add('xp', 0); await page.stats.flush(); assert.equal(await at(page), first, 'a change to what it was');
  const next = await tab(); next.advance(9000); assert.equal(await at(next), first, 'loaded again');
  next.stats.add('xp', 1); await next.stats.flush(); const then = await at(next); assert.ok(then > first); next.advance(1000); assert.equal(await at(next), then);
  // Kept by an SDK from before times were: it gets one, and keeps it.
  for (const key of [...browser.storage.keys()].filter(key => key.endsWith('@since'))) browser.storage.delete(key);
  const old = await at(next); next.advance(1000); assert.equal(await at(next), old);
});

test('the local mock goes on adding where this browser keeps nothing', async () => {
  const at = { embedded: false, console: { info() {}, debug() {}, warn() {} }, start: false, origin: 'http://localhost:4592/game/' };
  const full = { beforeLoad: context => { context.window.localStorage.setItem = () => { throw new Error('QuotaExceededError'); }; } };
  for (const storage of [{ blocked: true }, full]) {
    const page = await open(world(), new Browser(), guest, { ...at, ...storage }); await page.og.init({ manifest: { stats: declared } });
    page.stats.add('xp', 10); await page.stats.flush(); page.stats.add('xp', 5); await page.stats.flush();
    assert.deepEqual(plain(await page.stats.get()).value, { xp: 15 });
  }
});

/** The local mock where a developer plays it: a page of its own on this machine, with these stats and boards. */
const localGame = (browser, manifest, origin = 'http://localhost:4592/game/') => async player => {
  const page = await open(world(), browser, guest, { embedded: false, console: { info() {}, debug() {}, warn() {} }, start: false, origin: player ? `${origin}?og-dev-player=${player}` : origin });
  await page.og.init({ manifest }); return page;
};
const xpBoard = { key: 'top_xp', label: 'XP', order: 'desc', from: 'stat:xp' };
const mine = async (page, board = 'top_xp') => plain(await page.og.leaderboard(board).me()).value;

test('local: what was changed just before the page closed is there when it opens again', async () => {
  const tab = localGame(new Browser(), { stats: declared, leaderboards: [xpBoard] }), page = await tab();
  await page.stats.get(); page.stats.add('xp', 40); page.hide(); page.og.dispose();
  const next = await tab(); assert.equal((await mine(next))?.score, 40); assert.equal(plain(await next.stats.get()).value.xp, 40, 'once');
});

test('local: a guest who signs in brings what every tab of theirs has, with the time they reached it', async () => {
  const tab = localGame(new Browser(), { stats: declared, leaderboards: [xpBoard] }), one = await tab(), two = await tab();
  one.stats.add('xp', 40); await one.stats.flush(); two.stats.add('xp', 5); await two.stats.flush();
  const { score, createdAt } = await mine(one); assert.equal(score, 45);
  one.advance(3_600_000); one.og.player.requestSignIn(); await turn();
  assert.equal(plain(await one.stats.get()).value.xp, 45); assert.deepEqual(await mine(one).then(({ score, createdAt }) => ({ score, createdAt })), { score: 45, createdAt });
});

test('local: a listener is told of a player with no stats yet, and of what another tab gave them', async () => {
  const tab = localGame(new Browser(), { stats: declared }), page = await tab(), heard = []; page.stats.onChange(stats => heard.push(plain(stats))); await turn();
  assert.deepEqual(heard, [{}]);
  const other = await tab(); other.stats.add('xp', 5); await other.stats.flush(); await page.stats.get(); await turn(); assert.deepEqual(heard, [{}, { xp: 5 }]);
});

test('local: a stat that takes over from a board begins at the score there', async () => {
  const board = { key: 'gold_total', label: 'Gold', order: 'desc' }, shows = { key: 'top_gold', label: 'Gold', order: 'desc', from: 'stat:gold' };
  const tab = localGame(new Browser(), { stats: [{ key: 'gold', op: 'add', max: 505, startFrom: 'gold_total' }], leaderboards: [board, shows] }), page = await tab();
  // A player the old board has nothing for begins with nothing, on the board as in the stats.
  assert.equal(await mine(page, 'top_gold'), null); assert.deepEqual(plain(await page.stats.get()).value, {}); assert.equal(await mine(page, 'top_gold'), null);
  assert.equal((await page.og.leaderboard('gold_total').submit(500)).ok, true);
  // As hosted, a player is on the new board once the game has used their stats, and not before.
  assert.equal(await mine(page, 'top_gold'), null);
  assert.deepEqual(plain(await page.stats.get()).value, { gold: 500 }); const { score, createdAt } = await mine(page, 'top_gold'); assert.equal(score, 500, 'with nothing changed yet');
  page.advance(5000); await page.stats.get(); assert.equal((await mine(page, 'top_gold')).createdAt, createdAt, 'and is not new each time');
  page.stats.add('gold', 3); await page.stats.flush();
  assert.equal((await mine(page, 'top_gold')).score, 503); await page.og.leaderboard('gold_total').submit(504);
  page.stats.add('gold', 9); assert.deepEqual(plain(await page.stats.flush()).value, { stats: { gold: 505 }, held: ['gold'] }, 'once, and inside its bounds');
});

test('local: a board of a stat the game does not declare says so', async () => {
  const page = await localGame(new Browser(), { stats: declared, leaderboards: [{ ...xpBoard, from: 'stat:xpp' }] })();
  const { ok, error, reason } = plain(await page.og.leaderboard('top_xp').top()); assert.deepEqual([ok, error], [false, 'invalid_manifest']); assert.match(reason, /shows the stat xpp, which this game does not declare/);
});
