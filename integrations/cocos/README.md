# OpenGame for Cocos Creator 3

A Creator 3.8 extension and browser runtime components over the single injected
`OpenGame` global. Source only: editor import, export and hosted services
have not been tested. No compiled Cocos project or licensed engine assets are included.

## Install in Creator

1. Copy this folder into `<project>/extensions/opengame-cocos`. Its `package.json`
   uses Creator's version-2 extension format; `main.js` runs in the editor process.
   Reload/enable it in **Extension Manager**.
2. Select **OpenGame > Install runtime scripts**. It copies `runtime/*.ts` into
   `assets/OpenGame` and refreshes the asset database. Installation stops if
   `assets/OpenGame` already exists; review and merge upgrades manually so scene UUIDs and
   project edits are preserved. If a disk/refresh error leaves a partial folder,
   inspect it before retrying. No dependency installation or build is needed.
3. Attach **OpenGameComponent** to a bootstrap node. Its `onLoad` initializes the
   shared SDK. Keep the node alive for as long as the game uses OpenGame, optionally
   by the project's existing persistent-root-node mechanism.
4. Export **Web Mobile** with a responsive canvas. The complete `OpenGame` global
   must be loaded before the engine. Hosted SDK injection supplies it only on releases
   under the `2027-01` runtime contract, which is not on for the live site yet
   apart from a trial for a few accounts; `opengame dev --contract 2027-01` serves
   it for local exports. Otherwise, or if injection is disabled, copy the team's `opengame-global.js` into the export and load it before
   the engine. No SDK runtime or credentials are bundled by this extension.
5. Call `component.reportPlayable()` after the first frame a player can use has
   rendered and initialization has succeeded. Assets may still be loading during
   `onLoad` or `start`, so those hooks do not report readiness.

The extension can also be skipped: copy the runtime sources to `assets/OpenGame`
manually, let Creator import them, and attach the component. Each scene component
owns an independent facade over the **same** SDK; use one application owner if
state must survive scene changes. No component installs a bridge handler.

## Use services

```ts
const services = component.services;
const initialized = await services.init(); // Reuses the component's pending init.
if (!initialized.ok) return showError(initialized.error);

const stop = services.observe(state => {
  // state.player, state.paused, state.muted, state.fullscreen, state.environment
  // Apply pause to simulation, and host mute to your audio owner.
});
const result = await services.submit('score', 100, { level: '2' });
if (!result.ok) showError(result.reason ?? result.error);
stop();
```

`init`, `track`, `signIn`, `fullscreen`, `openLink`, `submit`, `top`, `me`, `around`,
`unlockAchievement`, `achievements` and `listSaves` return `Promise<Result<T>>`. `saveSlot(name, options)`
and `stats` are the SDK's own saves and stats, or null without an SDK that has them. Stats arrive by themselves: `services.onStats(listener)`, called
after `init`, is given them once they are read and whenever one changes, including on another device or
by your own server, until the owner is disposed. A newer save arrives the same way when the game
listens with the slot's `onReplace`. `ready` returns a
synchronous Result. A call made before the SDK is available or after disposal
returns `unavailable` or `disposed`; any other exception becomes `invalid_request`.
No raw exception detail crosses into game events. Read `ok` before `value`. Sign-in/fullscreen/link calls must begin directly
in an input handler: awaiting initialization first can lose browser activation.
Check `state.environment.capabilities` before presenting a feature.

The component emits `opengame-state` with the current state whenever it changes,
`opengame-initialized` with the init Result, and `opengame-ready` with the readiness
Result. Listeners registered after `onLoad` can miss its initial events; use
`services.observe` for immediate state replay and `await services.init()` for a
reliable initialization result. Unsubscribe listeners owned by your own scene.
The component does not globally pause the director or rewrite audio preferences.

Read `services.state.environment` when checking capabilities; it reads the current
SDK environment, including a session received after initialization timed out.
An init result and an observer callback argument are snapshots. The bootstrap
component calls `refreshEnvironment()` each update and notifies observers when the
SDK's environment reference changes. Keep that component enabled while simulation
is paused. When using `OpenGameServices` without the component, call
`refreshEnvironment()` from your own update loop. Disposal makes that call inert;
there is no timer or SDK listener to retain after component teardown.

Declare boards and achievements in the exported `opengame.json`; see
`examples/opengame.json`.

## Lifecycle and source example

`examples/OpenGameExample.ts` is an attachable example without scene/UI assets.
Copy it into `assets/OpenGame` and update its two imports from `../runtime/...`
to `./...`. Assign its `platform` reference in the Inspector. It demonstrates
first-draw readiness, score submission, sign-in from an input handler and
component teardown. Connect its public methods from your game's controllers.
Its `update` hook shows where to respect pause; the project's audio owner must
apply host mute. This is not a compiled starter.

Destroying OpenGameComponent disposes its facade and removes its platform listeners.
Already-started score writes cannot be cancelled. `services.dispose()` is terminal; create a new
owner for a new scene. It never calls the shared `OpenGame.dispose()` or touches
`bridge.setHandler`, whose exclusive owner can therefore coexist independently.

Creator editor/native preview without a browser global reports `unavailable`.
Only Web Mobile is targeted; Web Desktop needs separate viewport verification.
Cocos 2 and native builds are not supported.

## Scores

A submit that succeeds means the service answered. The score is on the board only when `value.state` is
`"ok"`; one that is `"clamped"` or `"rejected"` is not.
