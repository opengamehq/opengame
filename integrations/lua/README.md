# OpenGame for Lua browser hosts

These are three distinct host integrations. Stock Lua, desktop LÖVE and native
Solar2D do not have a JavaScript bridge. `opengame.connect(host)` returns
`nil, "unavailable"` if the selected host is absent. It never guesses a global
`js` object or runs a shell command.

The shared Lua API accepts an explicit host and a JSON codec implementing
`encode(value)`/`decode(text)` (defaults to LuaRocks `dkjson`). Copy
`src/opengame.lua` to your game's module path as `opengame.lua`; keep the chosen
Lua host under `opengame/hosts/`. These names match the rockspec's install map.

```lua
local og, reason = require("opengame").connect(require("opengame.hosts.wasmoon"))
if og then
    og.set_handler(function(message)
        -- message.kind is "result" or "event"; message.id is the core request id.
        -- message.json is the unchanged JSON payload.
    end)
    local initialization = og.request("init", "{}")
    -- Call og.poll() each game tick. Call og.ready() when init succeeds and loaded.
end
```

Common methods: `set_handler`, `request`, `env`, `player`, `ready`, `poll`,
`close`. Dots are intentional: these are bound functions, not colon methods.
`poll` drains the host's queue, invokes the handler for each message, and
returns the same messages. Poll regularly; queued messages retain memory until
drained or closed.

## wasmoon

In the browser host, after creating the actual wasmoon engine:

```js
import { installWasmoon } from './hosts/wasmoon.mjs';
const disposeOpenGame = installWasmoon(lua);
// Load Lua modules and run the game using this lua engine.
// On shutdown, before lua.global.close():
disposeOpenGame();
```

The installer uses wasmoon's real `lua.global.set` to register functions. It does
not assume that JavaScript globals appear in Lua. Choose
`require("opengame.hosts.wasmoon")`. The `.mjs` module imports `lifecycle.js` and `transport.js` from
its own directory. Host wasmoon's wasm locally according to the runtime registry.
Do not call the installer twice on one page or close the Lua state before detaching.

## Solar2D HTML5

Load `hosts/lifecycle.js`, then `hosts/transport.js` through a classic script tag before the Solar2D engine.
Copy `hosts/opengame_solar2d.js` into the app's resource root (where the HTML5
JavaScript module loader looks). Choose `require("opengame.hosts.solar2d")` and
poll from the app's `enterFrame` listener. The loader looks for a global named
`opengame_solar2d`, exactly matching the JS filename. All host calls cross as
strings, booleans and numbers, so persistent Lua callbacks are not held by the
loader. The copied plugin file and HTML script tag are required together.

## LÖVE / love.js

Choose `require("opengame.hosts.love")`. This host requires a **custom love.js
runtime build**: compile `hosts/love-native.c` with the runtime's Lua 5.1 headers
and call `opengame_love_register(L)` once after opening Lua's standard libraries,
before `main.lua`. Load `hosts/lifecycle.js`, `hosts/transport.js`, then `hosts/love-host.js` before the
runtime script in the exported HTML. Call `og.poll()` from `love.update`.

The native file is a thin Lua C module using Emscripten JS imports; it registers
`opengame_love_native` in `package.preload`. It does not open sockets, change Lua
standard libraries or replace the runtime's console. Its return strings are
copied into Lua and freed immediately. Desktop builds report unavailable.

An `os.execute("javascript:...")` call is not supported by stock
Emscripten 2.0.0's `system` implementation, which returns failure in the browser.
The love.js project instead points to a third-party console-wrapping integration.
This package does not install it. Until the native shim
is linked and tested against the selected love.js build, stock exports are
hostable without in-game services.

## Packaging and host references

The rockspec installs Lua modules; the npm-shaped manifest distributes host JS
and C sources too. They are local source distributions, not published packages.
`luarocks make opengame-0.1.0-1.rockspec` checks the packaging. Include
`hosts/` when archiving; the LuaRocks module map alone cannot wire an HTML shell or
rebuild love.js.

- [wasmoon registration API](https://github.com/ceifa/wasmoon#api-usage)
- [Solar2D HTML5 JS loader source](https://github.com/coronalabs/corona/blob/master/platform/emscripten/Rtt_EmscriptenJSPluginLoader.cpp)
- [love.js README and its interop reference](https://github.com/Davidobot/love.js#readme)
- [Emscripten 2.0.0 system implementation](https://github.com/emscripten-core/emscripten/blob/2.0.0/src/library.js)

## Contract and status

This is a source adapter. OpenGame has not yet compiled it or tested it in a
browser with platform services working. No package has been published.

Load the SDK before the engine. With a bundler, `import '@opengamehq/sdk/global'`
ahead of the host, as the [`lua` starter](../../templates/lua/README.md) does with
wasmoon. Without one, ship the SDK's `opengame-global.js` and its
`opengame-global.js.LEGAL.txt` notice beside the export and load it with a classic
script tag before the host scripts; it is `dist/opengame-global.js` in the approved
SDK package. Do not rely on the platform injecting `/_og/sdk.js`, which the live site
does not do yet, and do not move the file under `/_og/`, which uploads refuse. There is one `OpenGame.bridge.setHandler` slot per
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

The repository's [`lua` starter](../../templates/lua/README.md)
vendors this source adapter and includes its companion in the documented build
or export preparation command. Use that flow for a complete consumer example.
