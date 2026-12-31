import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('../js/bridge.js', import.meta.url), 'utf8');
const load = () => import('data:text/javascript;base64,' + Buffer.from(source + `\n// ${Math.random()}`).toString('base64'));

function core() {
  const state = { handler: undefined, requests: [], readied: false, nextId: 37 };
  state.bridge = {
    setHandler(value) { state.handler = value; },
    request(op, json) { state.requests.push({ op, json }); return state.nextId++; },
    env() { return '{"connected":true}'; }, player() { return '{"handle":null}'; },
    ready() { state.readied = true; },
  };
  return state;
}
async function attached() {
  const sdk = core();
  globalThis.OpenGame = { bridge: sdk.bridge };
  const adapter = await load();
  const received = [];
  adapter.attach((...args) => received.push(args));
  return { sdk, adapter, received };
}

test('the Rust shim exports only the binding the crate declares', async () => {
  const old = globalThis.OpenGame;
  try {
    const { adapter } = await attached();
    assert.deepEqual(Object.keys(adapter).sort(), ['attach', 'cancel', 'detach', 'ready', 'request', 'snapshot']);
  } finally { globalThis.OpenGame = old; }
});

test('a result reaches native code only for an id it still waits on', async () => {
  const old = globalThis.OpenGame;
  try {
    const { sdk, adapter, received } = await attached();
    const board = adapter.request('board.top', '{"key":"best"}');
    assert.deepEqual(sdk.requests, [{ op: 'board.top', json: '{"key":"best"}' }]);
    sdk.handler('result', board, 'board.top', '{"ok":true,"value":{"entries":[]}}');
    sdk.handler('result', board, 'board.top', '{"ok":true,"value":{"entries":[]}}');
    sdk.handler('result', 999, 'init', '{"ok":true}');
    assert.deepEqual(received, [['result', board, 'board.top', '{"ok":true,"value":{"entries":[]}}']]);
    sdk.handler('event', 0, 'pause', 'true');
    assert.deepEqual(received[1], ['event', 0, 'pause', 'true']);
  } finally { globalThis.OpenGame = old; }
});

test('a cancelled request drops its result', async () => {
  const old = globalThis.OpenGame;
  try {
    const { sdk, adapter, received } = await attached();
    const id = adapter.request('track', '{}');
    adapter.cancel(id);
    sdk.handler('result', id, 'track', '{"ok":true}');
    assert.deepEqual(received, []);
  } finally { globalThis.OpenGame = old; }
});

test('detach clears the handler and forgets pending requests', async () => {
  const old = globalThis.OpenGame;
  try {
    const { sdk, adapter, received } = await attached();
    const id = adapter.request('init', '{}');
    const handler = sdk.handler;
    adapter.detach();
    assert.equal(sdk.handler, null);
    handler('result', id, 'init', '{"ok":true}');
    assert.deepEqual(received, []);
    assert.throws(() => adapter.request('init', '{}'), /bridge_unavailable/);
    assert.equal(adapter.snapshot(0), '{"ok":false,"error":"bridge_unavailable"}');
    adapter.attach(() => {});
    assert.equal(typeof sdk.handler, 'function');
  } finally { globalThis.OpenGame = old; }
});

test('snapshots and ready go to the SDK', async () => {
  const old = globalThis.OpenGame;
  try {
    const { sdk, adapter } = await attached();
    assert.equal(adapter.snapshot(0), '{"connected":true}');
    assert.equal(adapter.snapshot(1), '{"handle":null}');
    adapter.ready();
    assert.ok(sdk.readied);
  } finally { globalThis.OpenGame = old; }
});

test('a missing injected SDK is an error rather than a fake success', async () => {
  const old = globalThis.OpenGame;
  try {
    delete globalThis.OpenGame;
    const adapter = await load();
    assert.throws(() => adapter.attach(() => {}), /bridge_unavailable/);
  } finally { globalThis.OpenGame = old; }
});
