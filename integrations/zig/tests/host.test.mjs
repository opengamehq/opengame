import assert from 'node:assert/strict';
import test from 'node:test';
import { harness, source } from '../../dotnet/tests/harness.mjs';

function zig() {
  const h = harness();
  const module = h.load('zig/opengame.mjs', ['createOpenGameImports', 'wasm32Range']);
  return { ...h, ...module };
}

test('wasm32 signed pointer and length normalize before bounds and overflow checks', () => {
  const { wasm32Range: range } = zig();
  assert.deepEqual(Array.from(range(-2147483648, 4, 0x100000000)), [0x80000000, 4]);
  assert.deepEqual(Array.from(range(-1, 1, 0x100000000)), [0xffffffff, 1]);
  assert.deepEqual(Array.from(range(0, -2147483648, 0x100000000)), [0, 0x80000000]);
  for (const args of [[-1, 2, 0x100000000], [16, 1, 16], [1.5, 1, 16], [0x100000000, 0, 0x100000000], [-2147483649, 0, 16]])
    assert.throws(() => range(...args), /Invalid wasm32|out of bounds/);
});

test('partial callback allocation failure frees earlier chunks', () => {
  const h = zig(); const frees = []; let allocations = 0;
  const memory = new WebAssembly.Memory({ initial: 1 });
  const host = h.createOpenGameImports(() => ({ exports: {
    memory,
    og_alloc: () => ++allocations === 2 ? 0 : 64,
    og_free: (pointer, length) => frees.push([pointer, length]),
    og_dispatch: () => assert.fail('partial allocation cannot dispatch'),
  } }));
  host.imports.opengame.og_attach();
  // The initial page-state replay also allocates. Reset after allowing that
  // callback failure, just as the SDK isolates a throwing state listener.
  allocations = 0; frees.length = 0;
  const op = new TextEncoder().encode('board.top'); new Uint8Array(memory.buffer, 128, op.length).set(op);
  new Uint8Array(memory.buffer, 256, 2).set(new TextEncoder().encode('{}'));
  const id = host.imports.opengame.og_request(128, op.length, 256, 2);
  assert.throws(() => h.result(id, []), /allocation failed/);
  assert.deepEqual(frees, [[64, 9]]);
  host.dispose();
});

test('callback recreates memory views after each allocation grows memory', () => {
  const h = zig(); const memory = new WebAssembly.Memory({ initial: 1 }); let at = 64; const seen = [];
  const host = h.createOpenGameImports(() => ({ exports: {
    memory,
    og_alloc(length) { memory.grow(1); const pointer = at; at += length; return pointer; },
    og_free() {},
    og_dispatch(kind, id, np, nl, jp, jl) {
      seen.push(new TextDecoder().decode(new Uint8Array(memory.buffer, np, nl)));
      JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, jp, jl)));
    },
  } }));
  host.imports.opengame.og_attach(); assert.deepEqual(seen, ['pause']); host.dispose();
});

test('callback allocations normalize high-bit pointers before JS views and native dispatch', () => {
  const views = [], dispatches = [];
  // A sparse memory stand-in proves JS offsets without reserving 4 GiB in tests.
  const buffer = { byteLength: 0x100000000 };
  function Bytes(value, pointer, length) {
    if (value === buffer) {
      views.push([pointer, length]);
      return { set() {} };
    }
    return new Uint8Array(value);
  }
  const h = harness({ Uint8Array: Bytes });
  const { createOpenGameImports } = h.load('zig/opengame.mjs', ['createOpenGameImports']);
  let next = -2147483648;
  const host = createOpenGameImports(() => ({ exports: {
    memory: { buffer },
    og_alloc: () => { const pointer = next; next += 64; return pointer; },
    og_free() {},
    og_dispatch: (...args) => dispatches.push(args),
  } }));
  host.imports.opengame.og_attach();
  assert.equal(views[0][0], 0x80000000);
  assert.equal(dispatches[0][2], 0x80000000);
  host.dispose();
});

test('Zig distribution includes its required lifecycle import', () => {
  const h = harness();
  // Reading a declared package boundary matters: local imports alone cannot
  // reveal a missing file from the published source package.
  assert.match(source('zig/build.zig.zon'), /"lifecycle\.js"/);
});

test('detach during initial replay releases the owner and permits reattachment', () => {
  const h = zig(); const memory = new WebAssembly.Memory({ initial: 1 }); let at = 64;
  let detachOnReplay = true, host;
  host = h.createOpenGameImports(() => ({ exports: {
    memory,
    og_alloc(length) { const pointer = at; at += length; return pointer; },
    og_free() {},
    og_dispatch() {
      host.imports.opengame.og_ready();
      if (detachOnReplay) host.imports.opengame.og_detach();
    },
  } }));
  host.imports.opengame.og_attach();
  detachOnReplay = false;
  assert.doesNotThrow(() => host.imports.opengame.og_attach()); host.dispose();
});

test('callback trap frees every temporary allocation', () => {
  const h = zig(); const memory = new WebAssembly.Memory({ initial: 1 }); let at = 64;
  const allocated = [], freed = []; let trap = false;
  const host = h.createOpenGameImports(() => ({ exports: {
    memory,
    og_alloc(length) { const pointer = at; at += length; allocated.push([pointer, length]); return pointer; },
    og_free(pointer, length) { if (length) freed.push([pointer, length]); },
    og_dispatch() { if (trap) throw new WebAssembly.RuntimeError('unreachable'); },
  } }));
  host.imports.opengame.og_attach(); allocated.length = 0; freed.length = 0;
  new Uint8Array(memory.buffer, 1024, 4).set(new TextEncoder().encode('init'));
  new Uint8Array(memory.buffer, 2048, 2).set(new TextEncoder().encode('{}'));
  const id = host.imports.opengame.og_request(1024, 4, 2048, 2); trap = true;
  assert.throws(() => h.result(id, null), /unreachable/);
  assert.equal(allocated.length, 2);
  assert.deepEqual(freed, allocated); host.dispose();
});

test('callback cleanup stays with its allocating instance after replacement', () => {
  const h = zig(); const firstFrees = [], replacementFrees = [];
  const firstMemory = new WebAssembly.Memory({ initial: 1 }); let pointer = 64;
  const replacement = { exports: {
    memory: new WebAssembly.Memory({ initial: 1 }),
    og_free: (...args) => replacementFrees.push(args),
  } };
  let current = { exports: {
    memory: firstMemory,
    og_alloc(length) { const result = pointer; pointer += length; return result; },
    og_dispatch() { current = replacement; },
    og_free: (...args) => firstFrees.push(args),
  } };
  const host = h.createOpenGameImports(() => current);
  host.imports.opengame.og_attach();
  assert.equal(firstFrees.filter(([, length]) => length > 0).length, 2);
  assert.deepEqual(replacementFrees, []); host.dispose();
});

test('a length query with the address Zig gives an empty buffer is answered', () => {
  const h = zig(), memory = new WebAssembly.Memory({ initial: 1 }); let at = 64;
  const host = h.createOpenGameImports(() => ({ exports: { memory, og_alloc(length) { const pointer = at; at += length; return pointer; }, og_free() {}, og_dispatch() {} } }));
  const { og_attach, og_read } = host.imports.opengame; og_attach();
  for (const operation of [0, 1]) {
    const length = og_read(operation, 0xaaaaaaaa, 0); assert.ok(length > 0);
    assert.equal(og_read(operation, 4096, length), length);
    assert.equal(typeof JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, 4096, length))), 'object');
    assert.throws(() => og_read(operation, 4096, length - 1), /too small/);
  }
  host.dispose();
});
