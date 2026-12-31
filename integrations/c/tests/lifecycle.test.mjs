import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createBridgeBinding } from '../lifecycle.mjs';
function fixture(onMessage) {
  let handler = null, next = 0;
  const calls = [], delivered = [];
  const core = {
    setHandler(value) {
      handler = value;
      // The core replays its current state to every new handler.
      for (const [name, json] of state) value?.('event', 0, name, json);
    },
    request(op, json) { const id = ++next; calls.push({ id, op, args: JSON.parse(json) }); return id; },
    env: () => '{"connected":true}', player: () => '{"handle":null}', ready() {},
  };
  const state = new Map();
  const binding = createBridgeBinding(() => core, (...args) => { delivered.push(args); onMessage?.(...args); });
  binding.attach();
  return { binding, calls, delivered,
    attached: () => handler !== null,
    event(name, value) { state.set(name, JSON.stringify(value)); handler?.('event', 0, name, JSON.stringify(value)); },
    result(id, name, value) { handler?.('result', id, name, JSON.stringify(value)); },
  };
}

// The binding keeps no operation list of its own: a name the core learned after this
// file was written, such as the achievement pair, reaches it unchanged, and its result
// reaches the game untouched. Go, Zig, Lua, Dart, Haxe and Swift copy this binding.
test('achievement operations pass through to the core and back without an allowlist', () => {
  const f = fixture();
  const unlock = f.binding.request('achievements.unlock', '{"id":"first_win"}');
  const list = f.binding.request('achievements.list', '{}');
  assert.deepEqual(f.calls.map(call => [call.op, call.args]), [['achievements.unlock', { id: 'first_win' }], ['achievements.list', {}]]);
  const receipt = { ok: true, value: { achievementId: 'first_win', unlocked: true, firstUnlock: true, unlockedAt: '2026-10-24T00:00:00.000Z', source: 'game_reported' } };
  f.result(unlock, 'achievements.unlock', receipt);
  f.result(list, 'achievements.list', { ok: false, error: 'unavailable_in_preview' });
  const results = f.delivered.filter(args => args[0] === 'result');
  assert.deepEqual(results.map(args => [args[1], args[2], JSON.parse(args[3])]),
    [[unlock, 'achievements.unlock', receipt], [list, 'achievements.list', { ok: false, error: 'unavailable_in_preview' }]]);
});

test('each result is delivered once, and unknown ids are dropped', () => {
  const f = fixture(); f.delivered.length = 0;
  const id = f.binding.request('track', '{"name":"start"}');
  f.result(id, 'track', { ok: true });
  f.result(id, 'track', { ok: true });
  f.result(99, 'track', { ok: true });
  assert.deepEqual(f.delivered.map(([kind, resultId]) => [kind, resultId]), [['result', id]]);
});

test('a cancelled request never delivers its later result', () => {
  const f = fixture(); f.delivered.length = 0;
  const id = f.binding.request('board.top', '{"key":"targets"}');
  f.binding.cancel(id);
  f.result(id, 'board.top', { ok: true, value: [] });
  assert.deepEqual(f.delivered, []);
  assert.equal(f.attached(), true);
});

test('detach releases the core handler at once and drops older results', () => {
  const f = fixture();
  const id = f.binding.request('init', '{}');
  f.binding.detach();
  assert.equal(f.attached(), false);
  f.binding.attach(); f.delivered.length = 0;
  f.result(id, 'init', { ok: true });
  assert.deepEqual(f.delivered, [], 'a result from before the detach belongs to nobody');
});

test('detached calls report unavailable instead of reaching the core', () => {
  const f = fixture(); f.binding.detach();
  assert.equal(f.binding.request('init', '{}'), 0);
  assert.deepEqual(JSON.parse(f.binding.snapshot(0)), { ok: false, error: 'bridge_unavailable' });
  assert.equal(f.calls.length, 0);
});

test('reattach replays player and host state, including changes while detached', () => {
  const f = fixture();
  f.event('player', { handle: 'player' }); f.event('pause', false);
  f.event('mute', false); f.event('fullscreen', false);
  f.binding.detach(); f.delivered.length = 0;
  f.event('pause', true); f.event('mute', true);
  assert.equal(f.delivered.length, 0);
  f.binding.attach();
  const state = Object.fromEntries(f.delivered.map(([, , name, json]) => [name, JSON.parse(json)]));
  assert.deepEqual(state, { player: { handle: 'player' }, pause: true, mute: true, fullscreen: false });
});

test('a game can detach from inside a replayed event', () => {
  let binding;
  const f = fixture((kind, id, name) => { if (name === 'pause') binding.detach(); });
  binding = f.binding;
  f.event('pause', true);
  assert.equal(f.attached(), false);
  assert.equal(f.binding.request('init', '{}'), 0);
});

test('both generated adapters contain the same lifecycle implementation', async () => {
  const [c, rust] = await Promise.all([
    readFile(new URL('../opengame.js', import.meta.url), 'utf8'),
    readFile(new URL('../../rust/js/bridge.js', import.meta.url), 'utf8'),
  ]);
  assert.ok(c.includes(createBridgeBinding.toString()));
  assert.ok(rust.includes(createBridgeBinding.toString()));
});
