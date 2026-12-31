const ownerKey = Symbol.for('opengame.ruffle.host.v1');
const pendingRestorations = new WeakMap();

/** Install before loading the SWF. One adapter owns the bridge callback for the
 * entire movie; scenes do not attach. */
export function installRuffleHost(player, { managePlayback = true, onError = () => {} } = {}) {
  const bridge = globalThis.OpenGame?.bridge;
  if (!bridge) throw new Error('Load the full OpenGame SDK before the Ruffle adapter.');
  if (!player || typeof player.ruffle !== 'function') throw new TypeError('Expected a Ruffle player element.');
  if (globalThis[ownerKey] || globalThis.OpenGameRuffle !== undefined) {
    throw new Error('Only one OpenGame Ruffle host may own this document.');
  }

  let attached = false, disposed = false, generation = 0, callback = null, ready = false;
  let hostPaused = false, hostMuted = false, resumeAfterPause = false, savedVolume = null;
  const fail = error => JSON.stringify({ ok: false, error });
  const requireAttached = () => {
    if (!attached || disposed) throw new Error('The OpenGame Ruffle client is not attached.');
  };
  const report = () => {
    try { onError(new Error('The OpenGame Ruffle callback could not be delivered.')); } catch { /* Cleanup still runs. */ }
  };

  function playback() {
    if (!managePlayback || !ready) return;
    const api = player.ruffle(1);
    if (hostPaused) {
      if (api.isPlaying) { resumeAfterPause = true; api.suspend(); }
    } else if (resumeAfterPause) {
      resumeAfterPause = false;
      api.resume();
    }
    if (hostMuted && savedVolume === null) { savedVolume = api.volume; api.volume = 0; }
    else if (!hostMuted && savedVolume !== null) { api.volume = savedVolume; savedVolume = null; }
  }

  function detach() {
    if (!attached) return;
    attached = false;
    generation++;
    // Clearing the handler also drops results still pending for this movie, so
    // a later attachment never receives answers to requests it did not make.
    bridge.setHandler(null);
    const restoration = { volume: savedVolume, resume: resumeAfterPause };
    // detach() is callable from AVM2 too. Restore only after that stack returns,
    // A new attachment adopts this baseline before taking fresh mute snapshots.
    if (managePlayback) pendingRestorations.set(player, restoration);
    if (managePlayback) queueMicrotask(() => {
      if (pendingRestorations.get(player) !== restoration) return;
      pendingRestorations.delete(player);
      if (!player.isConnected) return;
      try {
        const api = player.ruffle(1);
        if (restoration.volume !== null) api.volume = restoration.volume;
        if (restoration.resume) api.resume();
      } catch { report(); }
    });
    savedVolume = null;
    resumeAfterPause = false;
    ready = false;
    callback = null;
  }

  function receive(kind, id, name, json) {
    if (!attached) return;
    if (kind === 'event') {
      if (name === 'pause') hostPaused = JSON.parse(json);
      else if (name === 'mute') hostMuted = JSON.parse(json);
    }
    const owner = generation;
    queueMicrotask(() => {
      if (!attached || owner !== generation) return;
      try {
        // Defer even synchronous snapshot replay: re-entering AVM2 from inside
        // ExternalInterface.call is unnecessary and can interrupt construction.
        const delivered = player.ruffle(1).callExternalInterface(callback, kind, id, name, json);
        if (delivered !== true) throw new Error('Missing ActionScript receiver.');
        playback();
      } catch { report(); detach(); }
    });
  }

  const api = Object.freeze({
    attach(name) {
      if (disposed || attached || name !== '__opengameReceive') return fail('invalid_request');
      const restoration = managePlayback ? pendingRestorations.get(player) : null;
      if (restoration) {
        savedVolume = restoration.volume;
        resumeAfterPause = restoration.resume;
        pendingRestorations.delete(player);
      }
      callback = name;
      attached = true;
      generation++;
      bridge.setHandler(receive);
      return JSON.stringify({ ok: true, value: null });
    },
    request(operation, json) {
      requireAttached();
      return bridge.request(operation, json);
    },
    env() { requireAttached(); return bridge.env(); },
    player() { requireAttached(); return bridge.player(); },
    ready() {
      requireAttached(); ready = true; bridge.ready();
      const owner = generation;
      queueMicrotask(() => {
        if (!attached || owner !== generation) return;
        try { playback(); } catch { report(); detach(); }
      });
    },
    detach() { detach(); return true; },
  });
  globalThis[ownerKey] = api;
  globalThis.OpenGameRuffle = api;
  const onPageHide = event => { if (!event.persisted) dispose(); };
  globalThis.addEventListener('pagehide', onPageHide);

  function dispose() {
    if (disposed) return;
    detach();
    disposed = true;
    globalThis.removeEventListener('pagehide', onPageHide);
    if (globalThis.OpenGameRuffle === api) delete globalThis.OpenGameRuffle;
    if (globalThis[ownerKey] === api) delete globalThis[ownerKey];
  }
  return Object.freeze({ dispose });
}
