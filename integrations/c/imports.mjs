import { createNativeHost } from './host.mjs';
import { createBridgeBinding } from './lifecycle.mjs';

/** Bind before instantiation; attach from the program only after bind(instance).
 * Export memory, og_alloc, og_free and og_dispatch from the Wasm module. */
export function createOpenGameImports(getBridge) {
  let instance;
  const exports = () => {
    if (!instance) throw new Error('Bind the WebAssembly instance before using OpenGame');
    return instance.exports;
  };
  const opengame = createNativeHost({
    memory: () => exports().memory,
    alloc: size => exports().og_alloc(size),
    free: (ptr, size) => exports().og_free(ptr, size),
    dispatch: (...args) => exports().og_dispatch(...args),
  }, getBridge, createBridgeBinding);
  return { imports: { opengame }, bind(value) {
    if (instance && instance !== value) throw new Error('OpenGame imports are already bound');
    const exports = value?.exports;
    if (!(exports?.memory instanceof WebAssembly.Memory) ||
        !['og_alloc', 'og_free', 'og_dispatch'].every(name => typeof exports[name] === 'function')) {
      throw new TypeError('Export memory, og_alloc, og_free and og_dispatch for OpenGame');
    }
    instance = value;
  } };

}
