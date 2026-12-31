import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBridge } from '../dist/bridge.js';
import { harness, limits } from './harness.mjs';

function fixture() {
  const calls = [], callbacks = {}, events = [];
  const player = { id: 'game-specific-id', handle: null, ogNumber: null, signedIn: false, avatar: null };
  const ok = value => ({ ok: true, value });
  const listen = key => fn => { callbacks[key] = fn; fn(key === 'player' ? player : false); return () => {}; };
  const client = {
    env: { sdkVersion: 'test', embedded: false, connected: false, preview: false, capabilities: [] },
    player: { ...player, onChange: listen('player'), requestSignIn: () => { calls.push(['signIn']); return ok(null); } },
    onPause: listen('pause'), audio: { onHostMute: listen('mute') },
    fullscreen: { onChange: listen('fullscreen'), request: () => { calls.push(['fullscreen']); return ok(null); } },
    init: async options => { calls.push(['init', options]); return client.env; },
    ready: () => calls.push(['ready']), track: (...args) => { calls.push(['track', ...args]); return ok(null); },
    openLink: async url => { calls.push(['openLink', url]); return ok(null); },
    leaderboard: key => Object.fromEntries(['submit', 'submitRun', 'top', 'me', 'around'].map(method => [method, async (...args) => {
      calls.push([`board.${method}`, key, ...args]); return ok(method);
    }])),
    achievements: {
      unlock: async id => { calls.push(['achievements.unlock', id]); return ok({ achievementId: id, unlocked: true }); },
      list: async (...args) => { calls.push(['achievements.list', ...args]); return ok([]); },
    },
  };
  const slots = new Map();
  const saving = { saves: { list: async () => ok([]), slot(name, options) {
    calls.push(['slot', name, options]);
    if (!slots.has(name)) slots.set(name, { name, load: async () => ok(f.stored), save: (...args) => { calls.push(['save', name, ...args]); return ok(); }, flush: async () => ok(), clear: () => { calls.push(['clear', name]); return ok(); },
      onStatus: fn => { callbacks.status = fn; fn({ state: 'saved', slot: name }); }, onReplace: fn => { callbacks.replace = fn; } });
    return slots.get(name);
  } }, stats: Object.fromEntries(['add', 'max', 'min', 'set', 'get', 'flush'].map(op => [op, (...args) => { calls.push([`stats.${op}`, ...args]); return ok(null); }])) };
  const f = { stored: null };
  const bridge = createBridge(client, saving);
  bridge.setHandler((kind, id, name, json, bytes) => events.push({ kind, id, name, value: JSON.parse(json), bytes }));
  const request = async (op, args = {}) => {
    const id = bridge.request(op, JSON.stringify(args));
    assert.ok(!events.some(event => event.kind === 'result' && event.id === id), 'results cannot overtake the returned id');
    for (let i = 0; i < 8; i++) await Promise.resolve();
    const result = events.find(event => event.kind === 'result' && event.id === id);
    assert.ok(result, `result for ${op}`); return result;
  };
  return Object.assign(f, { client, calls, events, callbacks, bridge, request });
}


test('achievement operations reach the client the JavaScript global uses, with the id unchanged', async () => {
  const f = fixture();
  const unlocked = (await f.request('achievements.unlock', { id: 'first_win' })).value;
  assert.deepEqual(unlocked, { ok: true, value: { achievementId: 'first_win', unlocked: true } });
  assert.deepEqual(f.calls.at(-1), ['achievements.unlock', 'first_win']);
  assert.deepEqual((await f.request('achievements.list')).value, { ok: true, value: [] });
  // list takes nothing: arguments a native caller sends anyway are not forwarded.
  assert.deepEqual(f.calls.at(-1), ['achievements.list']);
  // A malformed id that is still a string is the core's to refuse, so the native
  // answer is the same invalid_achievement a JavaScript caller gets.
  f.client.achievements.unlock = async id => { f.calls.push(['achievements.unlock', id]); return { ok: false, error: 'invalid_achievement' }; };
  assert.deepEqual((await f.request('achievements.unlock', { id: 'Not An Id' })).value, { ok: false, error: 'invalid_achievement' });
  assert.deepEqual(f.calls.at(-1), ['achievements.unlock', 'Not An Id']);
});


test('a native board call reaches the same methods, and one written before runs makes the call it always made', async () => {
  const f = fixture();
  await f.request('board.submit', { key: 'rounds', score: 14, meta: { mode: 'hard' } });
  assert.deepEqual(f.calls.at(-1), ['board.submit', 'rounds', 14, { mode: 'hard' }]);
  await f.request('board.submit', { key: 'rounds', score: 14, stats: { kills: 212 }, tags: { mode: 'coop' } });
  assert.deepEqual(f.calls.at(-1), ['board.submitRun', 'rounds', { value: 14, meta: undefined, stats: { kills: 212 }, tags: { mode: 'coop' } }]);
  await f.request('board.top', { key: 'rounds', limit: 10, offset: 20, sort: 'kills', filter: { mode: 'solo' } });
  assert.deepEqual(f.calls.at(-1), ['board.top', 'rounds', { sort: 'kills', filter: { mode: 'solo' }, limit: 10, offset: 20 }]);
  await f.request('board.top', { key: 'rounds' });
  assert.deepEqual(f.calls.at(-1), ['board.top', 'rounds', {}]);
  await f.request('board.around', { key: 'rounds', filter: { mode: 'coop' } });
  assert.deepEqual(f.calls.at(-1), ['board.around', 'rounds', { filter: { mode: 'coop' } }]);
  // A stats value that is not an object never reaches the core.
  assert.deepEqual((await f.request('board.submit', { key: 'rounds', score: 14, stats: [1] })).value, { ok: false, error: 'invalid_request' });
});

test('a thrown code the SDK does not catalogue reaches a native game as invalid_request, never as itself', async () => {
  const f = fixture();
  f.client.track = () => { throw Object.assign(new Error('internal'), { code: 'ERR_INTERNAL_DETAIL' }); };
  assert.deepEqual((await f.request('track', { name: 'level_up' })).value, { ok: false, error: 'invalid_request' });
  // A catalogued one keeps its code and the catalogue's hint.
  f.client.track = () => { throw Object.assign(new Error('gone'), { code: 'disposed' }); };
  const known = (await f.request('track', { name: 'level_up' })).value;
  assert.equal(known.error, 'disposed');
  assert.match(known.reason, /dispose/);
});

test('a native game saves JSON or bytes, reads back which version wrote it, and hears of each slot it uses', async () => {
  const f = fixture();
  await f.request('saves.save', { slot: 'main', version: 3, data: { level: 2 }, label: 'World 2' });
  assert.deepEqual(f.calls.slice(-2), [['slot', 'main', { version: 3 }], ['save', 'main', { level: 2 }, { label: 'World 2' }]]);
  await f.request('saves.save', { slot: 'main', base64: 'AP8K' });
  assert.deepEqual([...f.calls.at(-1)[2]], [0, 255, 10]);
  assert.deepEqual((await f.request('saves.load', { slot: 'main' })).value, { ok: true, value: null });
  f.stored = { data: { level: 2 }, label: null, savedAt: 'then', from: 'cloud', version: 2 };
  assert.deepEqual((await f.request('saves.load', { slot: 'main' })).value.value, f.stored);
  f.stored = { ...f.stored, data: new Uint8Array([0, 255, 10]) };
  assert.deepEqual((await f.request('saves.load', { slot: 'main' })).value.value, { label: null, savedAt: 'then', from: 'cloud', version: 2, base64: 'AP8K' });
  const heard = f.events.filter(event => event.name === 'saveStatus');
  assert.deepEqual(heard.map(event => event.value), [{ state: 'saved', slot: 'main' }], 'one subscription for the slot, however often it is used');
  await f.request('saves.clear', { slot: 'main' }); assert.deepEqual(f.calls.at(-1), ['clear', 'main']);
  assert.deepEqual((await f.request('saves.list')).value, { ok: true, value: [] });
});

test('a native game is given a replaced save only once it has said it is listening', async () => {
  const f = fixture();
  await f.request('saves.load', { slot: 'main' }); assert.equal(f.callbacks.replace, undefined, 'so the frame is started again instead');
  await f.request('saves.watch', { slot: 'main' }); await f.request('saves.watch', { slot: 'main' });
  f.callbacks.replace({ data: new Uint8Array([7]), label: null, savedAt: 'then', from: 'cloud', version: 1 }); f.callbacks.replace(null);
  assert.deepEqual(f.events.filter(event => event.name === 'saveReplaced').map(event => event.value),
    [{ slot: 'main', save: { label: null, savedAt: 'then', from: 'cloud', version: 1, base64: 'Bw==' } }, { slot: 'main', save: null }]);
});

test('a native stat reaches the call for its op, and what is not a number or a slot never reaches either', async () => {
  const f = fixture();
  for (const op of ['add', 'max', 'min', 'set']) { await f.request(`stats.${op}`, { key: 'xp', value: 3 }); assert.deepEqual(f.calls.at(-1), [`stats.${op}`, 'xp', 3]); }
  const before = f.calls.length;
  for (const [op, args] of [['stats.add', { key: 'xp', value: '3' }], ['stats.add', { value: 3 }], ['saves.load', {}], ['saves.save', { slot: 'main', base64: 7 }], ['saves.save', { slot: 'main', base64: '!!' }]])
    assert.deepEqual((await f.request(op, args)).value, { ok: false, error: 'invalid_request' }, op);
  assert.equal(f.calls.slice(before).some(([name]) => name === 'save' || name.startsWith('stats')), false);
  // A save may be longer than any other call's arguments, and only a save.
  const long = 'x'.repeat(limits.platform.manifest.bytesMax);
  assert.equal((await f.request('saves.save', { slot: 'main', data: long })).value.ok, true);
  assert.equal((await f.request('track', { name: 'jump', props: { long } })).value.error, 'invalid_request');
});

test('through the whole injected SDK, a native game loads what it saved', async () => {
  const { Browser, Server, open } = await import('./saves-world.mjs'), server = new Server(), page = await open(server, new Browser()), results = new Map(), states = [];
  page.global.bridge.setHandler((kind, id, name, json) => { if (kind === 'result') results.get(id)?.(JSON.parse(json)); else if (name === 'saveStatus') states.push(JSON.parse(json).state); });
  const call = (op, args = {}) => new Promise(resolve => { const id = page.global.bridge.request(op, JSON.stringify(args)); results.set(id, resolve); });
  assert.deepEqual(await call('saves.load', { slot: 'main' }), { ok: true, value: null });
  assert.equal((await call('saves.save', { slot: 'main', base64: 'AP8K', label: 'one' })).ok, true); assert.equal((await call('saves.flush', { slot: 'main' })).ok, true);
  assert.deepEqual([...server.headOf('guest-1')], [0, 255, 10]);
  const { value } = await call('saves.load', { slot: 'main' }); assert.deepEqual([value.base64, value.label, value.data], ['AP8K', 'one', undefined]);
  assert.equal(states.at(-1), 'saved');
});
