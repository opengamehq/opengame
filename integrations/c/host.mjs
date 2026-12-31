/** Memory marshalling only. The SDK bridge owns validation and identity.
 * Kept self-contained so build.mjs embeds this exact function in the Emscripten library. */
export function createNativeHost(runtime, getBridge = () => globalThis.OpenGame?.bridge, createBinding) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });

  const heap = () => new Uint8Array(runtime.memory().buffer);
  function u32(value) {
    // A wasm i32 import arrives signed in JS, even for a C pointer/size_t.
    if (!Number.isInteger(value) || value < -2147483648 || value > 4294967295) {
      throw new RangeError('Invalid OpenGame memory offset');
    }
    return value >>> 0;
  }
  function copy(ptr, size) {
    ptr = u32(ptr); size = u32(size);
    if (ptr + size > heap().length) {
      throw new RangeError('Invalid OpenGame memory range');
    }
    return heap().slice(ptr, ptr + size);
  }
  const read = (ptr, size) => decoder.decode(copy(ptr, size));
  // Every string handed to native code carries a NUL, so its block is never empty.
  function allocate(text) {
    const bytes = encoder.encode(text), size = bytes.length + 1;
    const ptr = u32(runtime.alloc(size));
    if (!ptr) throw new Error('OpenGame allocation failed');
    const view = heap(); // malloc can grow memory, invalidating every earlier view.
    if (ptr + size > view.length) throw new RangeError('Invalid OpenGame allocation');
    view.set(bytes, ptr);
    view[ptr + bytes.length] = 0;
    return { ptr, size };
  }
  function deliver(kind, id, name, json) {
    const blocks = [];
    try {
      const n = allocate(name); blocks.push(n);
      const j = allocate(json); blocks.push(j);
      runtime.dispatch(kind === 'result' ? 0 : 1, id, n.ptr, n.size - 1, j.ptr, j.size - 1);
    } finally {
      for (const block of blocks.reverse()) runtime.free(block.ptr, block.size);
    }
  }
  const binding = createBinding(getBridge, deliver);
  return {
    og_bridge_attach() { return binding.attach() ? 1 : 0; },
    og_bridge_detach() { binding.detach(); },
    og_bridge_request(op, opSize, args, argsSize) { return binding.request(read(op, opSize), read(args, argsSize)); },
    og_bridge_cancel(id) { binding.cancel(id >>> 0); },
    og_bridge_ready() { binding.ready(); },
    og_bridge_snapshot(kind) { return allocate(binding.snapshot(kind)).ptr; },
  };
}
