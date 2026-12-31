globalThis.C3.Plugins.OpenGame_Services.Exps = {
  EnvironmentJSON() { return this._bridge ? this._bridge.env() : "{}"; },
  PlayerJSON() { return this._bridge ? this._bridge.player() : "{}"; },
  LastRequestId() { return this._lastRequestId; },
  ResultId() { return this._result.id; },
  ResultTag() { return this._result.tag; },
  ResultOperation() { return this._result.name; },
  ResultJSON() { return JSON.stringify(this._result.value); },
  ValueJSON() { return JSON.stringify(this._result.value.value ?? null); },
  ErrorCode() { return this._result.value.ok ? "" : this._result.value.error; },
  ErrorReason() { return this._result.value.ok ? "" : (this._result.value.reason ?? this._result.value.error); },
  EventName() { return this._event.name; },
  EventJSON() { return JSON.stringify(this._event.value); }
};
