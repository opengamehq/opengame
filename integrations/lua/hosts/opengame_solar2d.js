// Solar2D's JS module loader requires a window property matching the filename.
// Load lifecycle.js and transport.js in the exported HTML before the engine starts.
(function () {
  let transport;
  function get() {
    if (!transport) transport = globalThis.OpenGameLuaTransport();
    return transport;
  }
  globalThis.opengame_solar2d = {
    available: () => typeof window !== 'undefined' && !!globalThis.OpenGame?.bridge &&
      typeof globalThis.OpenGameLuaTransport === 'function' &&
      typeof globalThis.OpenGameNativeConnect === 'function',
    request: (op, json) => get().request(op, json),
    env: () => get().env(),
    player: () => get().player(),
    ready: () => get().ready(),
    poll: () => get().poll(),
    close: () => { if (transport) { transport.close(); transport = undefined; } },
  };
})();
