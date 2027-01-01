//! Thin, main-lane bindings to the injected `OpenGame.bridge` singleton.
//! No credentials, frame protocol or origin policy lives here.
mod backend;
mod types;
pub use types::*;
use futures_channel::oneshot;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::{cell::RefCell, collections::HashMap, rc::Rc};

type Listener = Rc<dyn Fn(&Result<Event>)>;
#[derive(Default)]
struct State {
    connected: bool,
    generation: u64,
    next_listener: u64,
    pending: HashMap<u32, oneshot::Sender<String>>,
    listeners: HashMap<u64, Listener>,
    snapshots: HashMap<String, Event>,
}
thread_local! { static STATE: RefCell<State> = RefCell::new(State::default()); }

fn ensure_connected() -> Result<()> {
    if STATE.with(|state| state.borrow().connected) { return Ok(()); }
    // attach immediately replays current state into this same Rust instance.
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        state.connected = true;
        state.generation += 1;
    });
    if let Err(error) = backend::attach() {
        STATE.with(|state| state.borrow_mut().connected = false);
        return Err(error);
    }
    Ok(())
}
fn on_message(kind: &str, id: u32, name: &str, json: &str) {
    if kind == "result" {
        let sender = STATE.with(|state| state.borrow_mut().pending.remove(&id));
        if let Some(sender) = sender { let _ = sender.send(json.to_owned()); }
        return;
    }
    if kind != "event" { return; }
    let event = types::event(name, json);
    let (generation, listeners) = STATE.with(|state| {
        let mut state = state.borrow_mut();
        // Not a replaced save: whoever subscribes later would put it over what was played since.
        if id == 0 && name != "saveReplaced" {
            if let Ok(value) = &event { state.snapshots.insert(name.into(), value.clone()); }
        }
        (state.generation, state.listeners.iter().map(|(id, listener)| (*id, listener.clone())).collect::<Vec<_>>())
    });
    // Call outside the borrow: a listener may submit a request or unsubscribe.
    for (id, listener) in listeners {
        let (same_generation, subscribed) = STATE.with(|state| {
            let state = state.borrow();
            (state.generation == generation, state.listeners.contains_key(&id))
        });
        if !same_generation { break; }
        if subscribed { listener(&event); }
    }
}

struct Pending { id: u32, generation: u64, finished: bool }
impl Drop for Pending {
    fn drop(&mut self) {
        let sender = STATE.with(|state| {
            let mut state = state.borrow_mut();
            if state.generation == self.generation { state.pending.remove(&self.id) } else { None }
        });
        drop(sender);
        if !self.finished { backend::cancel(self.id); }
    }
}
fn register_request(id: u32, generation: u64) -> Result<(Pending, oneshot::Receiver<String>)> {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        // A bridge operation can emit an event synchronously. Its listener may
        // dispose and reconnect before we receive the operation's request id.
        if !state.connected || state.generation != generation { return Err(Error::Disposed); }
        if id == 0 { return Err(Error::BridgeUnavailable); }
        let (sender, receiver) = oneshot::channel();
        state.pending.insert(id, sender);
        Ok((Pending { id, generation, finished: false }, receiver))
    })
}
/// An escape hatch for future bridge operations. Prefer typed methods below.
pub async fn request<T: DeserializeOwned>(operation: &str, args: &Value) -> Result<T> {
    ensure_connected()?;
    let json = serde_json::to_string(args).map_err(|_| Error::InvalidResponse)?;
    let generation = STATE.with(|state| state.borrow().generation);
    let result = backend::request(operation, &json);
    if STATE.with(|state| state.borrow().generation != generation) { return Err(Error::Disposed); }
    let (mut guard, receiver) = register_request(result?, generation)?;
    let json = receiver.await.map_err(|_| Error::Disposed)?;
    // A result can sit buffered in the channel while a listener disposes and
    // reconnects; it answered a request the game has since thrown away.
    if STATE.with(|state| state.borrow().generation != generation) { return Err(Error::Disposed); }
    // The binding forgot this id when it delivered the result, so there is
    // nothing left to cancel.
    guard.finished = true;
    types::decode(&json)
}

pub async fn init() -> Result<Environment> { init_with(&json!({})).await }
pub async fn init_with(options: &Value) -> Result<Environment> { request("init", options).await }
pub fn ready() -> Result<()> { ensure_connected()?; backend::ready() }
pub fn environment() -> Result<Environment> { snapshot(0) }
pub fn player() -> Result<Player> { snapshot(1) }
fn snapshot<T: DeserializeOwned>(kind: u32) -> Result<T> {
    ensure_connected()?;
    serde_json::from_str(&backend::snapshot(kind)?).map_err(|_| Error::InvalidResponse)
}
pub async fn track(name: &str, props: &Value) -> Result<()> { request("track", &json!({"name":name, "props":props})).await }
pub async fn open_link(url: &str) -> Result<()> { request("openLink", &json!({"url":url})).await }
pub async fn fullscreen() -> Result<()> { request("fullscreen", &json!({})).await }
pub async fn sign_in() -> Result<()> { request("signIn", &json!({})).await }

/// Dropping a subscription stops delivery. Callbacks execute on the browser lane.
pub struct Subscription { id: u64 }
impl Drop for Subscription {
    fn drop(&mut self) {
        let listener = STATE.with(|state| state.borrow_mut().listeners.remove(&self.id));
        drop(listener);
    }
}
pub fn subscribe(listener: impl Fn(&Result<Event>) + 'static) -> Result<Subscription> {
    ensure_connected()?;
    let listener: Listener = Rc::new(listener);
    let (id, generation, snapshots) = STATE.with(|state| {
        let mut state = state.borrow_mut();
        state.next_listener += 1;
        let id = state.next_listener;
        state.listeners.insert(id, listener.clone());
        (id, state.generation, state.snapshots.values().cloned().collect::<Vec<_>>())
    });
    for event in snapshots {
        if STATE.with(|state| state.borrow().generation != generation) { return Err(Error::Disposed); }
        listener(&Ok(event));
    }
    if STATE.with(|state| state.borrow().generation != generation) { return Err(Error::Disposed); }
    Ok(Subscription { id })
}
/// Outstanding requests resolve with Error::Disposed.
pub fn dispose() {
    let (listeners, pending) = STATE.with(|state| {
        let mut state = state.borrow_mut();
        state.connected = false;
        state.generation += 1;
        let pending = std::mem::take(&mut state.pending);
        state.snapshots.clear();
        (state.listeners.drain().map(|(_, listener)| listener).collect::<Vec<_>>(), pending)
    });
    backend::detach();
    // Dropping senders wakes executors; do it after releasing the RefCell borrow
    // and detaching the old handler, so a resumed future may safely reconnect.
    drop(pending);
    for listener in listeners { listener(&Err(Error::Disposed)); }
}

pub struct Leaderboard { key: String }
pub fn leaderboard(key: &str) -> Leaderboard { Leaderboard { key: key.into() } }
impl Leaderboard {
    pub async fn submit(&self, score: f64) -> Result<ScoreReceipt> { self.submit_with(score, &json!({})).await }
    pub async fn submit_with(&self, score: f64, meta: &Value) -> Result<ScoreReceipt> {
        // JSON cannot represent NaN or infinity; don't silently submit null.
        if !score.is_finite() { return Err(Error::Platform { code: "invalid_score".into(), reason: None }); }
        request("board.submit", &json!({"key":self.key,"score":score,"meta":meta})).await
    }
    pub async fn top(&self, limit: Option<u32>) -> Result<LeaderboardPage> {
        let mut args = json!({"key":self.key});
        if let Some(limit) = limit { args["limit"] = json!(limit); }
        request("board.top", &args).await
    }
    pub async fn me(&self) -> Result<Option<ScoreEntry>> { request("board.me", &json!({"key":self.key})).await }
    pub async fn around(&self) -> Result<LeaderboardPage> { request("board.around", &json!({"key":self.key})).await }
}

/// One place a player's progress is kept. `version` is the number of your own save format: raise it
/// when the shape changes, and read `LoadedSave::version` to change an older one.
pub struct SaveSlot { name: String, version: u32 }
pub fn save_slot(name: &str, version: u32) -> SaveSlot { SaveSlot { name: name.into(), version } }
impl SaveSlot {
    fn args(&self) -> Value { json!({"slot":self.name,"version":self.version}) }
    /// `None` is no save. An error is no telling, and a new game begun after one never replaces the
    /// player's save.
    pub async fn load(&self) -> Result<Option<LoadedSave>> { request("saves.load", &self.args()).await }
    pub async fn save(&self, data: &Value, label: Option<&str>) -> Result<()> { self.store("data", data.clone(), label).await }
    /// Bytes, already in base64, which is how they cross the bridge.
    pub async fn save_base64(&self, base64: &str, label: Option<&str>) -> Result<()> { self.store("base64", json!(base64), label).await }
    async fn store(&self, field: &str, value: Value, label: Option<&str>) -> Result<()> {
        let mut args = self.args();
        args[field] = value;
        if let Some(label) = label { args["label"] = json!(label); }
        request("saves.save", &args).await
    }
    pub async fn flush(&self) -> Result<()> { request("saves.flush", &self.args()).await }
    pub async fn clear(&self) -> Result<()> { request("saves.clear", &self.args()).await }
    /// Say that this game reads `Event::SaveReplaced` for this slot. Without it the page starts the
    /// game again when another save takes this one's place.
    pub async fn watch(&self) -> Result<()> { request("saves.watch", &self.args()).await }
}
pub async fn list_saves() -> Result<Vec<SaveInfo>> { request("saves.list", &json!({})).await }

/// Numbers OpenGame keeps for each player, declared in `opengame.json`. Use the call that matches the
/// stat's `op`.
pub mod stats {
    use super::*;
    async fn change(op: &str, key: &str, value: f64) -> Result<()> {
        // JSON cannot represent NaN or infinity; don't silently send null.
        if !value.is_finite() { return Err(Error::Platform { code: "invalid_stat".into(), reason: None }); }
        request(op, &json!({"key":key,"value":value})).await
    }
    pub async fn add(key: &str, amount: f64) -> Result<()> { change("stats.add", key, amount).await }
    pub async fn max(key: &str, value: f64) -> Result<()> { change("stats.max", key, value).await }
    pub async fn min(key: &str, value: f64) -> Result<()> { change("stats.min", key, value).await }
    pub async fn set(key: &str, value: f64) -> Result<()> { change("stats.set", key, value).await }
    pub async fn get() -> Result<HashMap<String, f64>> { request("stats.get", &json!({})).await }
    /// Call it after `init` or `init_with`, or this starts the SDK without your options.
    /// Calls the listener once they are read, and again whenever one changes: here, on another device or
    /// because your server changed it. A later listener is given what is known at once. Keep the
    /// `Subscription`; dropping it stops the calls.
    pub fn on_change(listener: impl Fn(&HashMap<String, f64>) + 'static) -> Result<Subscription> {
        let subscription = subscribe(move |event| if let Ok(Event::StatsChanged(stats)) = event { listener(stats) })?;
        // Its result says nothing, so nobody waits for it and no executor is needed.
        backend::request("stats.watch", "{}")?;
        Ok(subscription)
    }
    /// The same for a game that reads `Event::StatsChanged` from its own `subscribe`.
    pub async fn watch() -> Result<()> { request("stats.watch", &json!({})).await }
}

/// Achievements go through the core's own `og.achievements`, so the id check, the
/// session and the preview refusal are the JavaScript SDK's. Ids are declared in
/// `opengame.json`; an undeclared one answers `invalid_achievement`.
pub mod achievements {
    use super::*;
    pub async fn unlock(id: &str) -> Result<AchievementUnlock> { request("achievements.unlock", &json!({"id":id})).await }
    pub async fn list() -> Result<Vec<Achievement>> { request("achievements.list", &json!({})).await }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn results_and_failures_stay_distinct() {
        assert_eq!(types::decode::<u32>(r#"{"ok":true,"value":4}"#), Ok(4));
        assert_eq!(types::decode::<()>(r#"{"ok":true}"#), Ok(()));
        assert_eq!(types::decode::<u32>(r#"{"ok":false,"error":"unavailable","reason":"Sign in first"}"#),
            Err(Error::Platform { code:"unavailable".into(), reason:Some("Sign in first".into()) }));
        assert_eq!(types::decode::<u32>(r#"{"ok":true,"error":"unavailable"}"#), Err(Error::InvalidResponse));
    }
    #[test]
    fn unknown_events_keep_their_name_and_value() {
        assert_eq!(types::event("later", r#"{"n":1}"#),
            Ok(Event::Unknown { name: "later".into(), value: serde_json::json!({"n":1}) }));
        assert_eq!(types::event("pause", "null"), Err(Error::InvalidResponse));
        assert_eq!(types::event("saveReplaced", r#"{"slot":"main","save":null}"#), Ok(Event::SaveReplaced { slot: "main".into(), save: None }));
        assert_eq!(types::event("saveReplaced", r#"{"save":null}"#), Err(Error::InvalidResponse));
        assert_eq!(types::event("statsChanged", r#"{"stats":{"xp":45}}"#), Ok(Event::StatsChanged(HashMap::from([("xp".into(), 45.0)]))));
        assert_eq!(types::event("statsChanged", "{}"), Err(Error::InvalidResponse));
    }
    #[test]
    fn a_loaded_save_is_json_or_bytes() {
        let json = types::decode::<Option<LoadedSave>>(r#"{"ok":true,"value":{"data":{"level":3},"label":null,"savedAt":"then","from":"cloud","version":2}}"#).unwrap().unwrap();
        assert_eq!((json.data["level"].as_u64(), json.base64, json.version), (Some(3), None, 2));
        let bytes = types::decode::<Option<LoadedSave>>(r#"{"ok":true,"value":{"base64":"AP8K","label":"one","savedAt":"then","from":"browser","version":1}}"#).unwrap().unwrap();
        assert_eq!((bytes.data, bytes.base64.as_deref()), (Value::Null, Some("AP8K")));
        assert_eq!(types::decode::<Option<LoadedSave>>(r#"{"ok":true,"value":null}"#), Ok(None));
    }
    #[test]
    fn result_is_delivered_once_and_out_of_order() {
        let (a, mut first) = oneshot::channel();
        let (b, mut second) = oneshot::channel();
        STATE.with(|state| { let mut s = state.borrow_mut(); s.pending.insert(1,a); s.pending.insert(2,b); });
        on_message("result", 2, "init", "second");
        on_message("result", 2, "init", "duplicate");
        assert_eq!(second.try_recv().unwrap(), Some("second".into()));
        assert_eq!(first.try_recv().unwrap(), None);
        on_message("result", 1, "init", "first");
        assert_eq!(first.try_recv().unwrap(), Some("first".into()));
    }
    #[test]
    fn synchronous_dispose_and_reconnect_cannot_register_a_stale_request() {
        STATE.with(|state| {
            let mut state = state.borrow_mut();
            state.connected = true;
            state.generation = 20;
        });
        let generation = STATE.with(|state| state.borrow().generation);
        dispose();
        STATE.with(|state| {
            let mut state = state.borrow_mut();
            state.connected = true;
            state.generation += 1;
        });
        assert!(matches!(register_request(81, generation), Err(Error::Disposed)));
        assert!(STATE.with(|state| state.borrow().pending.is_empty()));
        dispose();
    }
    #[test]
    fn a_later_listener_is_given_the_stats_and_not_an_old_save() {
        STATE.with(|state| { let mut state = state.borrow_mut(); state.connected = true; state.generation += 1; });
        on_message("event", 0, "statsChanged", r#"{"stats":{"xp":45}}"#);
        on_message("event", 0, "saveReplaced", r#"{"slot":"main","save":null}"#);
        let heard = Rc::new(RefCell::new(Vec::new()));
        let seen = heard.clone();
        let subscription = subscribe(move |event| seen.borrow_mut().push(event.clone())).unwrap();
        assert_eq!(*heard.borrow(), vec![Ok(Event::StatsChanged(HashMap::from([("xp".into(), 45.0)])))]);
        drop(subscription);
        dispose();
    }
    #[test]
    fn disposal_stops_the_old_event_delivery_generation() {
        use std::cell::Cell;
        let count = Rc::new(Cell::new(0));
        STATE.with(|state| {
            let mut state = state.borrow_mut();
            state.connected = true;
            state.generation += 1;
            for id in 1..=2 {
                let count = count.clone();
                state.listeners.insert(id, Rc::new(move |event| {
                    if event.is_ok() { count.set(count.get() + 1); dispose(); }
                }));
            }
        });
        on_message("event", 0, "pause", "true");
        assert_eq!(count.get(), 1);
        assert!(!STATE.with(|state| state.borrow().connected));
    }
    #[test]
    fn unsubscribe_during_dispatch_stops_the_other_listener() {
        use std::cell::Cell;
        let count = Rc::new(Cell::new(0));
        STATE.with(|state| {
            let mut state = state.borrow_mut();
            state.connected = true;
            state.generation += 1;
            for id in 1..=2 {
                let count = count.clone();
                state.listeners.insert(id, Rc::new(move |event| {
                    if event.is_ok() {
                        count.set(count.get() + 1);
                        drop(Subscription { id: 3 - id });
                    }
                }));
            }
        });
        on_message("event", 0, "pause", "true");
        assert_eq!(count.get(), 1);
        dispose();
    }
}
