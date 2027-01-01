# OpenGame for Ruffle / ActionScript 3

Source package for ActionScript 3 movies running in Ruffle. `io.opengame.OpenGame`
wraps the full shared SDK's `OpenGame.bridge`; it has no handshake, credentials
or HTTP client of its own. The JavaScript host only marshals calls
between ExternalInterface and that bridge.

No SWC or SWF has been compiled for this package yet, and it has not been run in
Ruffle or a browser.

## Install and export

1. Add `src/` to your ActionScript source path. Alternatively, with an existing
   Apache Flex SDK and its licensed playerglobal dependencies installed, set
   `FLEX_HOME` and run `ant library` to produce `dist/opengame-ruffle.swc`.
   `ant package` adds the host module, README and license to `dist/`.
   `ant example` compiles `examples/Main.as` and copies its page to `dist/example/`.
   These are build recipes; this repository does not include their generated output.
2. Copy `host/opengame-ruffle.js` alongside the exported page, and the approved
   SDK's `opengame-global.js` with its `.LEGAL.txt` notice beside it (the file
   `@opengamehq/sdk/global` resolves to). Load `opengame-global.js` before the host,
   as `examples/index.html` does, so the page carries its own SDK and does not depend
   on OpenGame injecting `/_og/sdk.js`, which the live site does not do yet.
   `ant example` copies both from `packages/sdk/dist`, so build that package first, or pass `-Dsdk.dist=<folder>` naming where the approved files are. Do
   not bundle another SDK instance or use a CDN.
3. Supply a complete, approved Ruffle distribution from your own origin. Keep
   `ruffle.js`, its hashed JavaScript chunks and Wasm siblings together. In the
   example, put them in `dist/example/ruffle/`; no runtime is downloaded by this
   package. A platform runtime can instead use the exact path recorded by that
   release's runtime inventory. Do not guess a version or use a moving URL.
4. Create the Ruffle player and call `installRuffleHost(player)` **before** loading
   the movie. Pass `allowScriptAccess: true` to `player.ruffle(1).load()`.
   Keep `allowNetworking: "internal"` and `openUrlMode: "deny"`; platform services
   use the SDK, not ActionScript networking or navigation.
5. Include your `opengame.json` with declared leaderboard keys. The example
   declares `score`.

```js
import { installRuffleHost } from './opengame-ruffle.js';
const player = RufflePlayer.newest().createPlayer();
document.getElementById('game').appendChild(player);
const host = installRuffleHost(player, { onError: showConnectionError });
await player.ruffle(1).load({
  url: './game.swf', allowScriptAccess: true,
  allowNetworking: 'internal', openUrlMode: 'deny'
});
// Before removing/replacing this player:
// host.dispose(); player.remove();
```

The automatic **raw-SWF** runtime shell currently loads with script access off.
Uploading only a SWF therefore does not enable this library. Export and upload a
complete custom HTML bundle using this adapter. Changing that platform shell is
outside this package. Ordinary unmodified SWFs can still use the raw-SWF path
without this library.

## Services

Create exactly one client for the whole movie, then pass it to scenes and systems.
Native JSON needs Flash Player 11 or later; the build recipe targets 11.1 / SWF 14.

```actionscript
import io.opengame.OpenGame;
import io.opengame.OpenGameEvent;

var og:OpenGame = new OpenGame();
og.addEventListener(OpenGameEvent.CHANGE, function(event:OpenGameEvent):void {
    if (event.name == "player") updatePlayer(event.value);
    if (event.name == "pause") updatePauseUI(Boolean(event.value));
    if (event.name == "mute") updateMuteUI(Boolean(event.value));
});
og.init(function(result:Object):void {
    if (!result.ok) { showError(result.reason || result.error); return; }
    // Check result.value.capabilities before offering identity or score controls.
    startGame();
});
// Call og.ready() after drawing your first playable frame, not after load().

og.leaderboard("score").submit(120, function(result:Object):void {
    if (!result.ok) showError(result.reason || result.error);
});
```

`environment` and `player` read synchronous snapshots. `init(done, options)`,
`track(name, props, done)`, `openLink(url, done)`, `requestFullscreen(done)` and
`requestSignIn(done)` return request ids. Leaderboards provide `submit(score,
done, meta)`, `top(done, limit)`, `me(done)` and `around(done)`. `unlockAchievement(id,
done)` and `achievements(done)` unlock and read achievements declared in
`opengame.json`. `saveSlot(name, version)` keeps a player's progress: `load(done)`,
`save(data, label, done)`, `flush`, `clear` and `watch`, after which `saveReplaced`
arrives as an `OpenGameEvent.CHANGE`. `saves(done)` lists every slot, and `statAdd`,
`statMax`, `statMin`, `statSet` and `stats(done)` use the stats `opengame.json` declares.

Stats arrive by themselves: listen for `OpenGameEvent.STATS` and it is dispatched, with the
stats in `event.value`, once they are read and whenever one changes, including on another
device or by your own server. A newer save arrives as `saveReplaced`, for each slot that called
`watch`.

Omitted `top` limits
use the SDK's default. The callback receives the exact Result shape, including
`{ok: false, error, reason?}`. Never assume a returned request id means success.
Without a callback, observe `OpenGameEvent.RESULT` (`id`, `name`, `value`).

Call fullscreen, sign-in and links directly from a user input handler. The adapter
does not postpone outbound requests, but Ruffle/browser user-activation propagation
still needs runtime verification. In particular, `openLink` can return
`gesture_required`; surface it and let the player retry. Do not add a navigation
fallback that bypasses the SDK.

## Events

The client dispatches player, pause, mute and fullscreen changes as
`OpenGameEvent.CHANGE` with the new value in `event.value`. The bridge replays the
current value of each when the client attaches. `OpenGameEvent.id` is the request
id for RESULT and zero for CHANGE.

## Ownership and lifetime

`OpenGameRuffle` is a page-global FFI name; `__opengameReceive` is the one AS3
callback name. Do not use either for another library. The host claims the SDK's
exclusive `bridge.setHandler` once on AS3 attachment. No scene calls it.
It rejects a second host/client. Another adapter must not take that callback while
this host is attached; the SDK has no handler getter for detecting external theft.

`og.dispose()` unregisters the callback and completes pending AS3 requests with
`disposed`. The page's `host.dispose()` additionally removes its FFI global and
pagehide listener. Dispose the AS3 client first when it is reachable, then dispose
the host before replacing/removing its player. The SDK singleton is never disposed.
Results from old attachments are not forwarded to a new movie. A lost
receiver detaches and reports a generic error to `onError`; reload or recreate the
movie/client to recover.

By default the host applies platform pause through Ruffle API v1's `suspend()`/`resume()` and
mute through `volume`, after the movie calls `ready()`. It resumes only playback
it paused and restores the volume saved on host mute. A game that changes its own
volume while host-muted must coordinate that state. Set `managePlayback: false`
if the movie owns pause/audio; then handle those events yourself, including timers,
tweens and all audio sources. Hidden-page behavior still belongs to the SDK/runtime.
Pending playback restoration is retained across immediate detach/reattach on the
same player, so a new client cannot mistake host-muted volume zero for the original
player volume.

## Limitations and validation still needed

- AS3 only. This package does not rewrite old AS1/AS2 bytecode or add SDK calls to
  a compiled third-party movie. Ruffle's own ActionScript compatibility still applies.
- No Flash browser plugin, AIR desktop support, CDN fallback or credentials API.
  Native setup failures throw; platform failures are Results.
- The example requires local SDK/runtime files and a real SWF compilation before
  it is runnable. Its keyboard-only in-movie UI is a source demonstration, not an
  accessibility certification of Ruffle/Flash content.
- OpenGame has not yet compiled the SWC or the example. Before relying on it, test
  hosted and standalone initialization, callback replay, pause/mute, score rejection
  and teardown during a pending request.

The bridge contract is in the native bridge section of the OpenGame docs
(`/engines/services#native-bridge`) and the SDK's README. Ruffle API details
are documented in [the upstream JavaScript API](https://ruffle.rs/js-docs/master/).
The local pinned Ruffle 0.7.1 runtime was read to confirm
`ruffle(1).callExternalInterface`, `suspend`, `resume`, `isPlaying` and `volume`.
This source inspection is not runtime verification. Use a runtime with that API;
other Ruffle revisions need their own compatibility check.

## Scores

A submit that succeeds means the service answered. The score is on the board only when `value.state` is
`"ok"`; one that is `"clamped"` or `"rejected"` is not.
