# React hooks for OpenGame

Source package for React 18/19 browser games, including React Three Fiber. It calls
the page's existing `OpenGame` singleton. It creates no SDK client and never claims
`OpenGame.bridge.setHandler`, so native bridge consumers keep their callback.

## Install

The hooks are not published to npm. Copy `index.js`, `index.d.ts`,
`OpenGameProvider.js`, `context.js`, `hooks.js` and `LICENSE` from this folder into
your game, for example under `src/opengame-react/`, and import them by relative path.
Use it beside `@opengamehq/sdk`, built from `packages/sdk` in the OpenGame repository.

The SDK supplies the TypeScript declarations; the hooks do not import its runtime.
The files are plain JavaScript and declarations, with no build step. Keep the MIT
license with them.

Load `/_og/sdk.js` before mounting React on OpenGame. OpenGame serves it only to
releases under the `2027-01` runtime contract, which is not on for the live site
yet apart from a trial for a few accounts. Otherwise, or for a standalone local page,
copy `node_modules/@opengamehq/sdk/dist/opengame-global.js` to your public directory
and load that local classic script before your module entry. Do the same if your
release opts out of injection. Do not fetch an SDK from a CDN. A missing full global
sets `status: 'unavailable'`; it does not create a fallback client.

```jsx
import { OpenGameProvider, useOpenGame, usePlayer } from './opengame-react/index.js';

function PlayerLabel() {
  const player = usePlayer();
  const { paused } = useOpenGame();
  return <p>{player?.handle ?? 'Guest'}{paused ? ' · Paused' : ''}</p>;
}
// Mount after the global script, once around the game's component tree.
root.render(<OpenGameProvider><PlayerLabel /></OpenGameProvider>);
```

## Services and lifecycle

- `useOpenGame()` exposes `status`, `environment`, `capabilities`, `player`, `paused`,
  `muted`, `fullscreen`, `ready`, `track`, `signIn`, `requestFullscreen`, `openLink`
  and the shared `client`. Call gesture-sensitive functions directly in a click or
  key handler. Check their results. Route pause and mute into your simulation/audio.
- `usePlayer()` starts at `null`, then follows the SDK's player updates.
- `useSaveSlot(name, options)` is the SDK's slot for a player's progress, or null until the
  SDK is there. `options` are read once for each name. Listen with its `onReplace` in an effect and
  a newer save from another device arrives by itself.
- `useStats()` gives `values`, the player's stats, and `add`, `max`, `min` and `set` to change them.
  They arrive by themselves: the component renders again once they are read and whenever one changes,
  including on another device or by your own server. `values` is empty until then.
- `useLeaderboard(key)` gives `submit`, `top`, `me`, `around`. These return SDK
  results, never auto-submit during rendering. Declare the board in `opengame.json`.

Initialization is effect-owned and is safe to replay in React Strict Mode: the SDK
already makes `init` idempotent. The first init on the page chooses the manifest and
dev player; changing Provider `options` later does not reset it. Provider teardown
removes subscriptions but never disposes the page's shared SDK. Call `ready` after
the first playable frame, not merely when the Provider mounts.
The SDK has no public environment-change event. The Provider compares its live
environment snapshot on animation frames and re-renders only when it changes, so
late handshakes and capability changes appear on the next visible render frame.

`examples/App.jsx` demonstrates identity, a board, pause and readiness. Mount it in
an existing Vite React project and use its manifest at the export root. The native HTML controls deliberately inherit your game's styles;
there are no added UI, font or animation dependencies. No Next.js server features
are needed. The Provider renders on the server but initializes only in the browser.

## Limits and verification

The global must exist when the Provider effect runs; late script loading needs a
remount. `status: 'ready'` means SDK initialization, not a passed hosting gate.

Run on 31 Dec 2026 with React 19.3.1 in Strict Mode, in headless Chromium inside OpenGame's
own frame bridge and against local services: the Provider, `useSaveSlot` and `useStats`. The example and SSR hydration have not been tested.

## Scores

A submit that succeeds means the service answered. The score is on the board only when `value.state` is
`"ok"`; one that is `"clamped"` or `"rejected"` is not.
