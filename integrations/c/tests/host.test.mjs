import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createNativeHost } from '../host.mjs';
import { createBridgeBinding } from '../lifecycle.mjs';
import { createOpenGameImports } from '../imports.mjs';

function fixture(factory = createNativeHost) {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 20 });
  let top = 8, next = 0, handler, growing = false;
  const blocks = new Map(), messages = [], requests = [];
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const read = (ptr, len) => decoder.decode(new Uint8Array(memory.buffer, ptr, len));
  const runtime = {
    memory: () => memory,
    alloc(size) {
      if (growing) memory.grow(1);
      const ptr = top; top += size;
      while (top > memory.buffer.byteLength) memory.grow(1);
      blocks.set(ptr, size);
      return ptr;
    },
    free(ptr, size) { assert.equal(blocks.get(ptr), size); blocks.delete(ptr); },
    dispatch(kind, id, name, nameSize, json, jsonSize) {
      messages.push({ kind, id, name: read(name, nameSize), json: read(json, jsonSize) });
    },
  };
  const bridge = {
    setHandler(value) { handler = value; value?.('event', 0, 'pause', 'false'); },
    request(op, json) { const id = ++next; requests.push({ id, op, json }); return id; },
    env() { return '{"connected":true}'; }, player() { return '{"handle":"Écho"}'; }, ready() {},
  };
  const host = factory(runtime, () => bridge, createBridgeBinding);
  function input(text) {
    const bytes = encoder.encode(text), ptr = runtime.alloc(bytes.length || 1);
    new Uint8Array(memory.buffer).set(bytes, ptr);
    return [ptr, bytes.length];
  }
  function owned(ptr) {
    const length = blocks.get(ptr);
    const result = read(ptr, length - 1);
    runtime.free(ptr, length);
    return result;
  }
  return { host, runtime, memory, blocks, messages, requests, input, owned,
    grow() { growing = true; }, emit(...args) { handler(...args); } };
}

test('UTF-8 and request ids use the bridge without extra protocol messages', () => {
  const f = fixture();
  assert.equal(f.host.og_bridge_attach(), 1);
  assert.equal(f.messages[0].name, 'pause');
  const id = f.host.og_bridge_request(...f.input('track'), ...f.input('{"name":"café"}'));
  assert.deepEqual(f.requests, [{id, op:'track', json:'{"name":"café"}'}]);
  f.emit('result', id, 'track', '{"ok":true}');
  assert.deepEqual(f.messages[1], {kind:0,id,name:'track',json:'{"ok":true}'});
  assert.equal(f.owned(f.host.og_bridge_snapshot(1)), '{"handle":"Écho"}');
});

test('callback memory is freed after dispatch, even when every allocation grows memory', () => {
  const f = fixture(); f.host.og_bridge_attach();
  const before = f.blocks.size;
  f.grow(); f.emit('event', 0, 'mute', 'true');
  assert.deepEqual(f.messages.at(-1), {kind:1,id:0,name:'mute',json:'true'});
  assert.equal(f.blocks.size, before);
});

test('temporary callback buffers are freed if the C callback throws', () => {
  const f = fixture(); f.host.og_bridge_attach();
  f.runtime.dispatch = () => { throw new Error('callback'); };
  assert.throws(() => f.emit('event', 0, 'pause', 'true'), /callback/);
  assert.equal(f.blocks.size, 0);
});

test('missing bridge does not claim connection; detached calls report unavailable', () => {
  const f = fixture((runtime) => createNativeHost(runtime, () => null, createBridgeBinding));
  assert.equal(f.host.og_bridge_attach(), 0);
  assert.equal(f.host.og_bridge_request(...f.input('init'), ...f.input('{}')), 0);
  assert.deepEqual(JSON.parse(f.owned(f.host.og_bridge_snapshot(0))), {ok:false,error:'bridge_unavailable'});
});

test('invalid pointers and malformed UTF-8 do not reach core', () => {
  const f = fixture(); f.host.og_bridge_attach();
  assert.throws(() => f.host.og_bridge_request(-1, 1, 0, 0), RangeError);
  const p = f.runtime.alloc(1); new Uint8Array(f.memory.buffer)[p] = 255;
  assert.throws(() => f.host.og_bridge_request(p, 1, 0, 0), TypeError);
  assert.equal(f.requests.length, 0);
});

test('raw loader requires bind and exports the same ABI', () => {
  const adapter = createOpenGameImports(() => ({setHandler() {}}));
  // attach does not allocate until the core replays state; actual memory access
  // must reject an unbound instance rather than silently using another module.
  assert.throws(() => adapter.imports.opengame.og_bridge_snapshot(0), /Bind/);
  const f = fixture();
  adapter.bind({exports:{memory:f.memory,og_alloc:f.runtime.alloc,og_free:f.runtime.free,og_dispatch:f.runtime.dispatch}});
  assert.deepEqual(Object.keys(adapter.imports.opengame).sort(), Object.keys(f.host).sort());
});

test('generated Emscripten library uses the exact tested marshaller', async () => {
  const source = await readFile(new URL('../opengame.js', import.meta.url), 'utf8');
  assert.ok(source.includes(createNativeHost.toString()));
  let library;
  vm.runInNewContext(source, {addToLibrary(value) { library = value; }, TextEncoder, TextDecoder});
  assert.equal(typeof library.og_bridge_request, 'function');
  assert.deepEqual(Array.from(library.$OGNative__deps), ['og_alloc','og_free','og_dispatch']);
});
