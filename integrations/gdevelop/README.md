# OpenGame for GDevelop

`OpenGame.json` is a GDevelop events extension with JavaScript actions, conditions
and expressions. Import it through the project's Extensions list using the local
extension file option. It includes the runtime code inside its
`onFirstSceneLoaded` event, following the structure of GDevelop's
[events extensions](https://github.com/GDevelopApp/GDevelop-extensions/tree/main/extensions/reviewed).
Copying `runtime.js` into an exported game is unnecessary.

This package targets GDevelop 5.5.222 and later HTML5 exports. On 31 Dec 2026 an event sheet
that uses its actions, conditions and expressions was exported with GDevelop 5.7.290's own
code generator and run in headless Chromium inside OpenGame's own frame bridge, against local
services: Initialize, Mark playable, saves and stats. Import
in the editor and its preview have not been checked. It is source for private use, not an
extension-store release.

## Load the SDK

OpenGame injects the full SDK at `/_og/sdk.js` before a hosted game starts only for
releases under the `2027-01` runtime contract, which is not on for the live site
yet apart from a trial for a few accounts. Otherwise, and locally,
load the team's matching built `opengame-global.js` before the GDevelop runtime.
Use the same setup when `sdk.inject` is false. Keep the file on the game's own
origin. The extension reports `unavailable` when the full global is missing.

The extension calls the existing `globalThis.OpenGame` client. It adds
subscriptions with the SDK's public listeners and does not call
`bridge.setHandler`. Other adapters may use that exclusive bridge slot. Identity,
service requests and validation still run through the same SDK; the extension has
no separate session, credentials or handshake.

## Scene setup and results

Call **Initialize** at the beginning of each scene with a tag such as `init` and
options JSON `{}`. Repeated Initialize calls in a scene reuse its subscriptions.
After its successful result, inspect **EnvironmentJSON**, **PlayerJSON** and
**Has capability**. Call **Mark playable** once that result has succeeded and the
first playable frame is drawn. A Mark playable made while Initialize is still pending
waits for it and is sent when it succeeds; one made without Initialize, or after it
failed, never reaches the SDK and its result fails.

Request actions return immediately. The SDK result enters a scene queue when the
operation finishes. A result is not consumed by its condition. Use this sequence:

1. Check **Result available** for a tag, or an empty tag for any result.
2. Call **Read next result** with the same filter.
3. Read **Result succeeded**, **ResultJSON**, **ValueJSON**, **ErrorCode** and
   **ErrorReason** in subevents after the read.

Drain results every frame, using a While event if several may finish together.
The queue keeps repeated tags as separate results; use unique tags when you need
to identify concurrent calls. **ResultId** and **ResultOperation** identify the
consumed request. Reading an empty queue clears the current result.

Actions do not use GDevelop's async task continuation. Use the queue conditions
instead of assuming subsequent actions can read a finished result.

GDevelop runs actions in its frame loop, not inside the browser's input handler, so
Fullscreen and Open link do not run with user activation of their own. They rely on
the browser's short activation window after the click or key press, which works in
most browsers on the same frame as the input. Expect `gesture_required` sometimes,
notably in Safari, and offer the player a second press when it arrives.

## Services

The actions cover init, playable-ready, analytics, sign-in, links, fullscreen,
score submit/top/me/around, achievement unlock and read, saves and stats. Declare
leaderboards, achievements and stats in `opengame.json` beside the export's `index.html`.

**Load save** gives a value of `null` when there is no save; a failed result is not an empty
save. **Save** takes the state as JSON. GDevelop's variables have no null: a `null` in a save
becomes the text `"null"` once it is read into a variable, so leave the field out instead. **Watch save** sends `saveReplaced` events when another
save takes the slot's place while the game runs; without it the page starts the game again.

Stats arrive by themselves: the **Stats changed** condition is true once they are read and whenever
one changes, including after another device or your own server changed them, and **EventJSON** then
holds `{"stats":{"xp":45}}`. Use it once in a scene, because it consumes the event. **Watch stats**
is for a scene that reads its events with **Read next event** instead.

A failed Initialize leaves **SDK attached** false. An empty metadata or properties
string on Submit score or Track event means none. Failures carry the SDK's catalogue hint
in **ErrorReason** whether the SDK threw or returned them.

Use **Event available** and **Read next event** with the same filter. An empty name
matches any event. Drain the event queue each frame. It holds at most 1,024 events;
past that the oldest are dropped, and **DroppedEvents** counts how many went since
the scene initialized. A nonzero count means the scene stopped draining, often while
paused or pushed; read the current state from the conditions below rather than from
the events that remain. **EventName** and **EventJSON** describe the consumed event.
The SDK events are `player`, `pause`, `mute`, `fullscreen`, `saveStatus`, `saveReplaced`
and `statsChanged`.

**Host paused**, **Host muted** and **Fullscreen active** reflect the latest SDK
state. **EventJSON** retains the state for a consumed event, even when a newer
transition is already queued. Pause the simulation without stopping the event
loop needed to process the resume event.

## Scene lifetime and source editing

The extension's `onSceneUnloading` function disposes that scene. **Dispose** also
removes subscriptions and clears queued values. Service calls may finish remotely
after disposal; their results are discarded. A later Initialize creates new scene
state. The shared OpenGame client is retained for the next scene.

Pushing a scene keeps the prior scene loaded with its subscriptions. Requests are
not stored in scene variables by the extension and cannot be restored from a saved
game; initialize again on restore. Drain queues even while showing a pause menu;
unconsumed events stay queued until read, disposed or dropped by the 1,024-event cap.

`runtime.js` is the editable runtime source. After changing it, run
`node integrations/gdevelop/sync-runtime.mjs` to copy its text into the extension's
startup JavaScript event, then reimport `OpenGame.json` in GDevelop. It is a source
sync operation, not a game export. Other action/condition/expression event code
lives directly in `OpenGame.json`. Preserve the MIT license with redistribution.
See [the event-sheet example](examples/event-sheet.md) for the request sequence.

## Scores

A submit that succeeds means the service answered. The score is on the board only when `value.state` is
`"ok"`; one that is `"clamped"` or `"rejected"` is not.
