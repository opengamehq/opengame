class_name OpenGameRequest
extends RefCounted

signal completed(result: Dictionary)
var result: Dictionary = {}
var done := false

func resolve(value: Dictionary) -> void:
	if done:
		return
	done = true
	result = value
	completed.emit(value)
