import assert from 'node:assert/strict';
import { harness, source } from './harness.mjs';
import test from 'node:test';

test('every distributed lifecycle file matches the canonical implementation', () => {
  const canonical = source('dotnet/wwwroot/lifecycle.js');
  for (const path of ['dart/web', 'go/web', 'haxe/web', 'swift/Web', 'zig', 'lua/hosts', 'renpy']) {
    assert.equal(source(`${path}/lifecycle.js`), canonical, path);
  }
});

test('a session receives its own results once, and state on connect', () => {
  const h = harness(); const messages = [];
  const client = h.connect((...args) => messages.push(args));
  assert.deepEqual(messages[0], ['event', 0, 'pause', '{"paused":false}']);
  const id = client.request('track', '{"name":"start"}');
  h.result(id, null); h.result(id, null);
  assert.deepEqual(messages.slice(1).map(m => m.slice(0, 3)), [['result', id, 'track']]);
  client.close();
});

test('results for requests the session did not make are dropped', () => {
  const h = harness(); const messages = [];
  const client = h.connect((...args) => messages.push(args));
  const foreign = h.bridge.request('track', '{}');
  h.result(foreign, null);
  assert.equal(messages.some(m => m[0] === 'result'), false);
  client.close();
});

test('close releases the handler, and a reconnect never sees the old results', () => {
  const h = harness(); const old = h.connect(() => {});
  const abandoned = old.request('board.top', '{"key":"targets"}');
  old.close(); old.close();
  assert.equal(h.handler, null);
  assert.throws(() => old.request('init', '{}'), /closed/);
  const messages = []; const current = h.connect((...args) => messages.push(args));
  h.result(abandoned, []);
  const wanted = current.request('board.me', '{"key":"targets"}'); h.result(wanted, null);
  assert.deepEqual(messages.filter(m => m[0] === 'result').map(m => m[1]), [wanted]);
  current.close();
});

test('one native owner at a time', () => {
  const h = harness(); const first = h.connect(() => {});
  assert.throws(() => h.connect(() => {}), /native owner/);
  first.close();
  h.connect(() => {}).close();
});

test('state changes while detached are replayed on reconnect', () => {
  const h = harness(); const old = h.connect(() => {}); old.close();
  h.bridge.setHandler = (value => function (next) {
    value.call(this, next);
    if (next) next('event', 0, 'pause', '{"paused":true}');
  })(h.bridge.setHandler);
  const messages = []; const current = h.connect((...args) => messages.push(args));
  assert.equal(messages.at(-1)[3], '{"paused":true}'); current.close();
});

test('a session can close itself from inside the replayed state', () => {
  const h = harness(); let client;
  client = h.connect(() => client?.close(), session => { client = session; });
  assert.equal(h.handler, null);
  assert.throws(() => client.request('init', '{}'), /closed/);
});

test('.NET module forwards results without byte payloads', () => {
  const h = harness(); const module = h.load('dotnet/wwwroot/opengame.js', ['attach', 'detach', 'request']);
  const messages = [];
  module.attach(message => messages.push(JSON.parse(message)));
  const id = module.request('init', '{}'); h.result(id, null);
  assert.deepEqual(messages.at(-1), { kind: 'result', id, name: 'init', json: '{"ok":true,"value":null}' });
  module.detach();
  assert.equal(h.handler, null);
});

for (const language of ['lua', 'renpy']) test(`${language} JS poll queues messages and close releases the handler`, () => {
  const h = harness();
  h.load(language === 'lua' ? 'lua/hosts/transport.js' : 'renpy/opengame.js');
  const client = language === 'lua' ? h.context.OpenGameLuaTransport() : h.context.OpenGameRenpyHost;
  if (language === 'renpy') client.attach();
  const id = client.request('init', '{}'); h.result(id, null);
  const batch = client.poll();
  // RenPy returns the array itself, from the harness realm; Lua returns JSON.
  const messages = JSON.parse(typeof batch === 'string' ? batch : JSON.stringify(batch));
  assert.deepEqual(messages.map(m => [m.kind, m.id, m.name]), [['event', 0, 'pause'], ['result', id, 'init']]);
  client.close();
  assert.equal(h.handler, null);
});
