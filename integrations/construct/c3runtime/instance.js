import { owners, localFailure } from "./support.js";

const C3 = globalThis.C3;

C3.Plugins.OpenGame_Services.Instance = class OpenGameInstance extends globalThis.ISDKInstanceBase {
  constructor() {
    super();
    this._bridge = null;
    this._released = false;
    this._generation = 0;
    this._pending = new Map();
    this._queue = [];
    this._localId = 0;
    this._lastRequestId = 0;
    this._initialized = false;
    this._initRequests = new Set();
    this._waitingReady = [];
    this._result = { id: 0, tag: "", name: "", value: { ok: false, error: "unavailable" } };
    this._event = { id: 0, name: "", value: null };
    this._paused = false;
    this._muted = false;
    this._fullscreen = false;
    this._setTicking(true);
  }

  _connect() {
    if (this._released) throw new Error("disposed");
    if (this._bridge) return;
    const bridge = globalThis.OpenGame?.bridge;
    if (!bridge) throw new Error("unavailable");
    if (owners.has(bridge)) throw new Error("busy");
    owners.set(bridge, this);
    this._bridge = bridge;
    try {
      // One handler owns every service for this single global plugin.
      // Install it only on initialization; requests never replace it.
      bridge.setHandler((kind, id, name, json) => {
        if (this._bridge !== bridge || this._released) return;
        const value = JSON.parse(json);
        if (kind === "result") {
          const tag = this._pending.get(id);
          if (tag === undefined) return;
          this._pending.delete(id);
          this._queue.push({ kind, id, name, tag, value });
          if (name === "init") this._settleInit(id, value);
        } else {
          this._queue.push({ kind, id, name, value });
        }
      });
    } catch (error) {
      owners.delete(bridge);
      this._bridge = null;
      throw error;
    }
  }

  _requireBridge() {
    if (!this._bridge) throw new Error("unavailable");
    return this._bridge;
  }

  _failure(tag, name, error) {
    const id = --this._localId;
    this._lastRequestId = id;
    this._queue.push({ kind: "result", id, tag, name, value: localFailure(error) });
  }

  _request(tag, name, args) {
    try {
      const bridge = this._requireBridge();
      const id = bridge.request(name, JSON.stringify(args()));
      this._pending.set(id, tag);
      if (name === "init") this._initRequests.add(id);
      this._lastRequestId = id;
    } catch (error) { this._failure(tag, name, error); }
  }

  // Playable is a claim about a game that has its session, so Mark playable made while
  // Initialize is pending waits for it rather than racing it, and fails if it fails.
  // The SDK's ready() starts init itself, which is why the example sheet could mark
  // playable on its first frame and nothing complained (review of 23 Oct 2026). The
  // GDevelop extension holds the same rule; keep the two in step.
  _ready(tag) {
    try {
      const bridge = this._requireBridge();
      if (!this._initialized && this._initRequests.size) {
        const id = --this._localId;
        this._lastRequestId = id;
        this._waitingReady.push({ id, tag });
        return;
      }
      if (!this._initialized) throw new Error("unavailable");
      this._sync(tag, "ready", () => { bridge.ready(); return { ok: true, value: null }; });
    } catch (error) { this._failure(tag, "ready", error); }
  }

  _settleInit(id, value) {
    this._initRequests.delete(id);
    if (value.ok) this._initialized = true;
    // Another Initialize still in flight may yet succeed, so a failure waits for it.
    if (!this._initialized && this._initRequests.size) return;
    const waiting = this._waitingReady.splice(0);
    const result = this._initialized ? { ok: true, value: null } : value;
    for (const item of waiting) this._queue.push({ kind: "result", id: item.id, tag: item.tag, name: "ready", value: result });
    // After the results are queued, so a throw here cannot leave a ready unanswered.
    if (waiting.length && this._initialized) {
      try { this._bridge.ready(); } catch { /* the SDK reports its own failures */ }
    }
  }

  _sync(tag, name, run) {
    try {
      const value = run(this._requireBridge());
      const id = --this._localId;
      this._lastRequestId = id;
      this._queue.push({ kind: "result", id, tag, name, value });
    } catch (error) { this._failure(tag, name, error); }
  }

  _tick() {
    // Event sheets execute on a Construct tick, never from a bridge callback.
    // New work goes to the next tick, so a result action cannot recurse forever.
    const batch = this._queue.splice(0);
    const generation = this._generation;
    for (const item of batch) {
      if (this._released || generation !== this._generation) break;
      if (item.kind === "result") {
        this._result = item;
        this._trigger(C3.Plugins.OpenGame_Services.Cnds.OnAnyResult);
        if (this._released || generation !== this._generation) break;
        this._trigger(C3.Plugins.OpenGame_Services.Cnds.OnResult);
      } else {
        this._event = item;
        // Apply each transition beside its event. A pause followed by a resume
        // before this tick must still expose the paused state in the first event.
        if (item.name === "pause") this._paused = item.value;
        if (item.name === "mute") this._muted = item.value;
        if (item.name === "fullscreen") this._fullscreen = item.value;
        this._trigger(C3.Plugins.OpenGame_Services.Cnds.OnAnyEvent);
        if (this._released || generation !== this._generation) break;
        this._trigger(C3.Plugins.OpenGame_Services.Cnds.OnEvent);
        if (this._released || generation !== this._generation) break;
        if (item.name === "statsChanged") this._trigger(C3.Plugins.OpenGame_Services.Cnds.OnStatsChanged);
      }
      if (generation !== this._generation) break;
    }
  }

  _dispose() {
    const bridge = this._bridge;
    ++this._generation;
    // Detaching the handler suppresses late callbacks for requests still in flight.
    if (bridge && owners.get(bridge) === this) {
      bridge.setHandler(null);
      owners.delete(bridge);
    }
    this._bridge = null;
    this._pending.clear();
    this._queue.length = 0;
    this._paused = this._muted = this._fullscreen = false;
    this._result = { id: 0, tag: "", name: "", value: { ok: false, error: "unavailable" } };
    this._event = { id: 0, name: "", value: null };
    this._lastRequestId = 0;
    this._initialized = false;
    this._initRequests.clear();
    this._waitingReady.length = 0;
  }

  _release() {
    this._dispose();
    this._released = true;
    super._release();
  }

  _saveToJson() { return {}; }
  _loadFromJson() {
    // Pending requests cannot be restored from a Construct savegame.
    this._dispose();
  }
};
