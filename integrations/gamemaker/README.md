# OpenGame for GameMaker

Source extension for GameMaker browser exports. The GML API calls the injected
`OpenGame.bridge` through a JavaScript extension. Identity, boards, achievements,
analytics and lifecycle events use the existing SDK session and services.

**This source has not been imported, compiled or run in GameMaker.** It is written
for the HTML5 export. GX.games is not supported.
The GML uses structs, script functions, `json_parse` and `array_contains`; editor
metadata uses resource version `2.0`. The exact compatible
IDE/runner versions remain unconfirmed. Native desktop and mobile are unavailable.

## Install

1. Copy `extensions/OpenGame/` and `scripts/opengame/` into your GameMaker
   project's matching directories, keeping the adjacent JS, GML and JSON files.
2. In the Asset Browser, use **Add Existing** to register
   `extensions/OpenGame/OpenGame.yy` and `scripts/opengame/opengame.yy`. These
   are separate resources; both are required. Use the editor's import UI so its
   project resource list is updated. If prompted, place them in the Extensions
   and Scripts groups. Back up the project before an IDE resource conversion.
3. Check the extension editor: `opengame.js` is a JavaScript file, with the
   `OGGM_*` functions and argument/return types from its `.yy`. Keep their names.
   Game code uses the public `opengame_*` GML functions. There is no DLL or native
   platform implementation.
4. Create one persistent controller object and copy the event snippets from
   `examples/` into it. It must remain active while the game is paused. Add it
   once to the starting GameMaker room; do not place more copies in later ones.
5. Export for HTML5. OpenGame supplies `/_og/sdk.js` before the engine through
   SDK injection only under the `2027-01` runtime contract, which is not on for
   the live site yet apart from a trial for a few accounts. Otherwise, or with
   `sdk.inject: false`, include the team's matching full
   `opengame-global.js` and load it from the export's own origin before the game.
   The extension itself does not load a script. Do not add another SDK client.

Distribute this source with `LICENSE`. No Marketplace upload, `.yymps` package or
compiled sample is included. The examples are event source to copy into an
object, not a complete `.yyp` project. The root `opengame.json` of the exported
game must declare its leaderboard keys; adapt `examples/opengame.json` to the
game. Keep the exported assets alongside
`index.html`; upload the browser export, not the editor project.

The example's Draw GUI text is a developer status overlay. It inherits your
game's font and draw colors and has no screen-reader semantics. Before using it
as player-facing UI, provide readable contrast and text wrapping. Expose status and
controls through accessible browser UI if the game needs assistive-technology
support. Visual and screen-reader behavior have not been verified here.

## Ownership and polling

```gml
// Persistent controller: Create event.
owns_opengame = opengame_connect();
if (owns_opengame) init_request = opengame_init();

// Step event, including while paused.
var event = opengame_poll();
while (!is_undefined(event)) {
    // event.kind: "result" or "event"; event.name: operation or event name.
    // event.id: request ID for results, 0 for events.
    // event.value: parsed Result or event value.
    event = opengame_poll();
}
```

**This plugin exclusively owns `bridge.setHandler` for the entire page.**
`opengame_connect()` registers it once. Another controller, SDK bridge wrapper or direct consumer must not replace it.
Connecting twice returns false with `adapter_already_connected`. The bridge
cannot detect an outside handler replacement, so exclusivity is a caller rule.
Ordinary GameMaker room transitions must not detach the persistent controller.

`opengame_disconnect()` detaches the handler, which drops results still in flight
at the SDK, and clears the queue. Call it only from the owning controller's Clean
Up event. Queued results are discarded on disconnect. Poll results before
detaching if the game needs them. Pending operations may already have taken
effect; detaching does not undo them.
A later connect starts a new handler generation. This is not `og.dispose()` and
does not destroy the shared SDK client.

Requests return a positive SDK ID or `-1` when disconnected. `opengame_poll()`
returns one event or `undefined`. A result's `value` is
`{ok:true,value:...}` or `{ok:false,error:...,reason?:...}`; successful void calls
may omit `value`. Use the ID to match concurrent requests, even when their names
are identical. `opengame_last_error()` reports connection errors, or `undefined`
when none is recorded. SDK operation failures are in result events, not in this
last-error field. Poll every frame: queued events use memory until consumed.

The controller receives player, pause, mute and fullscreen snapshots immediately
on connect, queued for its first poll. Apply pause to simulation without stopping
polling. Combine host mute with the game's own sound settings. Call
`opengame_ready()` after init succeeds and the first playable frame is drawn.
`opengame_env()` and `opengame_player()` return synchronous SDK snapshots, or
`undefined` when disconnected. Use `env.capabilities` before showing controls.
The player ID is the SDK's game-scoped ID, not an account credential.

## GML calls

All calls below return request IDs except the synchronous calls marked as such.
Optional arguments may be omitted or set to `undefined`.

| Call | Arguments / result |
| --- | --- |
| `opengame_init(options?)` | SDK init options; result is the environment |
| `opengame_env()`, `opengame_player()` | Synchronous parsed snapshots |
| `opengame_ready()` | Synchronous boolean; first playable frame |
| `opengame_sign_in()` | Platform sign-in request |
| `opengame_track(name, props?)` | SDK-approved analytics properties only |
| `opengame_fullscreen()`, `opengame_open_link(url)` | Platform requests |
| `opengame_board_submit(key, score, meta?)` | Score receipt. The score is on the board only when `value.state` is `"ok"` |
| `opengame_board_top(key, limit?)` | Leaderboard page |
| `opengame_board_me(key)`, `opengame_board_around(key)` | Own entry / nearby page |
| `opengame_achievement_unlock(id)` | Unlock receipt for an id declared in `opengame.json` |
| `opengame_achievements_list()` | The player's achievements |
| `opengame_save_load(slot, version?)` | The save, or `null`: `data` or `base64`, and the `version` that wrote it |
| `opengame_save_store(slot, data, label?, version?)`, `opengame_save_store_buffer(slot, buffer, label?, version?)` | Kept in this browser, then sent |
| `opengame_save_flush(slot)`, `opengame_save_clear(slot)`, `opengame_save_list()` | Send now, empty the slot, every slot |
| `opengame_save_watch(slot)` | Then read `saveReplaced` events; without it the page starts the game again |
| `opengame_stat_add(key, amount)`, `opengame_stat_max`, `opengame_stat_min`, `opengame_stat_set` | A stat declared in `opengame.json` |
| `opengame_stats_get()`, `opengame_stats_flush()` | The player's stats; send now |
| `opengame_stats_watch()` | Then read `statsChanged` events: `event.value.stats` |
| `opengame_request(operation, args?)` | Any operation documented in the SDK bridge |

Call `opengame_stats_watch()` once, after `opengame_init`, or your options are ignored: the first call to reach the SDK starts it. Stats then arrive by themselves, once they
are read and whenever one changes, including after another device or your own server changed them.
A newer save does too, as `saveReplaced`, for each slot given to `opengame_save_watch`.

## Limits and remaining checks

Arguments and results cross GameMaker's extension ABI as JSON strings. There is no
private runner heap dependency. The SDK supplies validation, authentication and
local-browser development modes.

Native desktop/mobile and the IDE's native Run target return unavailable without
calling JS. The bridge must live in the browser context running the extension;
a worker-only runtime cannot read a window's global through this adapter.
GX.games is not supported: `os_browser` is `browser_not_a_browser` there, so
every call answers unavailable.
Fullscreen, sign-in and links retain platform policy and browser activation
requirements. A GameMaker Step/key event can occur after browser activation has
expired; handle `gesture_required`. This extension cannot recreate that gesture.
Avoid `show_message` and `get_string` in a sandboxed game; use in-game UI.

The bridge exposes JSON operations only, so there is no AbortSignal. Detaching
drops every pending result; there is no per-request cancel API.

Before release, import with the intended IDE, build for HTML5,
and exercise identity, boards, achievements, analytics, pause/mute, ready and
gestures in the actual exports. Include detach and reconnect, and teardown while
a request is pending.
