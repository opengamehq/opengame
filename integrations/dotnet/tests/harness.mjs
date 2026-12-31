import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = new URL('../../', import.meta.url);
export const source = path => readFileSync(new URL(path, root), 'utf8');
export function harness(extra = {}) {
  let handler = null, nextId = 0;
  const requests = [];
  const context = vm.createContext({ window: {}, console, TextEncoder, TextDecoder, Uint8Array, ...extra });
  const bridge = {
    setHandler(value) { handler = value; if (value) { try { value('event', 0, 'pause', '{"paused":false}'); } catch {} } },
    request(op, json) { const id = ++nextId; requests.push({ id, op, json }); return id; },
    env: () => '{}', player: () => '{}', ready() {},
  };
  context.OpenGame = { bridge };
  vm.runInContext(source('dotnet/wwwroot/lifecycle.js'), context);
  return {
    context, bridge, requests,
    connect: (fn, connected) => context.OpenGameNativeConnect(fn, connected),
    get handler() { return handler; },
    result(id, value, ok = true) {
      const request = requests.find(r => r.id === id);
      handler?.('result', id, request.op, JSON.stringify(ok ? { ok, value } : { ok, error: 'failed' }));
    },
    event(name, json = '{}') { handler?.('event', 0, name, json); },
    load(path, exports = []) {
      const script = source(path).replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
      vm.runInContext(script + (exports.length ? `\nglobalThis.module = {${exports.join(',')}};` : ''), context,
        { filename: fileURLToPath(new URL(path, root)) });
      return context.module;
    },
  };
}
