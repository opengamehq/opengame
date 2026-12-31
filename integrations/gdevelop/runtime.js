/* Source for the onFirstSceneLoaded JavaScript event in OpenGame.json.
 * The extension embeds this file; an exported game needs no extra script. */
function installOpenGameExtension(gdjs) {
  if (gdjs.__openGameServicesV1) return;
  // A paused or pushed scene keeps receiving player, pause, mute and fullscreen events it
  // is not draining, so the event queue drops its oldest entries past this size rather
  // than growing for as long as the scene sits there. DroppedEvents reports how many went.
  const EVENT_QUEUE_MAX = 1024;
  const states = new WeakMap();
  let nextRequest = 0;
  const initialResult = () => ({ id: 0, tag: "", operation: "", result: { ok: false, error: "unavailable" } });
  const initialEvent = () => ({ name: "", value: null });
  const get = scene => states.get(scene);
  function state(scene) {
    let value = get(scene);
    if (!value) {
      value = { sdk: null, disposed: false,
        pendingInits: new Set(), slots: new Map(), subscriptions: [], results: [], events: [], droppedEvents: 0, result: initialResult(), event: initialEvent(),
        paused: false, muted: false, fullscreen: false };
      states.set(scene, value);
    }
    return value;
  }
  const error = code => Object.assign(new Error(), { code });
  // Thrown errors and returned failures (rate_limited, say) both get the catalogue hint.
  // The global is the fallback for a scene that has not bound the SDK yet.
  const catalogue = s => (s.sdk ?? globalThis.OpenGame)?.errorCatalogue ?? [];
  function hinted(s, result) {
    if (!result || result.ok !== false || result.reason) return result;
    const entry = catalogue(s).find(row => row.code === result.error);
    return entry ? { ...result, reason: entry.hint } : result;
  }
  function failure(s, value) {
    const code = value && value.code;
    if (catalogue(s).some(row => row.code === code)) return hinted(s, { ok: false, error: code });
    return { ok: false, error: code === "unavailable" ? code : "invalid_request" };
  }
  function object(text) {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw error("invalid_request");
    return value;
  }
  // An empty meta or props field means "none", not a JSON document to reject.
  const optional = text => (typeof text === "string" && !text.trim() ? undefined : object(text));
  function event(s, name, value) {
    if (s.disposed) return;
    s.events.push({ name, value });
    if (s.events.length > EVENT_QUEUE_MAX) {
      const excess = s.events.length - EVENT_QUEUE_MAX;
      s.events.splice(0, excess);
      s.droppedEvents += excess;
    }
  }
  function bind(s) {
    if (s.sdk) return s.sdk;
    const sdk = globalThis.OpenGame;
    if (!sdk || typeof sdk.init !== "function") throw error("unavailable");
    if (s.subscriptions.length) return sdk;
    s.subscriptions.push(sdk.player.onChange(value => event(s, "player", value)));
    s.subscriptions.push(sdk.onPause(value => { s.paused = value; event(s, "pause", value); }));
    s.subscriptions.push(sdk.audio.onHostMute(value => { s.muted = value; event(s, "mute", value); }));
    s.subscriptions.push(sdk.fullscreen.onChange(value => { s.fullscreen = value; event(s, "fullscreen", value); }));
    return sdk;
  }
  // An SDK from before saves and stats answers unavailable, as no SDK does.
  function saveSlot(s, a) {
    if (!s.sdk.saves) throw error("unavailable");
    const slot = s.sdk.saves.slot(a.slot, a.version === undefined ? undefined : { version: a.version });
    if (!s.slots.has(slot)) {
      s.slots.set(slot, false);
      s.subscriptions.push(slot.onStatus(value => event(s, "saveStatus", value)));
    }
    return slot;
  }
  const stats = s => { if (!s.sdk.stats) throw error("unavailable"); return s.sdk.stats; };
  function watchStats(s) {
    if (s.statsWatched) return;
    if (!stats(s).onChange) throw error("unavailable");
    s.statsWatched = true;
    s.subscriptions.push(stats(s).onChange(value => event(s, "statsChanged", { stats: value })));
  }
  function execute(s, op, a) {
    const sdk = s.sdk;
    switch (op) {
      // Bound at once, so service calls made in the same frame as Initialize reach the
      // SDK, which is built to take them before init has finished. "SDK attached" reads
      // a separate flag that only a successful init sets.
      case "init": {
        const client = bind(s);
        s.sdk = client;
        const tracked = Promise.resolve(client.init(a)).then(value => {
          if (!s.disposed) s.initialized = true;
          return { ok: true, value };
        });
        // Removed as it settles, before any held ready's allSettled sees it.
        s.pendingInits.add(tracked);
        const untrack = () => { s.pendingInits.delete(tracked); };
        tracked.then(untrack, untrack);
        return tracked;
      }
      // Playable is a claim about a game that has its session, so a Mark playable made
      // while Initialize is pending waits for every pending Initialize rather than racing
      // them, and fails if none succeeded, as the Construct addon does. Without Initialize
      // there is no SDK and run() answers unavailable. The SDK's ready() starts init
      // itself, which is why the example sheet could mark playable on its first frame
      // and nothing complained (review of 23 Oct 2026).
      case "ready": {
        // Dispose clears the flag, so a ready queued behind a scene that has gone never fires.
        const mark = () => {
          if (!s.initialized) return { ok: false, error: "unavailable" };
          s.sdk.ready();
          return { ok: true, value: null };
        };
        // Each round waits for the inits pending at that moment to settle, so it never
        // re-attaches to one that has already rejected. Doing that while an earlier init
        // was still pending spun the microtask queue for ever and froze the tab (review
        // of #375, 23 Oct 2026).
        const settle = () => (s.initialized || !s.pendingInits.size ? mark()
          : Promise.allSettled([...s.pendingInits]).then(settle));
        return settle();
      }
      case "track": return sdk.track(a.name, a.props);
      case "signIn": return sdk.player.requestSignIn();
      case "fullscreen": return sdk.fullscreen.request();
      case "openLink": return sdk.openLink(a.url);
      case "board.submit": return sdk.leaderboard(a.key).submit(a.score, a.meta);
      case "board.top": return sdk.leaderboard(a.key).top({ limit: a.limit });
      case "board.me": return sdk.leaderboard(a.key).me();
      case "board.around": return sdk.leaderboard(a.key).around();
      case "achievements.unlock": return sdk.achievements.unlock(a.id);
      case "achievements.list": return sdk.achievements.list();
      case "saves.load": return saveSlot(s, a).load();
      case "saves.save": return saveSlot(s, a).save(a.data, { label: a.label });
      case "saves.flush": return saveSlot(s, a).flush();
      case "saves.clear": return saveSlot(s, a).clear();
      case "saves.list": if (!sdk.saves) throw error("unavailable"); return sdk.saves.list();
      // Asked for: without it the page starts the game again when another save takes this one's place.
      case "saves.watch": {
        const slot = saveSlot(s, a);
        if (!s.slots.get(slot)) { s.slots.set(slot, true); s.subscriptions.push(slot.onReplace(save => event(s, "saveReplaced", { slot: a.slot, save }))); }
        return { ok: true, value: null };
      }
      case "stats.add": return stats(s).add(a.key, a.value);
      case "stats.max": return stats(s).max(a.key, a.value);
      case "stats.min": return stats(s).min(a.key, a.value);
      case "stats.set": return stats(s).set(a.key, a.value);
      case "stats.get": return stats(s).get();
      case "stats.flush": return stats(s).flush();
      case "stats.watch": watchStats(s); return { ok: true, value: null };
      default: throw error("invalid_request");
    }
  }
  function run(scene, tag, operation, makeArgs) {
    const s = state(scene);
    const id = ++nextRequest;
    let pending;
    try {
      if (operation !== "init" && !s.sdk) throw error("unavailable");
      // Start synchronously so fullscreen and links land inside the browser's short
      // activation window after the input; GDevelop runs this in the frame loop, not the handler.
      pending = execute(s, operation, makeArgs());
    } catch (value) { pending = failure(s, value); }
    const deliver = result => { if (!s.disposed) s.results.push({ id, tag, operation, result: hinted(s, result) }); };
    Promise.resolve(pending).then(deliver, value => deliver(failure(s, value)));
    return id;
  }
  function dispose(scene) {
    const s = get(scene);
    if (!s) return;
    s.disposed = true;
    for (const off of s.subscriptions.splice(0)) off();
    s.results.length = s.events.length = 0;
    s.sdk = null; s.initialized = false;
    s.result = initialResult();
    s.event = initialEvent();
    states.delete(scene);
  }
  function takeResult(scene, tag) {
    const s = get(scene);
    if (!s) return;
    const i = s.results.findIndex(item => !tag || item.tag === tag);
    s.result = i < 0 ? initialResult() : s.results.splice(i, 1)[0];
  }
  function takeEvent(scene, name) {
    const s = get(scene);
    if (!s) return;
    // Unfiltered reads take the head in constant time; filtered reads scan once and
    // splice once, so draining a queue of n matching events costs O(n) per frame
    // rather than the O(n^2) of rebuilding the array on every read.
    const i = !name ? (s.events.length ? 0 : -1) : s.events.findIndex(item => item.name === name);
    s.event = i < 0 ? initialEvent() : s.events.splice(i, 1)[0];
  }
  // Asking is what starts it, so an event sheet needs no action first. Only the newest is worth
  // reading: each one holds every stat.
  function takeStats(scene) {
    const s = get(scene);
    if (!s || !s.sdk) return false;
    if (s.sdk.stats?.onChange) watchStats(s);
    const last = s.events.filter(item => item.name === "statsChanged").pop();
    if (!last) return false;
    s.events = s.events.filter(item => item.name !== "statsChanged");
    s.event = last;
    return true;
  }
  gdjs.__openGameServicesV1 = { get, object, optional, run, dispose, takeResult, takeEvent, takeStats,
    initialResult, initialEvent };
}
