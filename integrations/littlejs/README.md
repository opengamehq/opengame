# LittleJS OpenGame plugin

A source plugin for LittleJS 1.28's existing `engineInit` callbacks. It uses the full
`globalThis.OpenGame` supplied by the page. It neither patches LittleJS internals nor
installs a bridge handler, another client, or credentials.

## Install

The plugin is not published to npm. Copy `opengame.js`, `opengame.d.ts` and
`LICENSE` from this folder into your game and import the plugin by relative path.
Use it beside `@opengamehq/sdk`, built from `packages/sdk` in the OpenGame repository.

The SDK supplies the types, not another runtime. The plugin is plain JavaScript with
no build step. Keep its MIT license with it.

Load the full SDK before `engineInit`. OpenGame injects `/_og/sdk.js` on hosted
exports only under the `2027-01` runtime contract, which is not on for the live
site yet apart from a trial for a few accounts. Otherwise, locally, or with SDK
injection disabled, copy
`node_modules/@opengamehq/sdk/dist/opengame-global.js` into your export and load it
with a local classic script.
Do not use a CDN. The plugin reports `unavailable` if the full global is missing.

```js
import { createOpenGamePlugin } from './opengame.js';
const platform = createOpenGamePlugin({
  onPause(paused) { /* pause your simulation */ },
  onMute(muted) { /* mute your audio bus, retaining the player's own volume */ },
});
async function gameInit() {
  const result = await platform.init();
  if (!result.ok) { /* services unavailable; the game can still play */ }
}
function gameUpdate() {
  if (platform.state.paused) return;
  // Your simulation step.
}
function gameRender() {
  // Draw the playable game first.
  platform.afterRender();
}
// Pass these to your existing engineInit call; keep your post-update/render hooks.
```

## Services

`state` tracks environment, player, pause, mute and fullscreen. Check
`state.environment.capabilities` after initialization before offering services.
`leaderboard(key)` returns the SDK board's `submit`, `top`, `me`, `around` methods.
`achievements()` returns the SDK's `unlock(id)` and `list()` for achievements declared in
`opengame.json`.
`save(name, options)` is one slot of the player's progress, `saves()` lists them, and
`stats()` are the numbers `opengame.json` declares; all three are the SDK's own.
Stats arrive by themselves: give `createOpenGamePlugin` an `onStats(stats)` and it is called once they
are read and whenever one changes, including on another device or by your own server. A newer save does
too when the game listens with `save(name).onReplace`.
Declare boards in the export's `opengame.json`.
`track`, `signIn`, `requestFullscreen`, `openLink` call the same global. Core calls
return SDK results; `openLink` returns a promise of one. Call gesture-sensitive
methods directly from a user click/key handler. Calls made before initialization
or after disposal throw an error with `code: unavailable` or `disposed`.

`dispose()` removes the plugin's SDK subscriptions. Call it on scene teardown or hot
reload; it never disposes the shared global. A plugin is not reusable after disposal.
`state.environment` reads the live SDK snapshot, including capability changes after
the first initialization. Preserve the plugin on a persisted `pagehide`; the browser
can restore that same document from its back/forward cache.

`examples/` is a small integration source example for an existing Vite/LittleJS
project, not a prebuilt export. Resolve the `littlejsengine` import through your
bundler, keep the relative plugin import,
copy the local SDK script, and place the manifest at the exported root. Controls
use native HTML without styling dependencies. Space offers a keyboard path to the
same scoring action as a mouse click. Apply your game's existing styles.

## Limits and verification

Pause and mute are explicit game hooks; the plugin cannot stop custom simulation
or audio code that ignores them. `afterRender()` sends ready once, after both a
playable render and SDK initialization.
Property mangling must preserve public OpenGame names; quote/exclude the SDK and
plugin from aggressive property renaming. Bundle the dependency rather than loading
an engine runtime from a CDN.

Run on 31 Dec 2026 with LittleJS 1.31.9, in headless Chromium inside OpenGame's own frame
bridge and against local services: init, ready, saves and stats. The example,
keyboard handling and mute routing have not been tested.

## Scores

A submit that succeeds means the service answered. The score is on the board only when `value.state` is
`"ok"`; one that is `"clamped"` or `"rejected"` is not.
