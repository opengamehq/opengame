extends SceneTree

const SDK = preload("res://addons/opengame/opengame.gd")

func _initialize() -> void:
	# Results reach the request that owns their id, and only that one.
	var autoload := SDK.new()
	var first := OpenGameRequest.new()
	var second := OpenGameRequest.new()
	autoload._pending[42] = first
	autoload._pending[43] = second
	autoload._receive(["result", 42, "board.top", JSON.stringify({"ok": true, "value": [{"rank": 1}]})])
	assert(first.done and first.result.ok)
	assert(first.result.value.size() == 1)
	assert(not second.done)
	assert(not autoload._pending.has(42))
	# A second result for a settled id, or one nobody asked for, is ignored.
	autoload._receive(["result", 42, "board.top", JSON.stringify({"ok": false, "error": "late"})])
	autoload._receive(["result", 99, "track", JSON.stringify({"ok": true, "value": null})])
	assert(first.result.ok)
	assert(autoload._pending.size() == 1)

	# A result that is not an object settles as invalid_response rather than leaving the caller waiting.
	autoload._receive(["result", 43, "track", "[1, 2]"])
	assert(second.done and not second.result.ok)
	assert(second.result.error == "invalid_response")

	# A short call from JavaScript changes nothing.
	autoload._receive(["event", 0])
	assert(not autoload.is_paused)

	# Snapshots update the mirrored state and emit their signals.
	var seen: Array = []
	autoload.paused.connect(func(value: bool): seen.append(["pause", value]))
	autoload.host_muted.connect(func(value: bool): seen.append(["mute", value]))
	autoload.fullscreen_changed.connect(func(value: bool): seen.append(["fullscreen", value]))
	autoload.player_changed.connect(func(value: Dictionary): seen.append(["player", value.handle]))
	autoload.signing_in_changed.connect(func(value: bool): seen.append(["signingIn", value]))
	autoload._receive(["event", 0, "pause", "true"])
	autoload._receive(["event", 0, "mute", "true"])
	autoload._receive(["event", 0, "fullscreen", "false"])
	autoload._receive(["event", 0, "signingIn", "true"])
	assert(autoload.is_signing_in)
	autoload._receive(["event", 0, "player", JSON.stringify({"id": "p", "handle": "ada", "signedIn": true})])
	assert(autoload.is_paused and autoload.is_host_muted)
	autoload._receive(["event", 0, "signingIn", "false"])
	assert(not autoload.is_signing_in)
	assert(seen == [["pause", true], ["mute", true], ["fullscreen", false], ["signingIn", true], ["player", "ada"], ["signingIn", false]])
	autoload._receive(["event", 0, "pause", "false"])
	assert(not autoload.is_paused)
	autoload.stats_changed.connect(func(value: Dictionary): seen.append(["stats", value.xp]))
	autoload._receive(["event", 0, "statsChanged", JSON.stringify({"stats": {"xp": 45}})])
	assert(seen[-1] == ["stats", 45.0] and autoload.stats.xp == 45.0)

	# A save keeps every digit of its numbers, those a load gave as floats included.
	var kept := {"precise": 3.141592653589793, "whole": 9007199254740991, "loaded": 9007199254740991.0, "tenth": 0.1}
	var sent: Dictionary = JSON.parse_string(autoload._encode({"data": kept}))
	for key in kept:
		assert(sent.data[key] == float(kept[key]), key)

	# Off the web there is no bridge: calls settle at once as unavailable.
	assert(not autoload.available())
	var offline: OpenGameRequest = await autoload._request("track", {"name": "start"})
	assert(offline.done and offline.result.error == "unavailable")
	assert(autoload.env().sdkVersion == "unavailable")
	assert(autoload.player().signedIn == false)

	# Leaving the tree settles every pending request, so no awaiting caller hangs.
	var waiting := OpenGameRequest.new()
	autoload._pending[44] = waiting
	autoload._exit_tree()
	assert(waiting.done and not waiting.result.ok)
	assert(waiting.result.error == "unavailable")
	assert(autoload._pending.is_empty())
	assert(not autoload.available())
	autoload.free()

	print("Godot result, snapshot and teardown regressions passed")
	quit()
