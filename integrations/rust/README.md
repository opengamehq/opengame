# OpenGame for Rust

A `wasm-bindgen` crate over the injected `OpenGame.bridge`, with a separate
`raw-import` feature for compatible `wasm32-unknown-unknown` loaders. No package
has been published to crates.io. Consume the source with a path dependency:

```toml
[dependencies]
opengame = { path = "../opengame/integrations/rust" }
```

Ship `packages/sdk/dist/opengame-global.js` and its `.LEGAL.txt` notice beside the game, and load it with
`<script src="opengame-global.js"></script>` before the wasm-bindgen entry module. One native adapter owns the SDK's handler slot per page.
Do not mix it with another engine adapter on the same page.

```rust
async fn enter_game() -> opengame::Result<()> {
    let env = opengame::init().await?;
    opengame::ready()?; // After drawing the first playable frame.
    if env.connected {
        let best = opengame::leaderboard("best").top(Some(10)).await?;
        // Draw best.entries on your title screen.
    }
    Ok(())
}
```

`leaderboard(key)` exposes `submit`, `submit_with`, `top`, `me` and `around`.
Declare each leaderboard in `opengame.json`. `achievements::unlock(id)` and
`achievements::list()` call the same core as `og.achievements`; declare each
achievement in `opengame.json`. `save_slot(name, version)` keeps a player's progress:
`load`, `save`, `save_base64`, `flush`, `clear` and `watch`, after which the slot sends
`Event::SaveReplaced`. An error from `load` is not an empty save. `list_saves` is every
slot, and `stats::add`, `max`, `min`, `set` and `get` use the stats `opengame.json`
declares. Await `init` or `init_with` before any of these: the first call starts the SDK, and
options given later are ignored. A score the board refused is still `Ok`: check the receipt's `state`.
Stats arrive by themselves: `stats::on_change(listener)` calls the listener once they
are read, and again whenever one changes, including on another device or by your own server, for
as long as you keep its `Subscription`. A newer save arrives as `Event::SaveReplaced`. The crate also exports `track`,
`open_link`, `fullscreen`, `sign_in`, `environment` and `player`. Call operations
that require browser activation directly from a user gesture; scheduling them
for a later engine frame can lose activation.

```rust
let subscription = opengame::subscribe(|event| match event {
    Ok(opengame::Event::Pause(paused)) => { /* pause simulation */ }
    Ok(opengame::Event::Mute(muted)) => { /* mute your mixer */ }
    Err(error) => { /* surface a typed adapter or platform error */ }
    _ => {}
})?;
// Keep subscription alive; dropping it unsubscribes.
```

Subscribing replays the current player, pause, mute and fullscreen state, then
delivers each change. Events are owned Rust values. Clone an event if needed
beyond the callback. An event this crate does not know arrives as
`Event::Unknown` with its name and JSON value. Callbacks run on the main browser
lane and can unsubscribe or submit requests. Each result is consumed once.
Dropping a request future cancels its delivery. `dispose()` drops subscriptions
and resolves outstanding futures with `Error::Disposed`.

`Error::Platform { code, reason }` preserves the core's stable error code and
safe wording. Adapter errors are typed separately. There is no second error
catalogue or authentication flow. Desktop builds return
`Error::UnsupportedTarget`; they do not simulate a connection.

## Raw imports

Disable defaults to avoid pulling wasm-bindgen into the application:

```toml
opengame = { path = "../opengame/integrations/rust", default-features = false,
             features = ["raw-import"] }
```

Use `../c/imports.mjs`, `../c/host.mjs` and `../c/lifecycle.mjs` with the same loader contract as the C
adapter. Export the module's memory, `og_alloc`, `og_free` and `og_dispatch`,
bind the instance, then call your exported startup function. Do not call the
adapter from the module's start section. Run the async futures on your engine's
main-lane executor; a raw import does not install an executor or game loop.
Both feature backends expose the same Rust API. Selecting both is an error on
wasm targets. Kaigen loader support is untested.

The JS binding is generated from `../c/lifecycle.mjs` and `js/adapter.mjs` by
`node integrations/c/build.mjs`, run from the repository root.

## Verification status

Built on 31 Dec 2026 with wasm-bindgen 0.2.100 and run in headless Chromium inside OpenGame's
own frame bridge, against local services: init, ready, saves (JSON and bytes) and stats. The raw-import backend has only been compiled. To check the crate, run
these from the repository root:

```sh
node --test integrations/rust/tests/*.test.mjs
cargo test --manifest-path integrations/rust/Cargo.toml
cargo check --manifest-path integrations/rust/Cargo.toml --target wasm32-unknown-unknown
cargo check --manifest-path integrations/rust/Cargo.toml --target wasm32-unknown-unknown --no-default-features --features raw-import
```

The JavaScript shim tests do not prove wasm-bindgen compilation. Still to test
in a compiled browser game: player, boards, achievements, cancellation and
shutdown.
