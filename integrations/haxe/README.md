# OpenGame for Haxe and Heaps JavaScript exports

A Haxe extern and small ownership wrapper. No eval is used. Register the source
with `haxelib dev opengame <absolute-path-to-this-directory>`, then pass
`-lib opengame` to the JavaScript build.

Copy `web/lifecycle.js` into the exported web assets and load it with a classic
`<script src="lifecycle.js"></script>` after `opengame-global.js` and before engine
startup. This packaged helper keeps results from one session out of the next;
it requires no eval and must be included with the consuming app.

```haxe
import opengame.Bridge;

var client = new Bridge(function(message) {
  // kind/id/name/json follow the core.
});
var initialization = client.request("init");
// Once init succeeds and assets have loaded:
client.ready();
// On game disposal:
client.close();
```

`environmentJson` and `playerJson` preserve the bridge's raw JSON. Non-JavaScript
targets throw an unavailable error when connecting.

Packaging: archive this directory with `haxelib.json`, `src`, `web`, README and
LICENSE, then validate in a real Haxe/Heaps browser consumer. The tarball is for
source distribution; use haxelib's zip format for a later public haxelib release.

Extern reference: [Haxe JavaScript externs](https://haxe.org/manual/target-javascript-external-libraries.html).

## Contract and status

This is a source adapter. OpenGame has not yet compiled it or tested it in a
browser with platform services working. No package has been published.

Ship the SDK's `opengame-global.js` beside the export, with its
`opengame-global.js.LEGAL.txt` notice, and load it with a classic script tag before
the engine. It is `dist/opengame-global.js` in the approved SDK package, the file
`@opengamehq/sdk/global` resolves to, and the [`haxe` starter](../../templates/haxe/README.md)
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

The repository's [`haxe` starter](../../templates/haxe/README.md)
vendors this source adapter and includes its companion in the documented build
or export preparation command. Use that flow for a complete consumer example.
