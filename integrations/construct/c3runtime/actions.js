import { jsonObject } from "./support.js";

globalThis.C3.Plugins.OpenGame_Services.Acts = {
  Initialize(tag, options) {
    let parsed;
    // The options first: the SDK keeps those of the first call to reach it, so a mistake in them is not to start it.
    try { parsed = jsonObject(options); this._connect(); }
    catch (error) { this._failure(tag, "init", error); return; }
    this._request(tag, "init", () => parsed);
  },
  Ready(tag) { this._ready(tag); },
  Track(tag, name, props) { this._request(tag, "track", () => ({ name, props: jsonObject(props) })); },
  OpenLink(tag, url) { this._request(tag, "openLink", () => ({ url })); },
  Fullscreen(tag) { this._request(tag, "fullscreen", () => ({})); },
  SignIn(tag) { this._request(tag, "signIn", () => ({})); },
  SubmitScore(tag, key, score, meta) { this._request(tag, "board.submit", () => ({ key, score, meta: jsonObject(meta) })); },
  TopScores(tag, key, limit) { this._request(tag, "board.top", () => ({ key, limit })); },
  MyScore(tag, key) { this._request(tag, "board.me", () => ({ key })); },
  AroundMe(tag, key) { this._request(tag, "board.around", () => ({ key })); },
  UnlockAchievement(tag, id) { this._request(tag, "achievements.unlock", () => ({ id })); },
  ListAchievements(tag) { this._request(tag, "achievements.list", () => ({})); },
  LoadSave(tag, slot, version) { this._request(tag, "saves.load", () => ({ slot, version })); },
  StoreSave(tag, slot, version, data, label) { this._request(tag, "saves.save", () => ({ slot, version, data: JSON.parse(data), label: label || undefined })); },
  FlushSave(tag, slot) { this._request(tag, "saves.flush", () => ({ slot })); },
  ClearSave(tag, slot) { this._request(tag, "saves.clear", () => ({ slot })); },
  ListSaves(tag) { this._request(tag, "saves.list", () => ({})); },
  WatchSave(tag, slot) { this._request(tag, "saves.watch", () => ({ slot })); },
  AddStat(tag, key, value) { this._request(tag, "stats.add", () => ({ key, value })); },
  MaxStat(tag, key, value) { this._request(tag, "stats.max", () => ({ key, value })); },
  MinStat(tag, key, value) { this._request(tag, "stats.min", () => ({ key, value })); },
  SetStat(tag, key, value) { this._request(tag, "stats.set", () => ({ key, value })); },
  ReadStats(tag) { this._request(tag, "stats.get", () => ({})); },
  WatchStats(tag) { this._request(tag, "stats.watch", () => ({})); },
  Dispose() { this._dispose(); }
};
