class_name OpenGameSaveSlot
extends RefCounted

# One place a player's progress is kept. version is the number of your own save format: raise it when
# the shape changes, and read "version" on what load_save returns to change an older one.
var _sdk: Node
var name: String
var version: int

func _init(sdk: Node, slot_name: String, save_version: int) -> void:
	_sdk = sdk
	name = slot_name
	version = save_version

func _args(more: Dictionary = {}) -> Dictionary:
	more["slot"] = name
	more["version"] = version
	return more

# result.value is null when there is no save. When result.ok is false there is no telling, and a new
# game begun then never replaces the player's save. A save made of bytes comes back in "bytes".
func load_save() -> Dictionary:
	var result: Dictionary = await _sdk.request("saves.load", _args())
	return _sdk.read_save(result, "value")

# data is anything JSON can hold, or a PackedByteArray.
func save(data: Variant, label: String = "") -> Dictionary:
	var args := {}
	if data is PackedByteArray:
		args["base64"] = Marshalls.raw_to_base64(data)
	else:
		args["data"] = data
	if label != "":
		args["label"] = label
	return await _sdk.request("saves.save", _args(args))

func flush() -> Dictionary:
	return await _sdk.request("saves.flush", _args())

func clear() -> Dictionary:
	return await _sdk.request("saves.clear", _args())

# Say that this game reads the save_replaced signal for this slot. Without it the page starts the
# game again when another save takes this one's place.
func watch() -> Dictionary:
	return await _sdk.request("saves.watch", _args())
