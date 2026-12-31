# OpenGame for Bevy

`bevy_opengame` targets Bevy **0.15.3** through `bevy_app` and `bevy_ecs`. It is a
source package and has not been published to crates.io. Other Bevy versions
need their own compile and API compatibility check.

```toml
[dependencies]
bevy_opengame = { path = "../opengame/integrations/bevy" }
```

```rust
use bevy::prelude::*;
use bevy_opengame::{Command, OpenGamePlugin, OpenGameRequest, OpenGameState};

fn main() {
    App::new()
        .add_plugins((DefaultPlugins, OpenGamePlugin))
        .add_systems(Update, follow_host)
        .run();
}
fn follow_host(state: Res<OpenGameState>) {
    // state.paused and state.muted are host state; apply them to your simulation
    // and audio. The plugin does not change your camera, clock or audio mixer.
}
```

The plugin subscribes to host events and starts initialization at Startup.
`OpenGameState` contains environment, player, pause, mute, fullscreen and last
error. `OpenGameEvent` carries copied host events. `OpenGameFailure` carries
typed errors. Emit `OpenGameRequest { id, command }` to request an operation;
`OpenGameCompleted` carries that id and its typed result. Id 0 belongs to the
plugin's startup initialization; use your own nonzero ids.

```rust
fn announce_first_frame(mut requests: EventWriter<OpenGameRequest>) {
    // Run once, after the first playable frame, not just at application startup.
    requests.send(OpenGameRequest { id: 1, command: Command::Ready });
}
```

Commands cover initialization, ready, analytics, boards, achievements
(`UnlockAchievement`, `ListAchievements`), saves (`LoadSave`, `Save`, `FlushSave`,
`ClearSave`, `WatchSave`, `ListSaves`), stats (`AddStat`, `MaxStat`, `MinStat`,
`SetStat`, `ReadStats`, `WatchStats`), sign-in, links and fullscreen. On
native targets requests report `UnsupportedTarget`. This does not mean a
connection succeeded.

Send `WatchStats` once. Stats then arrive by themselves, including after another device or your
own server changed them: `OpenGameState::stats` holds them, and `OpenGameEvent` carries each
`Event::StatsChanged`. A newer save arrives as `Event::SaveReplaced`, for each slot given to
`WatchSave`.

All SDK futures run in a `NonSend` local executor on the browser's main lane.
They are polled during Update. Owned bridge data is applied to resources and
published as events in PreUpdate, so a completion can arrive on the following
frame. Keep the app updating while a request is pending. For actions requiring
transient browser activation, such as fullscreen, call the Rust API from the
actual DOM user gesture; a later ECS update may no longer have activation.

To shut down, drop the app to remove the plugin's driver, then call
`bevy_opengame::opengame::dispose()` to detach the native handler. Use only one
native adapter per page.

The crate supports the Rust adapter's `raw-import` feature with defaults off.
The plugin's executor itself does not require wasm-bindgen. This does not imply
that Bevy's renderer/window integration can run without its own JS glue.

## Verification status

Built on 31 Dec 2026 with Bevy 0.15.3 for WebGL 2 and run in headless Chromium inside
OpenGame's own frame bridge, against local services: startup, ready, saves and stats
(`scripts/saves-walk/engines`). The raw-import backend has only been compiled. To check
the crate:

```sh
cargo test --manifest-path integrations/bevy/Cargo.toml
scripts/slot.sh cargo check --manifest-path integrations/bevy/Cargo.toml --target wasm32-unknown-unknown
scripts/slot.sh cargo check --manifest-path integrations/bevy/Cargo.toml --target wasm32-unknown-unknown --no-default-features --features raw-import
```

The resource/event tests cover adapter behavior. WebGPU, boards and achievements have not
been tested in a real Bevy game.
