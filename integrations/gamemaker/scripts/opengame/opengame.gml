/// OpenGame browser extension. Call connect and poll from one persistent controller.
/// Native targets return unavailable without calling any JavaScript functions. os_browser names the browser
/// an HTML5 export is in, whatever the system, and is browser_not_a_browser everywhere else, GX.games included.
function opengame_connect() {
    if (os_browser == browser_not_a_browser) return false;
    return OGGM_Connect() == 1;
}

function opengame_disconnect() {
    if (os_browser == browser_not_a_browser) return true;
    return OGGM_Disconnect() == 1;
}

function opengame_connected() {
    if (os_browser == browser_not_a_browser) return false;
    return OGGM_Connected() == 1;
}

function opengame_last_error() {
    if (os_browser == browser_not_a_browser) {
        return { ok: false, error: "unavailable", reason: "OpenGame requires a browser export." };
    }
    var _json = OGGM_LastError();
    return _json == "" ? undefined : json_parse(_json);
}

/// Returns undefined when empty. event.id is a request id for results and 0 for
/// player, pause, mute, fullscreen, saveStatus, saveReplaced and statsChanged events.
function opengame_poll() {
    if (!opengame_connected()) return undefined;
    var _json = OGGM_Poll();
    if (_json == "") return undefined;
    return json_parse(_json);
}

/// Returns a positive SDK request id, or -1 when the extension is disconnected.
function opengame_request(_operation, _args = undefined) {
    if (!opengame_connected()) return -1;
    if (is_undefined(_args)) _args = {};
    return OGGM_Request(_operation, json_stringify(_args));
}

function opengame_init(_options = undefined) {
    return opengame_request("init", _options);
}

function opengame_env() {
    if (!opengame_connected()) return undefined;
    return json_parse(OGGM_Env());
}

function opengame_player() {
    if (!opengame_connected()) return undefined;
    return json_parse(OGGM_Player());
}

function opengame_ready() {
    if (!opengame_connected()) return false;
    return OGGM_Ready() == 1;
}

function opengame_sign_in() { return opengame_request("signIn"); }
function opengame_fullscreen() { return opengame_request("fullscreen"); }
function opengame_open_link(_url) { return opengame_request("openLink", { url: _url }); }

function opengame_track(_name, _props = undefined) {
    if (is_undefined(_props)) _props = {};
    return opengame_request("track", { name: _name, props: _props });
}

function opengame_board_submit(_key, _score, _meta = undefined) {
    var _args = { key: _key, score: _score };
    if (!is_undefined(_meta)) _args.meta = _meta;
    return opengame_request("board.submit", _args);
}

function opengame_board_top(_key, _limit = undefined) {
    var _args = { key: _key };
    if (!is_undefined(_limit)) _args.limit = _limit;
    return opengame_request("board.top", _args);
}

function opengame_board_me(_key) { return opengame_request("board.me", { key: _key }); }
function opengame_board_around(_key) { return opengame_request("board.around", { key: _key }); }

function opengame_achievement_unlock(_id) { return opengame_request("achievements.unlock", { id: _id }); }
function opengame_achievements_list() { return opengame_request("achievements.list", {}); }

/// Saves. _data is a struct, array, string or number. _version is the number of your own save format:
/// raise it when the shape changes. The result of a load carries the version that wrote it.
function opengame_save_load(_slot, _version = 1) { return opengame_request("saves.load", { slot: _slot, version: _version }); }
function opengame_save_store(_slot, _data, _label = undefined, _version = 1) {
    var _args = { slot: _slot, version: _version, data: _data };
    if (!is_undefined(_label)) _args.label = _label;
    return opengame_request("saves.save", _args);
}
/// The whole of a buffer. A load then has value.base64, for buffer_base64_decode.
function opengame_save_store_buffer(_slot, _buffer, _label = undefined, _version = 1) {
    var _args = { slot: _slot, version: _version, base64: buffer_base64_encode(_buffer, 0, buffer_get_size(_buffer)) };
    if (!is_undefined(_label)) _args.label = _label;
    return opengame_request("saves.save", _args);
}
function opengame_save_flush(_slot) { return opengame_request("saves.flush", { slot: _slot }); }
function opengame_save_clear(_slot) { return opengame_request("saves.clear", { slot: _slot }); }
function opengame_save_list() { return opengame_request("saves.list", {}); }
/// Say that this game reads the saveReplaced event for this slot. Without it the page starts the game
/// again when another save takes this one's place.
function opengame_save_watch(_slot) { return opengame_request("saves.watch", { slot: _slot }); }

/// Stats declared in opengame.json. Use the call that matches the stat's op.
function opengame_stat_add(_key, _amount) { return opengame_request("stats.add", { key: _key, value: _amount }); }
function opengame_stat_max(_key, _value) { return opengame_request("stats.max", { key: _key, value: _value }); }
function opengame_stat_min(_key, _value) { return opengame_request("stats.min", { key: _key, value: _value }); }
function opengame_stat_set(_key, _value) { return opengame_request("stats.set", { key: _key, value: _value }); }
function opengame_stats_get() { return opengame_request("stats.get", {}); }
function opengame_stats_flush() { return opengame_request("stats.flush", {}); }
/// Call once, after opengame_init, or your options are ignored: the first call to reach the SDK starts it.
/// A statsChanged event then brings event.value.stats once they are read,
/// and again whenever one changes: here, on another device or because your server changed it.
function opengame_stats_watch() { return opengame_request("stats.watch", {}); }
