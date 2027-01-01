/** Native result ownership, shared by the C and Rust bindings. Cancelling an
 * engine future cannot cancel the SDK promise, so remember which request ids
 * native code still wants and drop every other result when it arrives. */
export function createBridgeBinding(getBridge, onMessage) {
  let bridge = null;
  const pending = new Set();
  function receive(kind, id, name, json) {
    if (kind === 'result') {
      // A cancelled request, or one from before a detach, still completes in
      // the core. Its result belongs to nobody, so it never reaches native code.
      if (!pending.delete(id)) return;
    }
    if (bridge) onMessage(kind, id, name, json);
  }
  return {
    attach() {
      if (bridge) return true;
      const next = getBridge();
      if (!next) return false;
      bridge = next;
      // The core replays player, pause, mute and fullscreen state here, so a
      // reattached game sees what changed while it was detached.
      try { next.setHandler(receive); } catch { bridge = null; return false; }
      return true;
    },
    detach() {
      const old = bridge;
      bridge = null;
      pending.clear();
      // Changing the SDK handler generation suppresses its outstanding results.
      old?.setHandler(null);
    },
    request(op, json) {
      if (!bridge) return 0;
      const id = bridge.request(op, json);
      pending.add(id);
      return id;
    },
    cancel(id) { pending.delete(id); },
    snapshot(kind) {
      return bridge ? (kind === 0 ? bridge.env() : bridge.player())
        : '{"ok":false,"error":"bridge_unavailable"}';
    },
    ready() { bridge?.ready(); },
  };
}
