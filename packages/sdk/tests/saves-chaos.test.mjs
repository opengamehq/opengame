import test from 'node:test';
import assert from 'node:assert/strict';
import { Browser, Server, caps, open, pass, plain, turn } from './saves-world.mjs';

/**
 * The promise, from the game's side: whatever a player does with their tabs and devices, and whatever the
 * connection does, the last thing each page was playing before something took its place is somewhere. Either
 * OpenGame has it, or that browser still does and sends it when it can.
 *
 * Every save here is unlike any other, so losing one shows. One that was played on from is safe when what was
 * made from it is: nobody misses the autosave from ten seconds before the one they have.
 *
 * Seeded, so a failure is a seed to run again.
 */
const random = seed => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const local = browser => [...browser.storage].filter(([key]) => key.startsWith('og:saves:1:')).map(([, raw]) => { try { return JSON.parse(raw.slice(raw.indexOf('\n') + 1)).at; } catch { return undefined; } });
/** Web Locks as a browser has them: a name is held until the page that took it goes. */
const locksOf = (browser, mine) => ({ request: async (name, options, run) => { const held = browser.held ??= new Set(), fn = run ?? options; if (options?.ifAvailable) return fn(held.has(name) ? null : { name }); held.add(name); mine.push(name); return fn({ name }); } });
const MERGES = [undefined, (mine, theirs) => (mine.best >= theirs.best ? mine : theirs), (mine, theirs) => ({ best: Math.max(mine.best, theirs.best), at: `${mine.at}+${theirs.at}` })];

/** `OG_CHAOS=200-2600` runs others than the ones kept here. */
const [first, last] = (process.env.OG_CHAOS ?? '1-60').split('-').map(Number);
const seeds = Array.from({ length: last - first + 1 }, (_, at) => first + at);
// One that failed once: a save made in the very moment another took its place.
if (!process.env.OG_CHAOS) seeds.push(30230);
for (const seed of seeds) test(`nothing the game was told is kept is lost, seed ${seed}`, async () => {
  const next = random(seed * 7919), pick = list => list[Math.floor(next() * list.length)], server = Object.assign(new Server(), { declared: [{ key: 'steps', op: 'add' }] }), browsers = [new Browser(), new Browser()], merge = MERGES[seed % MERGES.length];
  const account = { id: 'account-1', account: true, guest: 'guest-1' }, pages = [], promised = [], made = new Map(); let count = 0, steps = 0, starting = false; const slow = seed % 3 !== 0, gates = [];
  // In every other run the first browser begins as a guest, who signs in at some point with the game running.
  let guest = seed % 2 === 0; const signIn = () => { guest = false; for (const each of pages) if (each.guest) { each.guest = false; each.page.session(account); } };
  const start = async () => {
    const browser = pick(browsers), anonymous = guest && browser === browsers[0], locks = [], page = await open(server, browser, anonymous ? { id: 'guest-1' } : browser === browsers[0] ? account : { id: 'account-1', account: true }, { locks: locksOf(browser, locks) }), slot = page.saves.slot('main', merge ? { merge } : {}), one = { page, locks, browser, slot, guest: anonymous, last: null, on: null, best: 0, listens: next() < 0.7 };
    const adopt = data => { if (one.last !== null) promised.push({ at: one.last, why: 'replaced' }); one.last = null; one.on = data?.at ?? null; one.best = data?.best ?? 0; };
    if (one.listens) slot.onReplace(save => adopt(plain(save)?.data));
    starting = true; for (const go of gates.splice(0)) go(); const got = plain(await slot.load()); starting = false; if (got.ok) { one.best = got.value?.data.best ?? 0; one.on = got.value?.data.at ?? null; }
    one.adopt = adopt; pages.push(one);
  };
  const close = one => { if (one.last !== null) promised.push({ at: one.last, why: 'closed' }); one.page.hide(); one.page.og.dispose(); for (const name of one.locks) one.browser.held.delete(name); pages.splice(pages.indexOf(one), 1); };
  
  /* In two runs of every three the connection is also slow, and an answer or the question itself is held up until
     some later step, so that they arrive in another order than they left in. */
  const real = server.fetch.bind(server), delay = () => (slow && !starting && next() < 0.3 ? new Promise(done => { gates.push(done); }) : null);
  server.fetch = async (url, init) => { await delay(); const answer = await real(url, init); await delay(); return answer; };
  await start(); let down = false;
  for (let step = 0; step < 90; step++) {
    while (gates.length && next() < 0.4) gates.splice(Math.floor(next() * gates.length), 1)[0]();
    const roll = next(), one = pages.length ? pick(pages) : null;
    if (!one || (roll < 0.05 && pages.length < 3)) { await start(); continue; }
    if (roll < 0.5) { const at = `s${++count}`; one.page.stats.add('steps', 1); steps++; if (one.slot.save({ best: one.best += Math.floor(next() * 3), at }).ok) { made.set(at, one.on); one.last = one.on = at; } }
    else if (roll < 0.62) { one.page.fire(pick(['keydown', 'pointermove', 'focus'])); }
    else if (roll < 0.7) { down = !down; server.fault = down ? pick([() => 'down', () => (next() < 0.5 ? 'lost' : null), request => (request.header ? { status: 503, body: { error: 'unavailable', reason: 'busy' } } : null)]) : () => null; if (!down) for (const each of pages) each.page.fire('online'); }
    else if (roll < 0.75) { one.page.hide(); await pass(one.page, 500); one.page.show(); }
    else if (roll < 0.8) close(one);
    else if (roll < 0.83) { const held = server.player('account-1'); if (held.rows.length) server.restore('account-1', pick(held.rows.filter(row => row.slot === 'main')).rev); }
    else if (roll < 0.86 && guest) signIn();
    for (const each of pages) await pass(each.page, pick([0, 1000, caps.uploadEveryMs, caps.uploadPlayingMs]));
    // A game with no way to take another save is started again, as the frame would be.
    for (const each of [...pages]) if (each.page.reloads.count) { close(each); await start(); }
  }
  // The connection is back, every page is left, and each browser is opened once more.
  starting = true; for (const go of gates) go(); server.fault = () => null; signIn(); for (const each of pages) { each.page.fire('online'); await pass(each.page, 700_000); }
  for (const each of [...pages]) close(each);
  for (const browser of browsers) for (let visit = 0; visit < 3; visit++) { const page = await open(server, browser, account, { locks: locksOf(browser, []) }), slot = page.saves.slot('main', merge ? { merge } : {}); await slot.load(); await page.stats.get(); await pass(page, 60_000); await page.stats.flush(); page.hide(); await turn(); page.og.dispose(); }
  const kept = new Set(server.kept('account-1').filter(Boolean).flatMap(save => save.at.split('+')));
  for (const browser of browsers) for (const at of local(browser)) for (const each of at?.split('+') ?? []) kept.add(each);
  // And whatever those were made from.
  const safe = new Set(), follow = at => { for (const each of at?.split('+') ?? []) if (!safe.has(each)) { safe.add(each); follow(made.get(each)); } };
  for (const at of kept) follow(at);
  for (const { at, why } of promised) assert.ok(safe.has(at), `${at}, ${why}, is nowhere`);
  // Every change to a stat was counted, and once, whatever it travelled with.
  const waiting = browsers.flatMap(browser => [...browser.storage].filter(([key]) => key.startsWith('og:stats:1:') && !key.endsWith('/values')).map(([key, raw]) => `${key} ${raw}`));
  assert.deepEqual([server.player('account-1').stats.steps ?? 0, waiting], [steps, []]);
  // And nothing waits in a browser for ever.
  for (const browser of browsers) assert.ok(local(browser).length <= 3, `${local(browser).length} copies are left in a browser`);
});
