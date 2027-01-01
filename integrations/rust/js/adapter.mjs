// wasm-bindgen copies every string into Rust, so nothing here outlives a call.
let handler = null;
const binding = createBridgeBinding(() => globalThis.OpenGame?.bridge,
  (kind, id, name, json) => handler?.(kind, id, name, json));
export function attach(next) {
  handler = next;
  if (!binding.attach()) { handler = null; throw new Error('bridge_unavailable'); }
}
export function detach() { handler = null; binding.detach(); }
export function cancel(id) { binding.cancel(id); }
export function request(operation, json) {
  const id = binding.request(operation, json);
  if (!id) throw new Error('bridge_unavailable');
  return id;
}
export function snapshot(kind) { return binding.snapshot(kind); }
export function ready() { binding.ready(); }
