//! Bevy 0.15 events and resources over the same main-lane Rust adapter.
use bevy_app::{App, Plugin, PreUpdate, Startup, Update};
use bevy_ecs::prelude::*;
use opengame::{Environment, Error, Player};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use futures_executor::{LocalPool, LocalSpawner};
use futures_util::task::LocalSpawnExt;
pub use opengame;

#[derive(Resource, Default, Debug)]
pub struct OpenGameState {
    pub environment: Option<Environment>, pub player: Player,
    pub paused: bool, pub muted: bool, pub fullscreen: bool,
    /// The player's stats by key, kept up to date once `Command::WatchStats` has been sent.
    pub stats: std::collections::HashMap<String, f64>,
    pub last_error: Option<Error>,
}
#[derive(Event, Debug, Clone)]
pub struct OpenGameEvent(pub opengame::Event);
#[derive(Event, Debug, Clone)]
pub struct OpenGameFailure(pub Error);
#[derive(Event, Debug, Clone)]
pub struct OpenGameCompleted { pub id: u64, pub result: opengame::Result<Response> }
#[derive(Debug, Clone)]
pub enum Response {
    Done, Environment(Environment), Score(opengame::ScoreReceipt),
    Leaderboard(opengame::LeaderboardPage), OwnScore(Option<opengame::ScoreEntry>),
    Achievement(opengame::AchievementUnlock), Achievements(Vec<opengame::Achievement>),
    Save(Option<opengame::LoadedSave>), Saves(Vec<opengame::SaveInfo>), Stats(std::collections::HashMap<String, f64>),
}
#[derive(Event, Debug, Clone)]
pub struct OpenGameRequest { pub id: u64, pub command: Command }
#[derive(Debug, Clone)]
pub enum Command {
    Init, InitWith(Value), Ready, Track { name: String, props: Value }, OpenLink(String), Fullscreen, SignIn,
    SubmitScore { key: String, score: f64, meta: Value },
    TopScores { key: String, limit: Option<u32> }, OwnScore(String), ScoresAround(String),
    UnlockAchievement(String), ListAchievements,
    // `version` is the number of your own save format. `WatchSave` says this game reads
    // `Event::SaveReplaced` for the slot; without it the page starts the game again instead.
    LoadSave { slot: String, version: u32 }, Save { slot: String, version: u32, data: Value, label: Option<String> },
    FlushSave(String), ClearSave(String), WatchSave(String), ListSaves,
    AddStat(String, f64), MaxStat(String, f64), MinStat(String, f64), SetStat(String, f64), ReadStats,
    // Send once. `Event::StatsChanged` and `OpenGameState::stats` then follow every change, whoever made it.
    WatchStats,
}

enum Incoming { Event(opengame::Result<opengame::Event>), Completed(OpenGameCompleted) }
#[derive(Default)]
struct Inbox(Vec<Incoming>);
#[derive(Resource, Clone, Default)]
struct Queue(Arc<Mutex<Inbox>>);
impl Queue {
    fn with<T>(&self, f: impl FnOnce(&mut Inbox) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner))
    }
}
// A LocalPool supports both wasm-bindgen and pure raw imports. Keeping it as
// NonSend puts every poll and therefore every JS call on the browser lane.
struct Driver {
    pool: LocalPool,
    spawner: LocalSpawner,
    _subscription: Option<opengame::Subscription>,
}

/// Options for the first `init`, which the plugin sends at `Startup`. Insert it before the app runs: the SDK
/// keeps the options of its first call, so a later `Command::Init` could not bring any.
#[derive(Resource, Debug, Clone)]
pub struct OpenGameOptions(pub Value);
#[derive(Default)]
pub struct OpenGamePlugin;
impl Plugin for OpenGamePlugin {
    fn build(&self, app: &mut App) {
        app.init_resource::<OpenGameState>()
            .init_resource::<Queue>()
            .add_event::<OpenGameEvent>()
            .add_event::<OpenGameFailure>()
            .add_event::<OpenGameRequest>()
            .add_event::<OpenGameCompleted>()
            .add_systems(Startup, connect)
            .add_systems(PreUpdate, receive)
            .add_systems(Update, dispatch);
    }
}
fn connect(world: &mut World) {
    let queue = world.resource::<Queue>().clone();
    let events = queue.clone();
    let subscription = match opengame::subscribe(move |event| events.with(|inbox| inbox.0.push(Incoming::Event(event.clone())))) {
        Ok(subscription) => Some(subscription),
        Err(error) => { queue.with(|inbox| inbox.0.push(Incoming::Event(Err(error)))); None }
    };
    let pool = LocalPool::new();
    let mut driver = Driver { spawner: pool.spawner(), pool, _subscription: subscription };
    let command = world.get_resource::<OpenGameOptions>().map_or(Command::Init, |options| Command::InitWith(options.0.clone()));
    start(&mut driver, queue, OpenGameRequest { id: 0, command });
    driver.pool.run_until_stalled();
    world.insert_non_send_resource(driver);
}
fn receive(
    queue: Res<Queue>, mut state: ResMut<OpenGameState>,
    mut events: EventWriter<OpenGameEvent>, mut failures: EventWriter<OpenGameFailure>,
    mut completed: EventWriter<OpenGameCompleted>,
) {
    let inbox = queue.with(std::mem::take);
    /* The page may answer after `Init` has given up waiting, and signing in can change what the game may
       call. Neither is an `Init` of its own, so what the SDK says now is read again: every frame until the
       page has answered, and with anything that arrives after that. */
    let heard = !inbox.0.is_empty();
    for incoming in inbox.0 {
        match incoming {
            Incoming::Event(Ok(event)) => {
                match &event {
                    opengame::Event::Player(player) => state.player = player.clone(),
                    opengame::Event::Pause(value) => state.paused = *value,
                    opengame::Event::Mute(value) => state.muted = *value,
                    opengame::Event::Fullscreen(value) => state.fullscreen = *value,
                    opengame::Event::StatsChanged(stats) => state.stats = stats.clone(),
                    _ => {}
                }
                events.send(OpenGameEvent(event));
            }
            Incoming::Event(Err(error)) => {
                state.last_error = Some(error.clone());
                failures.send(OpenGameFailure(error));
            }
            Incoming::Completed(completion) => {
                match &completion.result {
                    Ok(Response::Environment(env)) => { state.environment = Some(env.clone()); state.last_error = None; }
                    Err(error) => {
                        state.last_error = Some(error.clone());
                        failures.send(OpenGameFailure(error.clone()));
                    }
                    _ => {}
                }
                completed.send(completion);
            }
        }
    }
    if heard || !state.environment.as_ref().is_some_and(|known| known.connected) {
        if let Ok(now) = opengame::environment() { follow(&mut state, now); }
    }
}
/// Takes the newer environment, and marks the resource changed only when it is another one. Before `Init`
/// has completed there is none to show, unless the page has answered already.
fn follow(state: &mut impl std::ops::DerefMut<Target = OpenGameState>, now: opengame::Environment) {
    if (state.environment.is_some() || now.connected) && state.environment.as_ref() != Some(&now) { state.environment = Some(now); }
}

fn dispatch(mut requests: EventReader<OpenGameRequest>, queue: Res<Queue>, mut driver: NonSendMut<Driver>) {
    for request in requests.read() { start(&mut driver, queue.clone(), request.clone()); }
    driver.pool.run_until_stalled();
}
fn start(driver: &mut Driver, queue: Queue, request: OpenGameRequest) {
    let failed = queue.clone();
    let id = request.id;
    let task = async move {
        let result = execute(request.command).await;
        queue.with(|inbox| inbox.0.push(Incoming::Completed(OpenGameCompleted { id, result })));
    };
    if driver.spawner.spawn_local(task).is_err() {
        failed.with(|inbox| inbox.0.push(Incoming::Completed(OpenGameCompleted { id, result: Err(Error::Disposed) })));
    }
}
async fn execute(command: Command) -> opengame::Result<Response> {
    match command {
        Command::Init => Ok(Response::Environment(opengame::init().await?)),
        Command::InitWith(options) => Ok(Response::Environment(opengame::init_with(&options).await?)),
        Command::Ready => { opengame::ready()?; Ok(Response::Done) }
        Command::Track { name, props } => { opengame::track(&name, &props).await?; Ok(Response::Done) }
        Command::OpenLink(url) => { opengame::open_link(&url).await?; Ok(Response::Done) }
        Command::Fullscreen => { opengame::fullscreen().await?; Ok(Response::Done) }
        Command::SignIn => { opengame::sign_in().await?; Ok(Response::Done) }
        Command::SubmitScore { key, score, meta } => Ok(Response::Score(opengame::leaderboard(&key).submit_with(score, &meta).await?)),
        Command::TopScores { key, limit } => Ok(Response::Leaderboard(opengame::leaderboard(&key).top(limit).await?)),
        Command::OwnScore(key) => Ok(Response::OwnScore(opengame::leaderboard(&key).me().await?)),
        Command::ScoresAround(key) => Ok(Response::Leaderboard(opengame::leaderboard(&key).around().await?)),
        Command::UnlockAchievement(id) => Ok(Response::Achievement(opengame::achievements::unlock(&id).await?)),
        Command::ListAchievements => Ok(Response::Achievements(opengame::achievements::list().await?)),
        Command::LoadSave { slot, version } => Ok(Response::Save(opengame::save_slot(&slot, version).load().await?)),
        Command::Save { slot, version, data, label } => { opengame::save_slot(&slot, version).save(&data, label.as_deref()).await?; Ok(Response::Done) }
        // No version on these: the slot keeps the one it was loaded or saved with.
        Command::FlushSave(slot) => { opengame::request::<()>("saves.flush", &json!({"slot":slot})).await?; Ok(Response::Done) }
        Command::ClearSave(slot) => { opengame::request::<()>("saves.clear", &json!({"slot":slot})).await?; Ok(Response::Done) }
        Command::WatchSave(slot) => { opengame::request::<()>("saves.watch", &json!({"slot":slot})).await?; Ok(Response::Done) }
        Command::ListSaves => Ok(Response::Saves(opengame::list_saves().await?)),
        Command::AddStat(key, amount) => { opengame::stats::add(&key, amount).await?; Ok(Response::Done) }
        Command::MaxStat(key, value) => { opengame::stats::max(&key, value).await?; Ok(Response::Done) }
        Command::MinStat(key, value) => { opengame::stats::min(&key, value).await?; Ok(Response::Done) }
        Command::SetStat(key, value) => { opengame::stats::set(&key, value).await?; Ok(Response::Done) }
        Command::ReadStats => Ok(Response::Stats(opengame::stats::get().await?)),
        Command::WatchStats => { opengame::stats::watch().await?; Ok(Response::Done) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn applies_owned_bridge_events_before_game_update() {
        let mut app = App::new();
        app.add_plugins(OpenGamePlugin);
        app.update();
        let queue = app.world().resource::<Queue>().clone();
        queue.with(|inbox| inbox.0.push(Incoming::Event(Ok(opengame::Event::Mute(true)))));
        queue.with(|inbox| inbox.0.push(Incoming::Event(Ok(opengame::Event::StatsChanged([("xp".to_string(), 45.0)].into())))));
        app.update();
        assert!(app.world().resource::<OpenGameState>().muted);
        assert_eq!(app.world().resource::<OpenGameState>().stats["xp"], 45.0);
        assert!(app.world().resource::<Events<OpenGameEvent>>().len() > 0);
    }
    #[test]
    fn follows_a_host_that_answers_late_and_capabilities_that_change() {
        fn environment(connected: bool, capabilities: &[&str]) -> opengame::Environment {
            opengame::Environment { embedded: true, connected, preview: false, sdk_version: "0.8.0".into(), capabilities: capabilities.iter().map(|each| each.to_string()).collect() }
        }
        let mut world = World::new();
        world.init_resource::<OpenGameState>();
        let mut see = |now: opengame::Environment| {
            world.clear_trackers();
            let mut state = world.resource_mut::<OpenGameState>();
            follow(&mut state, now);
            let changed = world.is_resource_changed::<OpenGameState>();
            (world.resource::<OpenGameState>().environment.clone(), changed)
        };
        assert_eq!(see(environment(false, &[])), (None, false));
        assert_eq!(see(environment(true, &["identity"])), (Some(environment(true, &["identity"])), true));
        assert_eq!(see(environment(true, &["identity"])).1, false);
        assert_eq!(see(environment(true, &["identity", "saves"])), (Some(environment(true, &["identity", "saves"])), true));
    }
    #[test]
    fn native_target_reports_failure_instead_of_fake_connection() {
        let mut app = App::new();
        app.add_plugins(OpenGamePlugin);
        app.update();
        assert_eq!(app.world().resource::<OpenGameState>().last_error, Some(Error::UnsupportedTarget));
    }
}
