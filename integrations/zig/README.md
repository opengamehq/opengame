# OpenGame for Zig raw wasm imports

A Zig **0.13** package for `wasm32-freestanding`, plus `opengame.mjs` for a custom
browser loader. Later Zig build-API compatibility is unverified. Add this package
as a local dependency and import its `opengame` module in the executable. Export
linear memory and the module's `og_alloc`, `og_free` and `og_dispatch` functions
(`export_memory = true`, `rdynamic = true`, `entry = .disabled` on the executable).
Call at least one public function from the module so it is included in the build.

```js
import { createOpenGameImports } from './opengame.mjs';
let instance;
const host = createOpenGameImports(() => instance);
({ instance } = await WebAssembly.instantiateStreaming(fetch('./game.wasm'), host.imports));
// Now call the game's exported startup function; it may call opengame.attach.
// At shutdown: host.dispose();
```

Do not call the adapter from a wasm start section: the instance must be assigned
before a callback can allocate in its memory. Merge `host.imports.opengame` with
other imports when the game has its own import object.

```zig
const og = @import("opengame");
fn onMessage(message: og.Message) void {
    // Borrowed name/json are valid only until this callback returns.
    // To queue it in the game: var owned = try message.clone(allocator);
    // Later call owned.deinit() once.
    _ = message;
}
// After wasm startup:
// try og.attach(onMessage);
// const initialization = try og.request("init", "{}");
```

`available`, `attach`, `detach`, `request`, `environmentJson`, `playerJson` and
`ready` are the public API. The two JSON-returning operations take an allocator
and return an owned slice; free it with that allocator.
`is_result` distinguishes results from events. `request` preserves the core id.
Incoming strings are copied into temporary wasm allocations, dispatched,
then freed by the JS host in a `finally` block, including when a callback traps.
Keep the supplied `opengame.mjs` and `src/root.zig` together: native dispatch only
borrows these buffers and does not free them. `Message.clone` explicitly transfers a retained copy to the consumer.
Memory views are recreated after allocation so wasm memory growth does not leave
stale views.

Non-browser targets report `error.Unavailable`; nothing emulates the platform.
This host expects a single wasm32 memory, not shared wasm64 memory. It does not
support invoking the SDK from a worker. Packaging: a source tarball of the paths
in `build.zig.zon`. Before relying on it, compile a real wasm consumer and check the import/export names, callback retention and memory growth in a browser.

Toolchain reference: [Zig 0.13 language reference](https://ziglang.org/documentation/0.13.0/).

## Contract and status

This is a source adapter. OpenGame has not yet compiled it or tested it in a
browser with platform services working. No package has been published.

Ship the SDK's `opengame-global.js` beside the export, with its
`opengame-global.js.LEGAL.txt` notice, and load it with a classic script tag before
the engine. It is `dist/opengame-global.js` in the approved SDK package, the file
`@opengamehq/sdk/global` resolves to, and the [`zig` starter](../../templates/zig/README.md)
copies it into `dist` this way. Do not rely on the platform injecting `/_og/sdk.js`,
which the live site does not do yet, and do not move the file under `/_og/`, which
uploads refuse. There is one `OpenGame.bridge.setHandler` slot per
page. Use one adapter/client per page, and route all game features through it;
do not install another native adapter or replace the handler from JavaScript.
Close/detach releases the handler and discards pending deliveries. A new adapter
can connect afterwards; it receives no results from the old owner.

`request` returns the **core's** id immediately. The later `result` message has
that id, the operation name, and the unchanged JSON result envelope
`{"ok":true,"value":...}` or `{"ok":false,"error":...}`. Event ids are zero.
Installing the handler immediately replays player, pause, mute and fullscreen
state. `ready` only announces readiness; call `request("init", "{}")` first and
inspect its result. Call fullscreen, sign-in and link operations directly from
user input so browser activation is preserved. No adapter supplies
authentication, protocol messages or its own development mock.

Full operation arguments and event shapes are in the native bridge section of
the OpenGame docs (`/engines/services#native-bridge`) and the SDK's README. `env` and `player` are raw JSON
snapshots. All API calls belong on the engine's browser main thread.

The repository's [`zig` starter](../../templates/zig/README.md)
vendors this source adapter and includes its companion in the documented build
or export preparation command. Use that flow for a complete consumer example.
