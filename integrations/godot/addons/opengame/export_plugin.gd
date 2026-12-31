@tool
extends EditorExportPlugin

var _output := ""
var _web := false

func _get_name() -> String:
	return "OpenGame"

func _export_begin(features: PackedStringArray, _is_debug: bool, path: String, _flags: int) -> void:
	_web = "web" in features
	_output = path
	if not _web:
		return
	if get_option("progressive_web_app/enabled"):
		push_error("OpenGame: turn off Progressive Web App in the Web export preset. The platform does not run service workers.")
	if str(get_option("html/custom_html_shell")) != "res://addons/opengame/shell.html":
		push_warning("OpenGame: custom HTML shell must load opengame-bridge.js before the engine starts.")
	if required_notice("res://addons/opengame/opengame-bridge.js", "res://addons/opengame").is_empty():
		push_error("OpenGame: shared SDK or required .LEGAL.txt companion is missing or empty. Reinstall the packaged addon before exporting.")

func required_notice(source: String, package_root: String = "") -> String:
	if not FileAccess.file_exists(source):
		return ""
	var notice := source + ".LEGAL.txt"
	if not FileAccess.file_exists(notice) and not package_root.is_empty():
		# Private packages retain the canonical SDK alongside its exact notice.
		var canonical := package_root.path_join("sdk/opengame-global.js")
		if FileAccess.file_exists(canonical) and FileAccess.get_file_as_bytes(canonical) == FileAccess.get_file_as_bytes(source):
			notice = canonical + ".LEGAL.txt"
	if not FileAccess.file_exists(notice) or FileAccess.get_file_as_string(notice).strip_edges().is_empty():
		return ""
	return notice

func copy_sdk(source: String, output_directory: String, package_root: String = "") -> Error:
	var notice := required_notice(source, package_root)
	if notice.is_empty():
		return ERR_FILE_NOT_FOUND
	var target := output_directory.path_join("opengame-bridge.js")
	if ProjectSettings.globalize_path(source).simplify_path() == target.simplify_path() or ProjectSettings.globalize_path(notice).simplify_path() == (target + ".LEGAL.txt").simplify_path():
		return ERR_INVALID_PARAMETER
	# Validate before copying anything; add_file would hide the notice in the PCK.
	var error := DirAccess.copy_absolute(ProjectSettings.globalize_path(notice), target + ".LEGAL.txt")
	if error != OK:
		return error
	error = DirAccess.copy_absolute(ProjectSettings.globalize_path(source), target)
	if error != OK:
		return error
	if not package_root.is_empty():
		for receipt in ["sdk/engine-package-build.json", "package-receipt.json", "sdk-artifact.json"]:
			var receipt_source := package_root.path_join(receipt)
			if FileAccess.file_exists(receipt_source):
				error = DirAccess.copy_absolute(ProjectSettings.globalize_path(receipt_source), target + "." + receipt.get_file())
				if error != OK:
					return error
	return OK

func _export_end() -> void:
	if not _web:
		return
	_web = false
	var target_dir := ProjectSettings.globalize_path(_output).get_base_dir()
	var error := copy_sdk("res://addons/opengame/opengame-bridge.js", target_dir, "res://addons/opengame")
	if error != OK:
		# Godot's export hook cannot cancel the engine export. This is not publishable.
		push_error("OpenGame: SDK/notice export failed (%s). Required notices must accompany the SDK; do not publish this export." % error_string(error))
