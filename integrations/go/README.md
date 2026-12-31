# OpenGame for Go and Ebiten web exports

A Go module over `syscall/js`, selected only for `GOOS=js GOARCH=wasm`.
For local development, use a `replace github.com/opengamehq/opengame-go =>
<path-to-this-directory>` entry in the consumer's `go.mod`. No module has been
published at that URL.

Copy `web/lifecycle.js` into the exported web assets and load it with a classic
`<script src="lifecycle.js"></script>` after `opengame-global.js` and before engine
startup. This packaged helper keeps results from one session out of the next;
it requires no eval and must be included with the consuming app.

```go
client, err := opengame.New()
if err != nil { return }
defer client.Close()
go func() {
    for message := range client.Messages() {
        // Message.JSON is copied into Go memory and can be retained.
        // Handle the init result and pause, mute and player events here.
        _ = message
    }
}()
id, err := client.Request("init", "{}")
_, _ = id, err
```

`Request` uses raw JSON arguments. `EnvironmentJSON`, `PlayerJSON`, `Ready`, and
`Close` match the bridge. Off-web `New` returns `ErrUnavailable`; no mock starts. `Close` is
idempotent, waits for the delivery loop, closes the message channel, and releases
the `js.Func`. No message is delivered after `Close` returns.
An unread channel does not block a JS callback: a FIFO stores copied events.
Consume it continuously to avoid retaining an unbounded backlog. The consumer
must not block the JavaScript event loop waiting for an SDK result.

To test it, build a consuming entry point with `GOOS=js GOARCH=wasm`, use
that Go installation's `wasm_exec.js`, and exercise it in the frame. Package the
source as a tarball; publication uses an independently versioned Go module repo.
Do not publish this monorepo directory as the claimed module path without that
release step.

Interop reference: [Go syscall/js](https://pkg.go.dev/syscall/js).

## Contract and status

This is a source adapter. OpenGame has not yet compiled it or tested it in a
browser with platform services working. No package has been published.

Ship the SDK's `opengame-global.js` beside the export, with its
`opengame-global.js.LEGAL.txt` notice, and load it with a classic script tag before
the engine. It is `dist/opengame-global.js` in the approved SDK package, the file
`@opengamehq/sdk/global` resolves to, and the [`go` starter](../../templates/go/README.md)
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

The repository's [`go` starter](../../templates/go/README.md)
vendors this source adapter and includes its companion in the documented build
or export preparation command. Use that flow for a complete consumer example.
