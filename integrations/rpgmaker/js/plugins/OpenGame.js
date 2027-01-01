/*:
 * @target MZ
 * @plugindesc OpenGame services for MZ and MV web exports (0.1.0).
 * @author OpenGame
 * @url https://opengame.io
 *
 * @param EventVariable
 * @text Latest event variable
 * @type variable
 * @default 0
 * @desc Optional variable receiving {name, args}. Zero disables it.
 *
 * @command Request
 * @text Call OpenGame
 * @desc Call a service. The result variable receives the complete result object.
 * @arg operation
 * @type select
 * @option init
 * @option track
 * @option signIn
 * @option fullscreen
 * @option openLink
 * @option board.submit
 * @option board.top
 * @option board.me
 * @option board.around
 * @option achievements.unlock
 * @option achievements.list
 * @option saves.load
 * @option saves.save
 * @option saves.flush
 * @option saves.clear
 * @option saves.list
 * @option saves.watch
 * @option stats.add
 * @option stats.max
 * @option stats.min
 * @option stats.set
 * @option stats.get
 * @option stats.flush
 * @option stats.watch
 * @default init
 * @arg arguments
 * @text Arguments (JSON object)
 * @type multiline_string
 * @default {}
 * @arg resultVariable
 * @text Result variable
 * @type variable
 * @default 0
 * @arg wait
 * @text Wait for result
 * @type boolean
 * @default true
 *
 * @command Ready
 * @text Report playable frame
 * @desc Call after the first frame the player can use, after init has completed.
 *
 * @command Dispose
 * @text Dispose plugin
 * @desc Terminal cleanup; the page must reload to use the plugin again.
 *
 * @help
 * Install as js/plugins/OpenGame.js and enable in Plugin Manager.
 * Requires the full injected window.OpenGame SDK before game startup. No CDN
 * or credentials. Web only; no SDK means unavailable.
 *
 * MZ: Call OpenGame(init), wait, then Report playable frame when playable.
 * MV: OpenGame Request init 10 {}
 *     OpenGame Request board.submit 10 {"key":"score","score":100}
 *     OpenGame Ready
 *     OpenGame Dispose
 * MV Request always waits. The number is the result variable (0 discards).
 * JSON after it is joined with spaces; do not wrap the whole JSON in quotes.
 * MZ JSON supports \V[n] interpolation; MV supports it too.
 *
 * Every Request resolves {ok:true,value:...} or {ok:false,error,reason?}.
 * Catalogue errors also include retryable. Read result.ok before value.
 * EventVariable holds only the latest event. Use OpenGameRPGMaker.on to
 * receive every event, without a lossy variable queue.
 *
 * OpenGameRPGMaker.state exposes paused/muted/fullscreen/player/environment,
 * and stats once stats.watch has been called.
 * Apply pause and mute in your game's logic/audio integration. This plugin
 * does not pause SceneManager or change the player's saved volume settings.
 * Services use the global directly. It never calls bridge.setHandler and
 * cannot replace another native adapter's exclusive bridge handler.
 * See the distributed README for command arguments and lifecycle details.
 */
(function () {
  'use strict';
  var scope = window;
  if (scope.OpenGameRPGMaker) return;
  var pluginName = 'OpenGame';
  var parameters = PluginManager.parameters(pluginName);
  var eventVariable = Number(parameters.EventVariable || 0);
  var client = null;
  var initialization = null;
  var disposed = false;
  var subscriptions = [];
  var listeners = new Set();
  var commandWaits = new WeakMap();
  var state = { status: 'idle', player: null, stats: null, paused: false, muted: false, fullscreen: false };
  // The SDK replaces env after delayed handshakes and session changes.
  Object.defineProperty(state, 'environment', { enumerable: true, get: function () { return client ? client.env : null; } });

  function fail(code, reason) { return { ok: false, error: code, reason: reason || code }; }
  function ok(value) { return { ok: true, value: value === undefined ? null : value }; }
  function failure(error) {
    var entry = client && client.errorCatalogue && client.errorCatalogue.find(function (item) { return item.code === (error && error.code); });
    if (entry) return { ok: false, error: entry.code, reason: entry.hint, retryable: entry.retryable };
    if (error && ['disposed', 'unavailable'].indexOf(error.code) >= 0) return fail(error.code);
    return fail('invalid_request');
  }
  function emit(name, args) {
    if (disposed) return;
    var event = { name: name, args: args };
    if (eventVariable > 0 && scope.$gameVariables) scope.$gameVariables.setValue(eventVariable, event);
    listeners.forEach(function (listener) {
      try { Promise.resolve(listener(event)).catch(function () {}); } catch (_) { /* One event must not silence later events. */ }
    });
  }
  function getClient() {
    if (disposed) throw { code: 'disposed' };
    if (!client) throw { code: 'unavailable' };
    return client;
  }
  function init(args) {
    if (disposed) return Promise.resolve(fail('disposed'));
    if (initialization) return initialization;
    client = scope.OpenGame;
    if (!client || typeof client.init !== 'function') {
      client = null;
      state.status = 'unavailable';
      return Promise.resolve(fail('unavailable', 'Load the full OpenGame global before the game.'));
    }
    // Save the promise before subscribing: immediate state replay can reenter
    // init or dispose from another plugin's listener.
    var settle;
    initialization = new Promise(function (resolve) { settle = resolve; });
    state.status = 'loading';
    function attach(register) {
      if (disposed) return;
      var off = register();
      if (disposed) off(); else subscriptions.push(off);
    }
    try {
      // Before any listener runs: the SDK keeps the options of the first call to reach it.
      var started = Promise.resolve(client.init(args));
      attach(function () { return client.player.onChange(function (value) { state.player = value; emit('player', [value]); }); });
      attach(function () { return client.onPause(function (value) { state.paused = value; emit('pause', [value]); }); });
      attach(function () { return client.audio.onHostMute(function (value) { state.muted = value; emit('mute', [value]); }); });
      attach(function () { return client.fullscreen.onChange(function (value) { state.fullscreen = value; emit('fullscreen', [value]); }); });
      if (disposed) { settle(fail('disposed')); return initialization; }
      started.then(function (environment) {
        if (disposed) { settle(fail('disposed')); return; }
        state.status = 'ready';
        settle(ok(environment));
      }, function () {
        subscriptions.splice(0).forEach(function (off) { off(); });
        if (!disposed) state.status = 'unavailable';
        settle(fail(disposed ? 'disposed' : 'unavailable'));
      });
    } catch (error) {
      subscriptions.splice(0).forEach(function (off) { off(); });
      if (!disposed) state.status = 'unavailable';
      settle(failure(error));
    }
    return initialization;
  }
  // An SDK from before saves and stats answers unavailable, as no SDK does.
  var heard = new Set();
  var watched = new Set();
  var statsWatched = false;
  function saveSlot(sdk, args) {
    if (!sdk.saves) throw { code: 'unavailable' };
    var slot = sdk.saves.slot(args.slot, args.version === undefined ? undefined : { version: args.version });
    if (!heard.has(slot)) { heard.add(slot); subscriptions.push(slot.onStatus(function (value) { emit('saveStatus', [value]); })); }
    return slot;
  }
  function stats(sdk) { if (!sdk.stats) throw { code: 'unavailable' }; return sdk.stats; }
  function execute(op, args) {
    if (op === 'init') return init(args);
    var sdk = getClient();
    switch (op) {
      case 'track': return sdk.track(args.name, args.props || {});
      case 'signIn': return sdk.player.requestSignIn();
      case 'fullscreen': return sdk.fullscreen.request();
      case 'openLink': return sdk.openLink(args.url);
      case 'board.submit': return sdk.leaderboard(args.key).submit(args.score, args.meta);
      case 'board.top': return sdk.leaderboard(args.key).top(args.limit === undefined ? undefined : { limit: args.limit });
      case 'board.me': return sdk.leaderboard(args.key).me();
      case 'board.around': return sdk.leaderboard(args.key).around();
      case 'achievements.unlock': return sdk.achievements.unlock(args.id);
      case 'achievements.list': return sdk.achievements.list();
      case 'saves.load': return saveSlot(sdk, args).load();
      case 'saves.save': return saveSlot(sdk, args).save(args.data, { label: args.label });
      case 'saves.flush': return saveSlot(sdk, args).flush();
      case 'saves.clear': return saveSlot(sdk, args).clear();
      case 'saves.list': if (!sdk.saves) throw { code: 'unavailable' }; return sdk.saves.list();
      // Asked for: without it the page starts the game again when another save takes this one's place.
      case 'saves.watch': {
        var slot = saveSlot(sdk, args);
        if (!watched.has(slot)) { watched.add(slot); subscriptions.push(slot.onReplace(function (save) { emit('saveReplaced', [{ slot: args.slot, save: save }]); })); }
        return ok();
      }
      case 'stats.add': return stats(sdk).add(args.key, args.value);
      case 'stats.max': return stats(sdk).max(args.key, args.value);
      case 'stats.min': return stats(sdk).min(args.key, args.value);
      case 'stats.set': return stats(sdk).set(args.key, args.value);
      case 'stats.get': return stats(sdk).get();
      case 'stats.flush': return stats(sdk).flush();
      // Once. The event then comes when they are read and whenever one changes, whoever changed it.
      case 'stats.watch':
        if (!stats(sdk).onChange) throw { code: 'unavailable' };
        if (!statsWatched) { statsWatched = true; subscriptions.push(stats(sdk).onChange(function (value) { state.stats = value; emit('statsChanged', [{ stats: value }]); })); }
        return ok();
      default: return fail('invalid_request');
    }
  }
  function request(op, args) {
    // Execute now, before a Promise turn, so gesture-gated calls retain activation.
    if (disposed) return Promise.resolve(fail('disposed'));
    if (typeof op !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) return Promise.resolve(fail('invalid_request'));
    try {
      return Promise.resolve(execute(op, args)).then(function (result) {
        return disposed ? fail('disposed') : result;
      }, failure);
    } catch (error) { return Promise.resolve(failure(error)); }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    state.status = 'disposed';
    subscriptions.splice(0).forEach(function (off) { off(); });
    listeners.clear();
    scope.removeEventListener('pagehide', onPageHide);
  }
  scope.OpenGameRPGMaker = Object.freeze({
    state: state,
    request: function (op, args) { return request(op, args === undefined ? {} : args); },
    ready: function () {
      // Said while the SDK is still starting, it is passed on once it has.
      if (state.status === 'loading') { initialization.then(function (result) { if (result.ok && !disposed) client.ready(); }); return ok(); }
      return state.status === 'ready' ? (getClient().ready(), ok()) : fail(disposed ? 'disposed' : 'unavailable');
    },
    on: function (listener) {
      if (disposed) return function () {};
      listeners.add(listener);
      return function () { listeners.delete(listener); };
    },
    dispose: dispose
  });
  function onPageHide(event) {
    // A cached page returns to this same plugin instance, so it keeps the
    // services and subscriptions that the restored game uses.
    if (!event.persisted) dispose();
  }
  scope.addEventListener('pagehide', onPageHide);

  function commandRequest(interpreter, args) {
    var variable = Number(args.resultVariable || 0);
    var variables = scope.$gameVariables;
    // Bind to the current game, so an old async command cannot write into a
    // different save or a New Game created while its request was in flight.
    var token = { pending: true };
    if (args.wait !== 'false') { commandWaits.set(interpreter, token); interpreter.setWaitMode('opengame'); }
    var value;
    try {
      var json = String(args.arguments || '{}').replace(/\\V\[(\d+)\]/gi, function (_, id) { return String(variables.value(Number(id))); });
      value = JSON.parse(json);
    } catch (_) { value = null; }
    request(args.operation, value).then(function (result) {
      if (variable > 0 && variables && variables === scope.$gameVariables) variables.setValue(variable, result);
      token.pending = false;
    }, function () { token.pending = false; });
  }
  var updateWaitMode = Game_Interpreter.prototype.updateWaitMode;
  Game_Interpreter.prototype.updateWaitMode = function () {
    if (this._waitMode !== 'opengame') return updateWaitMode.call(this);
    // Pending JS callbacks cannot survive a saved game's serialization. A
    // restored interpreter has no WeakMap entry and must not wait forever.
    var token = commandWaits.get(this);
    if (token && token.pending) return true;
    commandWaits.delete(this);
    this._waitMode = '';
    return false;
  };
  if (typeof PluginManager.registerCommand === 'function') {
    PluginManager.registerCommand(pluginName, 'Request', function (args) { commandRequest(this, args); });
    PluginManager.registerCommand(pluginName, 'Ready', function () { scope.OpenGameRPGMaker.ready(); });
    PluginManager.registerCommand(pluginName, 'Dispose', dispose);
  }
  var pluginCommand = Game_Interpreter.prototype.pluginCommand;
  Game_Interpreter.prototype.pluginCommand = function (command, args) {
    if (pluginCommand) pluginCommand.call(this, command, args);
    if (command.toLowerCase() !== 'opengame') return;
    var name = String(args[0] || '').toLowerCase();
    if (name === 'request') commandRequest(this, { operation: args[1], resultVariable: args[2], arguments: args.slice(3).join(' '), wait: 'true' });
    else if (name === 'ready') scope.OpenGameRPGMaker.ready();
    else if (name === 'dispose') dispose();
  };
}());
