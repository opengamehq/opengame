# Run in a headless editor, separately from runtime regressions. No engine export is invoked.
extends SceneTree

const EXPORT_PLUGIN = preload("res://addons/opengame/export_plugin.gd")

func write_bytes(path: String, bytes: PackedByteArray) -> void:
	var file := FileAccess.open(path, FileAccess.WRITE)
	assert(file != null)
	file.store_buffer(bytes)
	file.close()

func _initialize() -> void:
	var root := ProjectSettings.globalize_path("user://notice-test-" + str(Time.get_ticks_usec()))
	assert(DirAccess.make_dir_recursive_absolute(root.path_join("sdk")) == OK)
	assert(DirAccess.make_dir_recursive_absolute(root.path_join("Web.v1")) == OK)
	var source := root.path_join("opengame-bridge.js")
	var target := root.path_join("Web.v1/opengame-bridge.js")
	var sdk := "shared SDK fixture".to_utf8_buffer()
	var notice := "Copyright © upstream\r\nExact notice\r\n".to_utf8_buffer()
	write_bytes(source, sdk)
	var plugin := EXPORT_PLUGIN.new()
	assert(plugin.copy_sdk(source, target.get_base_dir(), root) == ERR_FILE_NOT_FOUND)
	assert(not FileAccess.file_exists(target))
	write_bytes(source + ".LEGAL.txt", PackedByteArray())
	assert(plugin.copy_sdk(source, target.get_base_dir(), root) == ERR_FILE_NOT_FOUND)
	write_bytes(source + ".LEGAL.txt", " \r\n\t".to_utf8_buffer())
	assert(plugin.copy_sdk(source, target.get_base_dir(), root) == ERR_FILE_NOT_FOUND)
	write_bytes(source + ".LEGAL.txt", notice)
	var receipts := ["sdk/engine-package-build.json", "package-receipt.json", "sdk-artifact.json"]
	for receipt in receipts:
		write_bytes(root.path_join(receipt), (receipt + "\r\n").to_utf8_buffer())
	assert(plugin.copy_sdk(source, target.get_base_dir(), root) == OK)
	assert(FileAccess.get_file_as_bytes(target) == sdk)
	assert(FileAccess.get_file_as_bytes(target + ".LEGAL.txt") == notice)
	for receipt in receipts:
		assert(FileAccess.get_file_as_bytes(target + "." + receipt.get_file()) == FileAccess.get_file_as_bytes(root.path_join(receipt)))
	assert(plugin.copy_sdk(source, root, root) == ERR_INVALID_PARAMETER)
	assert(FileAccess.get_file_as_bytes(source) == sdk)
	assert(FileAccess.get_file_as_bytes(source + ".LEGAL.txt") == notice)
	assert(DirAccess.remove_absolute(source + ".LEGAL.txt") == OK)
	var canonical := root.path_join("sdk/opengame-global.js")
	write_bytes(canonical, sdk)
	write_bytes(canonical + ".LEGAL.txt", notice)
	assert(plugin.copy_sdk(source, target.get_base_dir(), root) == OK)
	assert(FileAccess.get_file_as_bytes(target + ".LEGAL.txt") == notice)
	write_bytes(canonical, "different SDK".to_utf8_buffer())
	assert(plugin.copy_sdk(source, target.get_base_dir(), root) == ERR_FILE_NOT_FOUND)
	# Only remove this test's generated files, retaining all addon source files.
	for name in DirAccess.get_files_at(root.path_join("Web.v1")):
		assert(DirAccess.remove_absolute(root.path_join("Web.v1").path_join(name)) == OK)
	for name in DirAccess.get_files_at(root.path_join("sdk")):
		assert(DirAccess.remove_absolute(root.path_join("sdk").path_join(name)) == OK)
	for name in DirAccess.get_files_at(root):
		assert(DirAccess.remove_absolute(root.path_join(name)) == OK)
	assert(DirAccess.remove_absolute(root.path_join("Web.v1")) == OK)
	assert(DirAccess.remove_absolute(root.path_join("sdk")) == OK)
	assert(DirAccess.remove_absolute(root) == OK)
	quit()
