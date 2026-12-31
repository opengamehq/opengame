# OpenGame for C and C++

This adapter calls the injected `OpenGame.bridge`. It has no authentication,
origin allowlist or engine loader of its own. Use one native
adapter per page because the SDK has one native handler slot.

## Emscripten

Compile `opengame.c` with your game, include `opengame.h`, and pass
`--js-library integrations/c/opengame.js`. The checked-in library is generated
from `host.mjs`, `lifecycle.mjs` and `saves.mjs`; regenerate it with
`node integrations/c/build.mjs` after edits.

There is one implementation of the C API, and it already is Emscripten's JavaScript bridge:
`opengame.js` is an Emscripten `--js-library`, and the raw-Wasm loader in `imports.mjs`
runs the same marshaller (`host.mjs`) and lifecycle. The shorthand requests and saves
below were added to it rather than written as a second header over `EM_JS`, so a call
from C reaches `window.OpenGame.bridge` by one path whichever loader built the game.
Apart from saves, every call works under both loaders.

The build guide is https://docs.opengame.io/engines/emscripten.
The library is intended for the browser main runtime. Pthread workers must send
SDK work back to that runtime; worker-thread calls are not supported.

```c
#include "opengame.h"

static void initialized(int kind, og_request_id id, const char *name,
    size_t name_len, const char *json, size_t json_len, void *user) {
    /* Inspect the result's ok/error fields before using the platform feature. */
    /* Signal ready when your game has drawn its first playable frame. */
}

void initialize_platform(void) {
    if (!og_connect(NULL, NULL)) return;
    og_request_id id = og_request("init", "{}", initialized, NULL);
    /* id == 0 means the adapter did not start the request. */
}
```

### Shorthand requests

`og_init`, `og_track`, `og_board_submit`, `og_board_top`, `og_achievement_unlock` and
`og_fullscreen` write the JSON for the common operations, escaping every string, and call
`og_request` with it. They follow its rules exactly: 0 and no callback when the adapter is
not connected or a score is not finite.

`og_save_load`, `og_save_store`, `og_save_store_bytes`, `og_save_flush`, `og_save_clear` and
`og_save_watch` keep a player's progress on OpenGame, and `og_stat` and `og_stats_get` the stats
`opengame.json` declares. They need no Emscripten file system and are separate from the
`og_saves_` calls below, which keep a folder in this browser.

Call `og_stats_watch` once, after `og_connect`. Stats then arrive by themselves at the event
handler, as `statsChanged`, including after another device or your own server changed them. A
newer save does too, as `saveReplaced`, for each slot given to `og_save_watch`.

`og_connect` returns 0 when the page has no SDK (no `window.OpenGame.bridge`), when the
package is already connected, or when it cannot attach. Otherwise it returns 1, on
OpenGame or anywhere else, so a game opened elsewhere with `opengame-global.js` beside it
is connected. Away from OpenGame the SDK handles each request itself. Under
`opengame dev`, which sets `window.__OG_DEV__`, it uses a local mock: a local player
and scores kept in this browser. On any other server `init` returns
`ok` with no services, and leaderboard and achievement requests fail with `unavailable`.

### Saves (Emscripten only)

`og_saves_mount("/save", done, user)` mounts Emscripten's IDBFS at that path and reads
what IndexedDB holds; `done(ok, user)` runs once, later, on the main thread. Link with
`-lidbfs.js`. `og_saves_flush()` writes the folder back. The rule for games: call it after
closing every file you want kept. Calls within half a second become one write, and a
pending write runs at once on `pagehide` and when the page is hidden. A failed write is
owed again and retried on the next of those. Only this mount is synced, never every mount
as `FS.syncfs` does. `saves.mjs` says why nothing is written before the first read
succeeds, why a failed read disables writes, and why IDBFS's own `autoPersist` is not used. Both entry points are proxied to the main thread
in a pthreads build, but only the main-thread path has been run.

### Examples

`examples/main.c` and `build-example.sh` provide a small compilable consumer.
`examples/game.c` and `build-game.sh` build the end-to-end proof: an SDL2 and WebGL game
that opens its audio while booting, asks SDL for fullscreen, keeps a save with the calls
above, and reports ready after its first frame.
Run the build through the repository's heavy-job gate:

```sh
scripts/slot.sh sh integrations/c/build-example.sh
```

Build `packages/sdk` first. The script compiles with `examples/shell.html`, which loads
`opengame-global.js` before the game, and copies that file and its notice from
`packages/sdk/dist` into `build/`, so the folder runs on any static server. Do the same
in your own game: ship the SDK's `opengame-global.js` beside the export and load it
first. og-games adds `/_og/sdk.js` itself only under a contract whose `sdkInjection` is
`edge` (2027-02 and 2027-04, which a release reaches when its scan sees threads; see
`infra/worker/src/platform-sdk.ts`). A single-threaded build on 2027-03 gets no SDK unless
it ships one, and on an edge contract the shipped copy and the platform's, when they are the same major version, share one
installation (`packages/sdk/src/installation.ts`).

## Ownership and results

`og_request` copies both NUL-terminated input strings before returning. It
returns the core request id and invokes its callback once, asynchronously, with
the unchanged JSON result envelope. Unknown or already-completed result ids are
ignored. If an event disconnects the adapter during the call, the return is 0 and no
callback is owned; the core operation may already have emitted that event.
Check `ok` before reading `value`; a successful void result can omit
`value`. Errors use `error` and optional `reason`. JSON decoding belongs to the
consumer; this package does not introduce another JSON library.

The `name` and `json` pointers in callbacks are borrowed only for the duration
of that call. Copy them to retain them.

`og_player_json` and `og_env_json` return an owned NUL-terminated string.
Release it with `og_free_json` exactly once.

Set an event callback through `og_connect` to receive player changes, pause,
mute and fullscreen. Disconnect finishes remaining request callbacks with `adapter_disposed`.
`og_cancel(id)` cancels a pending callback once with `request_cancelled`; the
core still finishes the operation and the adapter drops its result. No C
callback runs after disconnect. Calling connect twice returns 0; a reconnect
after disconnect installs a new handler and receives the current state again. No SDK result is delivered to C before
`og_request` returns. Never block the browser lane waiting for that callback. Allocation failure or invalid foreign pointers are fatal
FFI errors, not platform rejections.

## Compatible raw-Wasm loaders

`imports.mjs` installs the same memory marshalling used by Emscripten:

```js
import { createOpenGameImports } from './imports.mjs';
const host = createOpenGameImports();
const { instance } = await WebAssembly.instantiateStreaming(
  fetch('./game.wasm'), host.imports,
);
host.bind(instance);
instance.exports.start_game();
```

Copy `imports.mjs`, `host.mjs` and `lifecycle.mjs` together beside your loader. Merge its
`imports.opengame` namespace with your engine's other imports. Export memory,
`og_alloc`, `og_free` and `og_dispatch` from the Wasm module. Bind the instance before the first adapter call. A module start section runs
before the instance can be bound.
`og_alloc(n)` returns writable module memory; `og_free(ptr, n)` releases that
exact allocation; all callback allocations are released after dispatch.

This is a loader contract for toolchains that expose imports. Kaigen has no
verified supported hook for adding them; this package does not establish one.
Kaigen remains on page-level integration until that upstream hook exists.

## Verification status

Run on 5 Nov 2026 with Emscripten 6.0.13 (`emsdk install latest`) and node 22:

- `node --test integrations/c/tests/*.test.mjs`: 36 pass, 0 fail. That covers the
  marshalling, the shared lifecycle, the native-C callback ownership, the shorthand JSON
  and its refusal of invalid UTF-8 (compiled with the host `cc`), and the save ordering,
  including a failed write, against a stand-in file system.
- `scripts/slot.sh sh integrations/c/build-game.sh` builds `examples/game.c` with
  `-O2 --use-port=sdl2 -lidbfs.js -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web
  -sDYNAMIC_EXECUTION=0`: `index.wasm` 451,948 bytes (152,156 gzipped), `index.js`
  170,775 bytes (42,888 gzipped).
- That build, served by og-games itself (`wrangler dev --env dev --local`, contract
  2027-03, local KV and R2), framed by a minimal parent page on another origin, played in
  headless Chromium 151 on the RTX 4000 (ANGLE on OpenGL ES 3.2 over EGL; ANGLE on Vulkan
  lost the frame's WebGL context in this setup). It booted to its first frame in about
  0.6 to 0.7 s from navigation, drew (spatial variance, not file size), kept its save
  across a reload in IndexedDB, resumed SDL's suspended audio when the parent sent Play
  with no press in the frame, and handed `SDL_SetWindowFullscreen` to the parent as its
  `fullscreen` message, after which SDL drew at the stage's size. With the host runtime
  removed, Play left the audio suspended. Pointer lock was taken on the canvas from a
  click, and the frame's policy allows gamepads. The
  driver, receipt and screenshots are in `~/.cache/og-engines-proofs/emscripten/` on that
  machine.

Run on 31 Dec 2026 with Emscripten 7.0.5, in headless Chromium inside OpenGame's own frame
bridge and against local services: `og_connect`, `og_init`, `og_ready`, the `og_save_` calls
(JSON and bytes), `og_stat` and `og_stats_watch`, and the code in the guide's cloud saves
section compiled as it is written (`scripts/saves-walk/engines`).

Not run: a pthreads build, `-sMODULARIZE`, a real published release on opengame.io, and
any browser but Chromium. A passing native C test does not show the Emscripten build
works; the run above is what does.
