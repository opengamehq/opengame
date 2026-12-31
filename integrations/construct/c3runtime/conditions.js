globalThis.C3.Plugins.OpenGame_Services.Cnds = {
  OnResult(tag) { return this._result.tag === tag; },
  OnAnyResult() { return true; },
  OnEvent(name) { return this._event.name === name; },
  OnAnyEvent() { return true; },
  OnStatsChanged() { return true; },
  ResultOK() { return this._result.value.ok === true; },
  // Attached means init succeeded, not only that Initialize found the bridge, as GDevelop's
  // SDK attached reads it. A failed init leaves the bridge owned and this false.
  IsAvailable() { return !!this._bridge && this._initialized; },
  HasCapability(name) {
    if (!this._bridge) return false;
    return JSON.parse(this._bridge.env()).capabilities.includes(name);
  },
  IsPaused() { return this._paused; },
  IsMuted() { return this._muted; },
  IsFullscreen() { return this._fullscreen; }
};
