import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createSaves } from '../saves.mjs';

// Emscripten's FS as far as saves touch it: syncfs answers when the test says so, which
// is how every ordering below is reached.
function fixture({ idbfs = {} } = {}) {
  const calls = [], pending = [], mounts = [], listeners = {}, documentListeners = {};
  const fs = {
    mkdirTree(path) { calls.push(['mkdir', path]); },
    // As Emscripten's FS.mount: the mount's root node, which names its mount.
    mount(type, options, path) { if (mounts.includes(path)) throw new Error('busy'); mounts.push(path); calls.push(['mount', path]); return { mount: { type, mountpoint: path } }; },
    syncfs() { throw new Error('FS.syncfs syncs every mount; only ours may be synced'); },
  };
  if (idbfs) idbfs.syncfs = (mount, populate, callback) => {
    assert.equal(mount.mountpoint, '/save');
    calls.push(['syncfs', populate]); pending.push(callback);
  };
  const document = { visibilityState: 'visible', addEventListener(type, listener) { documentListeners[type] = listener; } };
  const scope = { document, addEventListener(type, listener) { listeners[type] = listener; } };
  const saves = createSaves(() => fs, () => idbfs, scope, 10);
  const answer = (error = null) => pending.shift()(error);
  const writes = () => calls.filter(([name, populate]) => name === 'syncfs' && populate === false).length;
  return { saves, calls, pending, answer, writes, listeners, documentListeners, document };
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('mount reads once, and only then reports ready', () => {
  const f = fixture();
  const done = [];
  assert.equal(f.saves.mount('/save', ok => done.push(ok)), true);
  assert.deepEqual(f.calls, [['mkdir', '/save'], ['mount', '/save'], ['syncfs', true]]);
  assert.deepEqual(done, []);
  f.answer();
  assert.deepEqual(done, [true]);
  assert.equal(f.saves.state, 'ready');
  assert.equal(f.saves.mount('/save', () => assert.fail('a second mount must not call back')), false);
});

test('a flush before the read finishes waits for it, so it cannot replace stored saves', async () => {
  const f = fixture();
  f.saves.mount('/save', () => {});
  f.saves.flush();
  await wait(30);
  assert.equal(f.writes(), 0, 'nothing written while the read is outstanding');
  f.answer();
  await wait(30);
  assert.equal(f.writes(), 1);
});

test('after a failed read nothing is ever written, which keeps the stored saves', async () => {
  const f = fixture();
  const done = [];
  f.saves.mount('/save', ok => done.push(ok));
  f.answer(new Error('quota'));
  assert.deepEqual(done, [false]);
  f.saves.flush();
  f.listeners.pagehide?.();
  await wait(30);
  assert.equal(f.writes(), 0);
});

test('flushes close together become one write, and one during a write runs once after it', async () => {
  const f = fixture();
  f.saves.mount('/save', () => {}); f.answer();
  f.saves.flush(); f.saves.flush(); f.saves.flush();
  await wait(30);
  assert.equal(f.writes(), 1);
  f.saves.flush(); f.saves.flush();
  await wait(30);
  assert.equal(f.writes(), 1, 'never two syncfs at once');
  f.answer();
  assert.equal(f.writes(), 2, 'the waiting request runs as soon as the first finishes');
  f.answer();
  await wait(30);
  assert.equal(f.writes(), 2);
});

test('a pending write runs at once when the page is hidden or closed', () => {
  const f = fixture();
  f.saves.mount('/save', () => {}); f.answer();
  f.saves.flush();
  f.documentListeners.visibilitychange();
  assert.equal(f.writes(), 0, 'visible: still waiting for the delay');
  f.document.visibilityState = 'hidden';
  f.documentListeners.visibilitychange();
  assert.equal(f.writes(), 1);
  f.answer();
  f.saves.flush();
  f.listeners.pagehide();
  assert.equal(f.writes(), 2);
  f.answer();
  f.listeners.pagehide();
  assert.equal(f.writes(), 2, 'nothing to write, nothing written');
});

test('a failed write is owed again, and goes out on the next flush or when the page is left', async () => {
  const f = fixture();
  f.saves.mount('/save', () => {}); f.answer();
  f.saves.flush();
  await wait(30);
  assert.equal(f.writes(), 1);
  f.answer(new Error('quota'));
  await wait(30);
  assert.equal(f.writes(), 1, 'no retry on a timer');
  f.listeners.pagehide();
  assert.equal(f.writes(), 2, 'leaving the page retries the owed write');
  f.answer();
  f.listeners.pagehide();
  assert.equal(f.writes(), 2, 'once written, nothing is owed');
});

test('mount refuses what it cannot do, without calling back', () => {
  assert.equal(fixture({ idbfs: null }).saves.mount('/save', () => assert.fail()), false);
  for (const path of ['save', '/', '', null]) assert.equal(fixture().saves.mount(path, () => assert.fail()), false, String(path));
  const f = fixture();
  f.saves.mount('/save', () => {}); f.answer();
  const g = createSaves(() => ({ mkdirTree() {}, mount() { throw new Error('busy'); } }), () => ({ syncfs() {} }), {}, 10);
  assert.equal(g.mount('/save', () => assert.fail()), false);
});

test('the generated library carries this exact function and the saves entry points', async () => {
  const source = await readFile(new URL('../opengame.js', import.meta.url), 'utf8');
  assert.ok(source.includes(createSaves.toString()));
  let library;
  vm.runInNewContext(source, { addToLibrary(value) { library = value; }, TextEncoder, TextDecoder });
  assert.deepEqual(Array.from(library.og_saves_mount__deps), ['$OGSaves', '$UTF8ToString', '$callUserCallback', 'og_saves_done']);
  assert.deepEqual(Array.from(library.$OGSaves__deps), ['$FS']);
  assert.equal(library.og_saves_mount__proxy, 'sync');
  assert.equal(typeof library.og_saves_flush, 'function');
});
