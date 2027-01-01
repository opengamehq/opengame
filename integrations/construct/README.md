# OpenGame for Construct 3

Construct Addon SDK v2 source for a single global OpenGame object. The addon exposes
platform services as actions, conditions and expressions. Its runtime
calls the injected `globalThis.OpenGame.bridge` from the same JavaScript context.

## Install and export

Use Construct r401 or later with Addon SDK v2. This source follows Scirra's
[single-global plugin structure](https://github.com/Scirra/Construct-Addon-SDK/tree/main/plugin-sdk/singleGlobalPlugin)
and [addon manifest](https://github.com/Scirra/Construct-Addon-SDK/blob/main/plugin-sdk/plugin.addon.schema.json).
The directory contains `addon.json`, `aces.json`, editor scripts, language strings
and the runtime module entry point `c3runtime/main.js`.

For a private install, ZIP the contents of this directory with `addon.json` at the
archive root and name the archive `opengame-0.1.0.0.c3addon`. Install it through
Construct's Addon Manager, restart the editor if requested, and add the OpenGame
object to the project. For addon development, serve this directory with Construct's
Developer Mode addon workflow. This package has not yet been imported in a licensed
Construct editor or exported.

The manifest sets `supports-worker-mode: false`. Keep **Use worker** off in the
project's advanced properties. A Construct worker cannot see the page's injected
global; this addon does not copy the SDK into a worker or add a DOM message channel.
HTML5 exports are the target. Native wrappers and Construct 2 are outside this package.

Load the team's matching full `opengame-global.js` before Construct starts when
previewing locally. A hosted OpenGame export receives it at `/_og/sdk.js` only under the
`2027-01` runtime contract, which is not on for the live site yet apart from a
trial for a few accounts. Otherwise, or if SDK injection is disabled, copy that same built SDK into the export and load it before
the runtime. Keep SDK files on the game's own origin. This addon neither downloads
nor bundles a second SDK. Missing globals produce an `unavailable` result and can
be retried with Initialize after loading the SDK.

## Start and handle results

On start of the first layout, call **Initialize** with tag `init` and options JSON
`{}`. All request actions take a tag. In **On result** for `init`, check **Result
succeeded**, then read **EnvironmentJSON** and **PlayerJSON**. Check **Has capability**
before enabling identity or leaderboard actions. Once `init` has
succeeded and the first playable frame has drawn, call **Mark playable**.
Initialization does not mark the game ready on its own. A Mark playable made while
Initialize is still pending waits for it and is sent when it succeeds; one made
without Initialize, or after it failed, never reaches the SDK and its result fails.

Use **On result** with the action's exact tag to handle completion, or **On any
result** for a central handler. **ResultJSON** contains the SDK result envelope;
**ValueJSON** contains its value. Errors appear in **ErrorCode** and **ErrorReason**.
Tags are not cancelled or deduplicated; give simultaneous calls distinct tags.
**LastRequestId** identifies the most recently started call, and **ResultId** identifies
the completed call. Positive ids come from the bridge. Negative ids identify local
failures and Mark playable.

The addon invokes the bridge immediately in each action, retaining browser user
activation for fullscreen and links. Completion and event triggers run on the next
Construct tick. Call those gesture-dependent actions directly from an input event,
before any Wait action. Actions use completion triggers, not Construct's **Wait for
previous actions to complete** mechanism. Both the generic and filtered trigger run
for the same result; put shared handling in one of them to avoid processing it twice.

## Service actions

| Actions | Arguments after the tag |
| --- | --- |
| Initialize, Track event | Options JSON; event name and properties JSON |
| Mark playable, Request sign-in, Request fullscreen | None |
| Open link | URL |
| Submit score | Board key, score, metadata JSON |
| Read top scores, Read my score, Read scores around me | Board key; top also takes limit |
| Unlock achievement | Achievement ID declared in `opengame.json` |
| Read achievements | None |
| Load save | Slot, the number of your own save format |
| Save | Slot, version, data JSON, label |
| Send save now, Clear save, Watch save | Slot |
| List saves, Read stats, Watch stats | None |
| Add to stat, Raise stat to, Lower stat to, Set stat | Stat key declared in `opengame.json`, value |

A **Load save** whose value is `null` found no save; a failed result is not an empty save. After
**Watch save** the slot sends `saveReplaced` events when another save takes its place while the
game runs. Without it the page starts the game again.

Call **Watch stats** once, after Initialize. Stats then arrive by themselves: **On stats changed**
runs once they are read and whenever one changes, including after another device or your own server
changed them, and **EventJSON** holds `{"stats":{"xp":45}}`.

Declare leaderboards in `opengame.json` beside the export's `index.html`.

Subscribe with **On event** and the exact bridge event name: `player`, `pause`,
`mute`, `fullscreen`, `saveStatus`, `saveReplaced` or `statsChanged`. **EventJSON** contains the event value.

Pause, mute and fullscreen states have conditions. Apply host mute to your audio
bus while preserving the player's own volume preference. Keep the Construct event
loop running while pausing game simulation, so the resume event can arrive.

## Ownership and disposal

`bridge.setHandler` is exclusive. This addon owns it from Initialize until Dispose
or runtime release. Do not use another native bridge adapter, install a handler
from an event script. The plugin routes every result and event through its one
callback. It does not dispose the shared `OpenGame` client.

**Dispose** detaches the plugin's handler and discards pending requests and queued
callbacks. Runtime release performs the same cleanup. A later Initialize can attach
again. Calls already sent to services may complete server-side after disposal;
their callbacks are discarded. Saving does not serialize requests, players or SDK
authority. Loading a save disposes the current session; initialize again from the
game's own state.

Services outside the current bridge contract require SDK changes first.
The [event-sheet example](examples/event-sheet.md) shows the action sequence. This
source is not an addon-store release.

## Scores

A submit that succeeds means the service answered. The score is on the board only when `value.state` is
`"ok"`; one that is `"clamped"` or `"rejected"` is not.
