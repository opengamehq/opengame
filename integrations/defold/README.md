# OpenGame for Defold

Source native extension for Defold HTML5 exports. `opengame-native` registers the
`opengame_native` Lua module, and `opengame/opengame.lua` provides the services.
All operations call the injected `OpenGame.bridge`, which handles the platform
session and local-browser mock behavior.

OpenGame has not yet compiled this native extension. On 31 Dec 2026 `opengame/opengame.lua`
ran in a Defold 1.14.0 HTML5 release build, in headless Chromium inside OpenGame's own frame
bridge and against local services, with `html5.run` in place of the extension: init, ready,
saves and stats worked.

## Install

Copy `opengame/` and `opengame-native/` into your Defold project's root. Require
`"opengame.opengame"` from a persistent script. The extension has `ext.manifest`
and C++ source, so Defold must build the native extension as part of its normal
HTML5 bundle process. It needs an SDK/toolchain supporting Emscripten `EM_JS`.
The binding runs in the browser main runtime where the SDK global is installed;
an engine running wholly inside a Web Worker cannot access it through this addon.

For distribution as a Defold library, zip **this folder's contents** with
`game.project` at the archive root, publish that archive at your own immutable
dependency URL, then add the URL in `game.project` → Project → Dependencies and
fetch libraries. Its `[library] include_dirs` exports the addon directories.
No public archive, Marketplace listing or dependency URL is supplied here.

Bundle for HTML5. Load the platform's `/_og/sdk.js` before the engine starts.
OpenGame SDK injection supplies that full singleton only under the `2027-01`
runtime contract, which is not on for the live site yet apart from a trial for a
few accounts. Otherwise, or with `sdk.inject: false`, bundle the team's matching `opengame-global.js` yourself and
load it from the export's own origin before Defold. Do not use a CDN or load a
second SDK client. Upload the HTML5 **bundle** (including `archive/`), not the
project's `build/` directory.

Native desktop/mobile builds register harmless unavailable stubs. `connect`
returns `false, {ok=false, error="unavailable", ...}` there, and when no injected
bridge exists. There is no native network fallback. A second connected controller
returns `adapter_already_connected`; call `disconnect()` before connecting again.

## Startup and ownership

```lua
local og = require "opengame.opengame"

local ok, err = og.connect(function(name, value)
    -- name: player, pause, mute, fullscreen, saveStatus, saveReplaced or statsChanged.
end)
if ok then
    og.init({}, function(result)
        if result.ok then
            local env = og.env()
            -- Check env.capabilities before offering a platform feature.
        else
            print(result.reason or result.error)
        end
    end)
end
```

Call `og.update()` once per frame in that controller, including while paused. Call
`og.ready()` after the first playable frame. Apply `pause` to simulation and `mute`
to your game's audio; the addon reports lifecycle state without changing your
collections or audio groups. `examples/platform.script` shows the integration.

**One controller owns `bridge.setHandler` for the whole page.** No other native
addon or direct bridge consumer may replace that handler while this addon is
connected. Scenes share this module; they never install handlers.
`disconnect()` detaches the handler, which drops results still in flight at the
SDK, clears queued events, and resolves remaining Lua callbacks with the
adapter-specific `adapter_disposed` error. Call it from the owning controller's
`final`, not from every scene. The native extension also detaches on finalization.

Requests return a positive request ID, or `nil, error` when disconnected. Results
arrive on the next `update()` as `{ok=true, value=...}` or
`{ok=false, error=..., reason=...}`. Success can omit `value`. Callbacks are plain
Lua functions; capture your `self` in a closure. Callback errors are isolated and
printed. Events are copied before leaving JavaScript; Lua owns received strings.

## Services

| Lua call | Result |
| --- | --- |
| `init(options, callback)` | Environment, including capabilities |
| `env()`, `player()` | Synchronous snapshots; no session/token access |
| `track(name, props, callback)` | Analytics Result; use SDK-approved property keys |
| `sign_in(callback)` | Platform sign-in Result |
| `fullscreen(callback)`, `open_link(url, callback)` | Platform request Result |
| `board_submit(key, score, meta, callback)` | Score receipt. The score is on the board only when `value.state` is `"ok"` |
| `board_top(key, limit, callback)` | Leaderboard page |
| `board_me(key, callback)`, `board_around(key, callback)` | Entry or nearby page |
| `unlock_achievement(id, callback)` | Unlock receipt for an id declared in `opengame.json` |
| `list_achievements(callback)` | The player's achievements |
| `save_load(slot, version, callback)` | The save, or nil: `data`, and the `version` that wrote it |
| `save_store(slot, data, label, version, callback)` | Kept in this browser, then sent |
| `save_flush(slot, callback)`, `save_clear(slot, callback)`, `save_list(callback)` | Send now, empty the slot, every slot |
| `save_watch(slot, callback)` | Then read `saveReplaced` events; without it the page starts the game again |
| `stat_add(key, amount, callback)`, `stat_max`, `stat_min`, `stat_set` | A stat declared in `opengame.json` |
| `stats_get(callback)`, `stats_flush(callback)` | The player's stats; send now |
| `stats_watch(callback)` | Then read `statsChanged` events: `value.stats` |
| `request(operation, args, callback)` | Any documented bridge operation |

Numbers in a save keep every digit. Lua has one empty table, so an empty list is saved as an
empty object, and a `null` in a save made elsewhere is loaded as nil.

Call `stats_watch` once, after `init`, or your options are ignored: the first call to reach the SDK starts it. Stats then arrive in your event handler by themselves,
once they are read and whenever one changes, including after another device or your own server
changed them. A newer save does too, as `saveReplaced`, for each slot given to `save_watch`.

Fullscreen, sign-in and links retain browser user-activation requirements. Invoke
them directly in a user-input handler where possible; an engine-delayed input may
still return `gesture_required`. The addon cannot manufacture a browser gesture.
Leaderboard keys must be declared in `opengame.json` at the bundle root. See
`examples/opengame.json`; adapt it to your game's manifest.

Fullscreen and links remain subject to the host's policy. The SDK owns
local-browser mock behavior. Defold editor and native preview provide only
unavailable stubs.

## Validation still required

Before relying on it, compile HTML5 with the intended Defold version, verify
the native registration/EM_JS linkage, and walk identity, boards, achievements,
analytics, lifecycle and gestures. Check finalization and reconnect, and pump
events while paused.

`tests/encode.lua` checks how a save is written. It needs Lua 5.1 and no engine.
