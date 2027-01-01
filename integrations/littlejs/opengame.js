/** LittleJS calls this plugin from its existing init/update/render callbacks.
 * No engine globals are patched, so multiple scenes still share one SDK. */
export function createOpenGamePlugin({ onPause = () => {}, onMute = () => {}, onStats } = {}) {
  let client = null, initialization = null, disposed = false, drawn = false, sentReady = false;
  const state = { status: 'idle',
    get environment() { return disposed ? null : (client?.env ?? null); },
    player: null, paused: false, muted: false, fullscreen: false };
  const subscriptions = [];
  function requireClient() {
    if (disposed || !client) throw Object.assign(new Error('OpenGame is unavailable.'), { code: disposed ? 'disposed' : 'unavailable' });
    return client;
  }
  function reportReady() {
    if (!disposed && drawn && state.status === 'ready' && !sentReady) { sentReady = true; client.ready(); }
  }
  async function init(options) {
    if (disposed) return { ok: false, error: 'disposed' };
    if (initialization) return initialization;
    client = globalThis.OpenGame;
    if (!client?.init) {
      client = null; state.status = 'unavailable'; return { ok: false, error: 'unavailable' };
    }
    let settle;
    initialization = new Promise(resolve => { settle = resolve; });
    state.status = 'loading';
    const attach = register => {
      if (disposed) return;
      const off = register();
      if (disposed) off(); else subscriptions.push(off);
    };
    try {
      // Before any listener runs: the SDK keeps the options of the first call to reach it.
      const started = Promise.resolve(client.init(options));
      // Save initialization first: immediate pause/mute replay may call back
      // into this plugin or dispose it before subscription registration returns.
      attach(() => client.player.onChange(value => { state.player = value; }));
      attach(() => client.onPause(value => { state.paused = value; onPause(value); }));
      attach(() => client.audio.onHostMute(value => { state.muted = value; onMute(value); }));
      attach(() => client.fullscreen.onChange(value => { state.fullscreen = value; }));
      // Only when asked for, so a game without stats is not started on them.
      if (onStats) attach(() => client.stats?.onChange?.(onStats) ?? (() => {}));
      if (disposed) settle({ ok: false, error: 'disposed' });
      else started.then(environment => {
        if (disposed) { settle({ ok: false, error: 'disposed' }); return; }
        state.status = 'ready'; reportReady();
        settle({ ok: true, value: environment });
      }, () => {
        if (!disposed) state.status = 'unavailable';
        for (const off of subscriptions.splice(0)) off();
        settle({ ok: false, error: disposed ? 'disposed' : 'unavailable' });
      });
    } catch {
      for (const off of subscriptions.splice(0)) off();
      if (!disposed) state.status = 'unavailable';
      settle({ ok: false, error: disposed ? 'disposed' : 'unavailable' });
    }
    return initialization;
  }
  return Object.freeze({
    state,
    init,
    // Call after drawing the first frame a player can use, not after loading assets.
    afterRender() { drawn = true; reportReady(); },
    leaderboard: key => requireClient().leaderboard(key),
    // The SDK's own instance, so ids declared in opengame.json and the game_reported label are its.
    achievements: () => requireClient().achievements,
    // One slot of the player's progress, and the numbers opengame.json declares. The SDK's own too.
    save: (name, options) => requireClient().saves.slot(name, options),
    saves: () => requireClient().saves,
    stats: () => requireClient().stats,
    track: (name, props) => requireClient().track(name, props),
    signIn: () => requireClient().player.requestSignIn(),
    requestFullscreen: () => requireClient().fullscreen.request(),
    openLink: url => requireClient().openLink(url),
    dispose() {
      if (disposed) return;
      disposed = true; state.status = 'disposed';
      for (const off of subscriptions.splice(0)) off();
    },
  });
}
