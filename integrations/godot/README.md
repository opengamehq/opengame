# OpenGame for Godot 4

GDScript addon for **Godot 4.3 and later**, using the standard Web-capable engine. It has been run on 4.5.1, and on 4.8 in OpenGame's Web fixtures; 4.3 and 4.4 are the target because every API it calls exists there, not because it has run on them. Godot 4 C# Web export is outside this addon. Off the web, methods return unavailable and an empty environment; there is no second local platform implementation.

Build the shared JS SDK separately, then run `python3 integrations/godot/package.py`. Extract the zip into the project so `addons/opengame/plugin.cfg` exists. Enable OpenGame under Project Settings > Plugins. This registers the `OpenGame` autoload without replacing an unrelated autoload of that name. A new project gets an OpenGame Web export preset. For a project that already has presets, use Project > Tools > Create OpenGame Web preset, then reload the project. Save existing export-dialog edits before using that tool.

Use the Compatibility renderer and install export templates matching your editor. Select `res://addons/opengame/shell.html` as the custom Web shell. Leave PWA off. Threaded exports require the platform's isolated hosting path. The export plugin copies the exact SDK script beside the exported HTML, outside the PCK. The shell never installs a service worker or implements platform messaging.

```gdscript
extends Node

func _ready() -> void:
    var environment := await OpenGame.init()
    OpenGame.paused.connect(func(value): get_tree().paused = value)
    get_tree().paused = OpenGame.is_paused # A tab that opened in the background is paused already.
    # Load the first playable scene before reporting ready.
    OpenGame.ready()
    var scores := await OpenGame.leaderboard("points").top()
    if not scores.get("ok", false):
        push_warning(str(scores.get("error")))
```

`env()`, `player()`, `has()`, `is_paused`, `is_host_muted`, `is_signing_in` and the player, sign-in progress, pause, mute and fullscreen signals expose SDK state. `track`, `request_sign_in`, `open_link`, `request_fullscreen`, `unlock_achievement`, `list_achievements`, saves, stats and leaderboard methods are awaitable and preserve the core Result envelope. Call activation-dependent operations directly in input handlers. The singleton retains its JavaScript callback until it leaves the tree and resolves pending requests during shutdown.

`save_slot("main", 1)` is one place a player's progress is kept: `load_save()`, `save(data, label)`, `flush()` and `clear()`. The second argument is the number of your own save format. `load_save` gives a `value` of null when there is no save, and otherwise `data` or `bytes` and the `version` that wrote it; when `ok` is false there is no telling, which is not an empty save. Godot reads every number in JSON as a float, so use `int()` on a loaded level or count that has to be whole. `list_saves()` is every slot and `save_status_changed` follows them. Call `watch()` and connect `save_replaced` to take another save while the game runs; without it the page starts the game again. `stat_add`, `stat_max`, `stat_min`, `stat_set` and `get_stats` change and read the stats declared in `opengame.json`.

Stats arrive by themselves: connect `stats_changed` and it is emitted once they are read, and again whenever one changes, including on another device or by your own server. `OpenGame.stats` holds the last ones, for a scene that connects later. A newer save arrives the same way, through `save_replaced`, for each slot that called `watch()`.

The 4.3 export-plugin API can log settings errors but cannot cancel an export. PWA and missing-script diagnostics therefore **do not prove an export was blocked**; fix them before publishing.

What has run, on 22 Oct 2026, all with the official Godot 4.5.1 editor and templates on macOS:

- `tests/export_notices.gd`, passing, from a scratch copy of this directory.
- A single-thread Web export of a small fixture project, opened in headless Chrome for Testing from a loopback server, with no host page, so the SDK ran its local mock. The autoload loaded, `init()` returned the environment, `ready()` was called, and the fixture's Read leaderboard button got `ok: true` from `leaderboard("points").top(5)`.

And on 31 Dec 2026, with the official Godot 4.8 editor and templates on Linux: `tests/regressions.gd`, passing, and a single-thread Web export in headless Chromium inside OpenGame's own frame bridge, against local services. Saves (JSON and bytes), stats and the signals for both worked, including a save made on another device while the game was open.

Nothing has run on 4.3 or 4.4, in a threaded export's browser session, or on opengame.io.

The autoload requires **exclusive ownership of `OpenGame.bridge.setHandler`** while it is in the tree. Attaching a second handler, from another engine or your own code, is unsupported: the shared SDK suppresses the previous generation's events/results without notifying it, so the autoload cannot detect that takeover. To switch adapters on purpose, remove the autoload first. Its pending requests then resolve as `unavailable`.

Regression tests are in `tests/regressions.gd` and `tests/export_notices.gd`. Import a scratch copy of this directory (`godot --headless --editor --path <copy> --import`) so the `.godot` cache stays out of the repository, then run `godot --headless --path <copy> --script res://tests/regressions.gd`, and the second with `--editor` added. A script that fails to compile does not exit: it prints `SCRIPT ERROR` and hangs, so run them with a time limit.
