@tool
extends EditorPlugin

const AUTOLOAD_PATH := "res://addons/opengame/opengame.gd"
var _export_plugin: EditorExportPlugin
var _owns_autoload := false

func _enter_tree() -> void:
	if not ProjectSettings.has_setting("autoload/OpenGame"):
		add_autoload_singleton("OpenGame", AUTOLOAD_PATH)
		_owns_autoload = true
	elif str(ProjectSettings.get_setting("autoload/OpenGame")).trim_prefix("*") == AUTOLOAD_PATH:
		_owns_autoload = true
	else:
		push_error("An autoload named OpenGame already exists. Rename it before enabling this addon.")
	_export_plugin = preload("export_plugin.gd").new()
	add_export_plugin(_export_plugin)
	add_tool_menu_item("Create OpenGame Web preset", _create_preset)
	if not FileAccess.file_exists("res://export_presets.cfg"):
		_create_preset()

func _exit_tree() -> void:
	remove_tool_menu_item("Create OpenGame Web preset")
	if _export_plugin != null:
		remove_export_plugin(_export_plugin)
	_export_plugin = null
	if _owns_autoload:
		remove_autoload_singleton("OpenGame")

func _create_preset() -> void:
	# Godot 4.3 exposes no editor API for creating export presets. Preserve the other
	# presets on disk, and ask the editor user to reopen the project after the write.
	var config := ConfigFile.new()
	if FileAccess.file_exists("res://export_presets.cfg"):
		if config.load("res://export_presets.cfg") != OK:
			push_error("Could not read export_presets.cfg; no preset was changed.")
			return
	var index := 0
	while config.has_section("preset.%d" % index):
		if config.get_value("preset.%d" % index, "name", "") == "OpenGame Web":
			return
		index += 1
	var section := "preset.%d" % index
	var settings := {"name": "OpenGame Web", "platform": "Web", "runnable": true, "export_filter": "all_resources", "export_path": "build/web/index.html"}
	for key in settings:
		config.set_value(section, key, settings[key])
	config.set_value(section + ".options", "variant/thread_support", false)
	config.set_value(section + ".options", "progressive_web_app/enabled", false)
	config.set_value(section + ".options", "html/custom_html_shell", "res://addons/opengame/shell.html")
	if config.save("res://export_presets.cfg") != OK:
		push_error("Could not save the OpenGame Web export preset.")
	else:
		push_warning("Created OpenGame Web preset. Reload the project before opening Export. Existing unsaved export-dialog edits are not included.")
