extends Node

signal player_changed(player: Dictionary)
signal paused(is_paused: bool)
signal host_muted(muted: bool)
signal fullscreen_changed(fullscreen: bool)
# True from the moment the player finishes signing in until player_changed brings the account.
signal signing_in_changed(signing_in: bool)
# {state, slot, label, at, reason} for each slot this game uses, on every change.
signal save_status_changed(status: Dictionary)
# {slot, save} for a slot that called watch(). save is null when the slot is empty now.
signal save_replaced(replacement: Dictionary)
# The player's stats by key: once they are read, and again whenever one changes, here, on another
# device or because your server changed it. Connecting is all it takes, before init() or ready() or after.
signal stats_changed(stats: Dictionary)

var _bridge: JavaScriptObject
# create_callback has no lifetime beyond this reference. Keep it for the autoload's lifetime.
var _callback: JavaScriptObject
var _pending: Dictionary = {}
var _exiting := false
# init() or ready() has reached the SDK, which keeps the options of the first call to do so.
var _started := false
var is_paused := false
var is_host_muted := false
var is_signing_in := false
# What stats_changed said last, for a scene that connects later. Empty until the first.
var stats: Dictionary = {}

func _ready() -> void:
	_exiting = false
	process_mode = Node.PROCESS_MODE_ALWAYS
	_ensure_bridge()
	set_process(OS.has_feature("web"))

# A signal does not say when somebody connects to it. This looks until somebody has, asks for the
# stats once, and stops, so a game that has none is not started on them.
func _process(_delta: float) -> void:
	if not _started or stats_changed.get_connections().is_empty() or not _ensure_bridge():
		return
	set_process(false)
	request("stats.watch")

func _ensure_bridge() -> bool:
	if _exiting:
		return false
	if _bridge != null:
		return true
	if not OS.has_feature("web"):
		return false
	var global := JavaScriptBridge.get_interface("OpenGame")
	if global == null or global.bridge == null:
		return false
	_bridge = global.bridge
	_callback = JavaScriptBridge.create_callback(_receive)
	_bridge.setHandler(_callback)
	return true

func available() -> bool:
	return _ensure_bridge()

func _unavailable() -> Dictionary:
	return {"ok": false, "error": "unavailable", "reason": "OpenGame requires a Web export and the shared browser SDK."}

func request(operation: String, args: Dictionary = {}) -> Dictionary:
	var pending: OpenGameRequest = await _request(operation, args)
	return pending.result

func _request(operation: String, args: Dictionary) -> OpenGameRequest:
	var pending := OpenGameRequest.new()
	if not _ensure_bridge():
		pending.resolve(_unavailable())
		return pending
	var id := int(_bridge.request(operation, _encode(args)))
	if id <= 0:
		pending.resolve(_unavailable())
		return pending
	_pending[id] = pending
	# All results arrive asynchronously after request returns, including malformed requests.
	if not pending.done:
		await pending.completed
	return pending

# Every digit of a float: by default Godot writes fifteen, and a save would come back changed.
static func _encode(args: Dictionary) -> String:
	return JSON.stringify(args, "", true, true)

func _receive(args: Array) -> void:
	if args.size() < 4:
		return
	var value: Variant = JSON.parse_string(str(args[3]))
	if str(args[0]) == "result":
		var id := int(args[1])
		var pending: OpenGameRequest = _pending.get(id)
		if pending != null:
			_pending.erase(id)
			pending.resolve(value if value is Dictionary else {"ok": false, "error": "invalid_response"})
		return
	var event_name := str(args[2])
	match event_name:
		"player": player_changed.emit(value)
		"pause":
			is_paused = bool(value)
			paused.emit(is_paused)
		"mute":
			is_host_muted = bool(value)
			host_muted.emit(is_host_muted)
		"fullscreen": fullscreen_changed.emit(bool(value))
		"signingIn":
			is_signing_in = bool(value)
			signing_in_changed.emit(is_signing_in)
		"saveStatus": save_status_changed.emit(value)
		"saveReplaced": save_replaced.emit(read_save(value, "save"))
		"statsChanged":
			stats = value["stats"]
			stats_changed.emit(stats)

func init(options: Dictionary = {}) -> Dictionary:
	_started = true
	var result: Dictionary = await request("init", options)
	if not result.get("ok", false) and result.get("error") != "unavailable":
		push_warning("OpenGame init failed: %s" % result.get("error"))
	return result.get("value", env()) if result.get("ok", false) else env()

func env() -> Dictionary:
	if not _ensure_bridge():
		return {"embedded": false, "connected": false, "preview": false, "sdkVersion": "unavailable", "capabilities": []}
	return JSON.parse_string(str(_bridge.env()))

func has(capability: String) -> bool:
	return capability in env().get("capabilities", [])

func player() -> Dictionary:
	if not _ensure_bridge():
		return {"id": null, "handle": null, "ogNumber": null, "signedIn": false, "avatar": null}
	return JSON.parse_string(str(_bridge.player()))

func ready() -> void:
	if _ensure_bridge():
		_bridge.ready()
		_started = true

func request_sign_in() -> Dictionary:
	return await request("signIn")

func request_fullscreen() -> Dictionary:
	return await request("fullscreen")

func open_link(url: String) -> Dictionary:
	return await request("openLink", {"url": url})

func track(event_name: String, props: Dictionary = {}) -> Dictionary:
	return await request("track", {"name": event_name, "props": props})

func leaderboard(key: String) -> OpenGameLeaderboard:
	return OpenGameLeaderboard.new(self, key)

func save_slot(slot_name: String, version: int = 1) -> OpenGameSaveSlot:
	return OpenGameSaveSlot.new(self, slot_name, version)

func list_saves() -> Dictionary:
	return await request("saves.list")

# Bytes cross the bridge as base64.
func read_save(holder: Dictionary, key: String) -> Dictionary:
	var held: Variant = holder.get(key)
	if held is Dictionary and held.has("base64"):
		held["bytes"] = Marshalls.base64_to_raw(held["base64"])
		held.erase("base64")
	return holder

# Stats are declared in opengame.json. Use the call that matches the stat's op.
func stat_add(key: String, amount: float) -> Dictionary:
	return await request("stats.add", {"key": key, "value": amount})

func stat_max(key: String, value: float) -> Dictionary:
	return await request("stats.max", {"key": key, "value": value})

func stat_min(key: String, value: float) -> Dictionary:
	return await request("stats.min", {"key": key, "value": value})

func stat_set(key: String, value: float) -> Dictionary:
	return await request("stats.set", {"key": key, "value": value})

func get_stats() -> Dictionary:
	return await request("stats.get")

func flush_stats() -> Dictionary:
	return await request("stats.flush")

# Unlocks are the game's claim. The id must be one opengame.json declares; anything else
# comes back as invalid_achievement from the same check the JavaScript SDK runs.
func unlock_achievement(id: String) -> Dictionary:
	return await request("achievements.unlock", {"id": id})

func list_achievements() -> Dictionary:
	return await request("achievements.list")

func _exit_tree() -> void:
	_exiting = true
	if _bridge != null:
		# Detach while this SDK generation still owns the handler, so no late result
		# reaches a callback that is about to be released.
		_bridge.setHandler(null)
	var pending := _pending.values()
	_pending.clear()
	for call in pending:
		call.resolve(_unavailable())
	_callback = null
	_bridge = null
