# OpenGame for RPG Maker MZ and MV

Source plugin for browser deployments. It calls the existing `window.OpenGame`
singleton for player identity, pause/mute/fullscreen events, analytics, scores,
achievements and links. It creates no credentials or SDK copy.
This package has not been run in either editor or compiled into an export.

## Install

1. Copy `js/plugins/OpenGame.js` to the project's `js/plugins/` directory. Keep
   that filename: both engines use `OpenGame` as the plugin identifier.
2. Enable **OpenGame** in Plugin Manager. This is a normal engine plugin; npm
   installation is unnecessary. Leave **Latest event variable** at zero unless
   the project reserves a variable for it.
3. Export for web browsers. Load the full OpenGame global before the engine
   scripts. OpenGame's SDK injection supplies it only on hosted releases under the
   `2027-01` runtime contract, which is not on for the live site yet apart from a
   trial for a few accounts; for local testing use `opengame dev --contract 2027-01`.
   Otherwise, or with `sdk.inject: false`, copy the team's `opengame-global.js` into the export
   and load it locally before the game. Never fetch it from a CDN.
4. Call `init` once. After it succeeds and the first usable game frame has
   rendered, call **Report playable frame** (`OpenGame Ready` in MV).

An absent global produces `unavailable`; it does not create a second local mock.
The SDK's own localhost mock is the only development implementation. Native
desktop, mobile wrappers, VX Ace and other non-browser targets are not supplied.

## Commands

MZ exposes **Call OpenGame**, **Report playable frame** and **Dispose plugin**.
Call OpenGame takes an operation, a JSON object, a result variable and a wait flag. The result is stored as an **object**, not a JSON string.
Keep wait enabled before a Conditional Branch reads the result. Zero discards it.

MV's equivalent commands are:

```text
OpenGame Request init 10 {}
OpenGame Ready
OpenGame Request board.submit 10 {"key":"score","score":100}
OpenGame Request board.top 10 {"key":"score","limit":10}
OpenGame Dispose
```

MV Request syntax is `OpenGame Request <operation> <resultVariable> <JSON>`;
it always waits. JSON may contain spaces; do not quote the whole object. Both
engines substitute `\V[n]` inside the JSON before parsing. For strings containing
quotes or backslashes, use a Script command and a JavaScript object instead.

| Operation | Arguments |
| --- | --- |
| `init` | `{}` or SDK init options `{manifest?, dev?: {player?}}` |
| `track` | `{name, props?}` using the SDK's allowed event properties |
| `signIn`, `fullscreen` | `{}` |
| `openLink` | `{url}` |
| `board.submit` | `{key, score, meta?}` |
| `board.top` | `{key, limit?}` |
| `board.me`, `board.around` | `{key}` |
| `achievements.unlock` | `{id}`, an achievement declared in `opengame.json` |
| `achievements.list` | `{}` |
| `saves.load` | `{slot, version?}`; the value is `null` when there is no save |
| `saves.save` | `{slot, data, label?, version?}` |
| `saves.flush`, `saves.clear` | `{slot}` |
| `saves.list` | `{}` |
| `saves.watch` | `{slot}`; then read `saveReplaced` events, or the page starts the game again when another save takes this one's place |
| `stats.add`, `stats.max`, `stats.min`, `stats.set` | `{key, value}`, a stat declared in `opengame.json` |
| `stats.get`, `stats.flush` | `{}` |
| `stats.watch` | `{}`; then read `statsChanged` events, or `state.stats` |

Call `stats.watch` once, after `init`. Stats then arrive by themselves, including after another
device or your own server changed them. A newer save does too, for each slot given to `saves.watch`.

Every Request resolves `{ok: true, value}` or `{ok: false, error, reason?, retryable?}`.
The plugin converts SDK errors to their public error catalogue entry. It never
reports arbitrary exception text. Declare each board in the exported
`opengame.json`; see `examples/opengame.json`.

Read a result with a Conditional Branch Script expression such as
`$gameVariables.value(10).ok`. Errors also finish the wait; branch explicitly.

## Script calls and events

```js
const result = await OpenGameRPGMaker.request('board.submit', {
  key: 'score', score: 100, meta: { level: '2' }
});
if (!result.ok) console.warn(result.reason || result.error);

const stop = OpenGameRPGMaker.on(event => {
  if (event.name === 'pause') {
    const [paused] = event.args;
    // Pause or resume the game's own simulation here.
  }
});
// The owning scene/plugin must call stop() when it no longer needs these events.
```

Event names are `player`, `pause`, `mute`, `fullscreen`, `saveStatus`, `saveReplaced` and
`statsChanged`. Each event's `args`
holds the new value as its only item.

The optional event variable contains only the **latest** `{name, args}`.
It is useful for event logic, not a queue. `state` exposes `status`, `environment`,
`player`, `stats`, `paused`, `muted`, `fullscreen`. Apply pause to your game simulation and
mute to your audio owner. This adapter does not alter engine prototypes for audio
or scene rendering or modify saved volume preferences.
Read `state.environment` when checking a feature: it returns the current SDK
environment even after a delayed session. The `init` result is only its initial snapshot.

Call sign-in, fullscreen and links from an actual input handler. Event-interpreter
commands may run after browser activation has expired; a successful command cannot
manufacture a gesture. Feature buttons should check the corresponding capability
in `state.environment.capabilities` first.

## Ownership and limitations

The adapter calls the global directly and never claims `bridge.setHandler`.
PluginManager and Game_Interpreter hooks chain the prior command/wait methods.
`Dispose` unsubscribes events and is terminal until page reload. A normal
`pagehide` calls Dispose. A persisted `pagehide` retains the plugin and its
platform subscriptions, so services remain usable after a back/forward-cache restore.
It does not dispose the shared SDK. In-flight score writes cannot be undone; results
after disposal are discarded as `disposed`. Results from an old game do not write
into the variables of a newly loaded save.

RPG Maker's own save files are not uploaded; use `saves.save` for that. The example manifest is source guidance, not a tested
game. Web exports and hosted services are also untested.

## Scores

A submit that succeeds means the service answered. The score is on the board only when `value.state` is
`"ok"`; one that is `"clamped"` or `"rejected"` is not.
