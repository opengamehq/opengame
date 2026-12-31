// Load after lifecycle.js and transport.js, before the love.js runtime.
globalThis.OpenGameLoveHost = (() => {
  let transport;
  const get = () => transport ??= globalThis.OpenGameLuaTransport();
  return {
    available: () => typeof window !== 'undefined' && !!globalThis.OpenGame?.bridge &&
      typeof globalThis.OpenGameLuaTransport === 'function' &&
      typeof globalThis.OpenGameNativeConnect === 'function',
    request: (op, json) => get().request(op, json),
    env: () => get().env(), player: () => get().player(), ready: () => get().ready(),
    poll: () => get().poll(),
    close: () => { if (transport) { transport.close(); transport = undefined; } },
  };
})();
