class_name OpenGameLeaderboard
extends RefCounted

var _sdk: Node
var key: String

func _init(sdk: Node, board_key: String) -> void:
	_sdk = sdk
	key = board_key

func submit(score: float, meta: Dictionary = {}) -> Dictionary:
	return await _sdk.request("board.submit", {"key": key, "score": score, "meta": meta})

func top(limit: Variant = null) -> Dictionary:
	var args := {"key": key}
	if limit != null:
		args["limit"] = limit
	return await _sdk.request("board.top", args)

func me() -> Dictionary:
	return await _sdk.request("board.me", {"key": key})

func around() -> Dictionary:
	return await _sdk.request("board.around", {"key": key})
