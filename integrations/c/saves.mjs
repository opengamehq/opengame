/** Saves for Emscripten games: a folder in Emscripten's file system kept in IndexedDB.
 *
 * Emscripten already has the whole mechanism, IDBFS and FS.syncfs, and this adds none
 * of its own storage. What it adds is the order, because both directions of syncfs make
 * the other side match, deletions included, and the obvious uses of it lose a save:
 *
 * - FS.syncfs syncs every mount in the file system, so a game that mounts IDBFS for
 *   something else would have that folder read over, or written early, by ours. Only this
 *   mount is synced, through IDBFS's own syncfs for it, which is what FS.syncfs calls for
 *   each mount. A game should still not call FS.syncfs itself while this folder is in
 *   use: a read from it would put back the stored copy of a save not yet written.
 * - A write to IndexedDB before the first read has finished replaces the stored saves
 *   with whatever the empty folder holds. So nothing is written until the read
 *   succeeded, and after a failed read nothing is written at all, which keeps the
 *   player's old saves rather than replacing them with an empty folder.
 * - Two syncfs calls at once interleave their reconciliations (Emscripten warns about
 *   it). So there is one at a time, and a request made during one runs once after it.
 * - A tab is closed, or sent to the background on a phone and killed there, without the
 *   game being told. So a pending write runs at once on pagehide and when the page is
 *   hidden, rather than waiting out the delay. One exception: when a write is already in
 *   flight, the newer one runs only once that finishes, because two at once interleave,
 *   and a tab that is closing may not wait for it.
 *
 * IDBFS's own autoPersist mount option is not used, because it writes on every change,
 * including any the game makes before the first read is back, which is the first case
 * above. Self-contained so build.mjs embeds this exact function in opengame.js, beside
 * the bridge marshaller. */
export function createSaves(getFS, getIDBFS, scope = globalThis, delayMs = 500) {
  let state = 'idle', dirty = false, syncing = false, timer = null, mount = null;
  const sync = (populate, done) => getIDBFS().syncfs(mount, populate, done);
  function write() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (state !== 'ready' || !dirty) return;
    if (syncing) return; // The write in flight runs this one again when it finishes.
    dirty = false; syncing = true;
    sync(false, error => {
      syncing = false;
      // A failed write is owed again, so the next flush, hidden page or pagehide retries
      // it. Not on a timer: a full disk would fail every half second for nothing.
      if (error) dirty = true;
      else if (dirty) write();
    });
  }
  function soon() {
    if (state !== 'ready' || syncing || timer !== null) return;
    timer = setTimeout(write, delayMs);
  }
  const hidden = () => { if (scope.document?.visibilityState === 'hidden') write(); };
  return {
    /** Starts once. Returns false when it cannot: already mounted, no IDBFS linked
     * (-lidbfs.js), or a path the file system refuses. `done(ok)` runs exactly once,
     * after the read, and the game should read its saves only then. */
    mount(path, done) {
      const fs = getFS(), idbfs = getIDBFS();
      if (state !== 'idle' || !fs || !idbfs || typeof path !== 'string' || !path.startsWith('/') || path === '/') return false;
      try {
        fs.mkdirTree(path);
        mount = fs.mount(idbfs, {}, path).mount;
      } catch { return false; }
      if (!mount) return false;
      state = 'loading';
      sync(true, error => {
        state = error ? 'failed' : 'ready';
        if (!error) {
          scope.addEventListener?.('pagehide', write);
          scope.document?.addEventListener?.('visibilitychange', hidden);
          if (dirty) soon();
        }
        done(!error);
      });
      return true;
    },
    /** Ask for the folder to reach IndexedDB. Cheap to call after every save: calls
     * within `delayMs` of each other become one write. Before the read finishes the
     * request waits for it; after a failed read it is dropped. */
    flush() { dirty = true; soon(); },
    get state() { return state; },
  };
}
