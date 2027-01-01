use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    BridgeUnavailable,
    UnsupportedTarget,
    Disposed,
    InvalidResponse,
    // Keep the SDK's stable code and safe reason; never forward JS exception text.
    Platform { code: String, reason: Option<String> },
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BridgeUnavailable => write!(f, "OpenGame.bridge is unavailable"),
            Self::UnsupportedTarget => write!(f, "OpenGame requires a browser wasm target"),
            Self::Disposed => write!(f, "The OpenGame adapter was disposed"),
            Self::InvalidResponse => write!(f, "Invalid OpenGame bridge response"),
            Self::Platform { code, reason } => write!(f, "{}", reason.as_deref().unwrap_or(code)),
        }
    }
}
impl std::error::Error for Error {}
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    pub id: Option<String>, pub handle: Option<String>, pub og_number: Option<u64>,
    pub signed_in: bool, pub avatar: Option<Avatar>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Avatar { pub seed: u32, pub palette: String, pub look: Option<String>, pub character: Option<String> }
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    pub embedded: bool, pub connected: bool, pub preview: bool,
    pub sdk_version: String, pub capabilities: Vec<String>,
}
impl Environment {
    pub fn supports(&self, capability: &str) -> bool { self.capabilities.iter().any(|value| value == capability) }
}
/// `state` is `ok`, `clamped` or `rejected`. Only an `ok` score is on the board; the others arrive as `Ok` too.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScoreReceipt { pub score: f64, pub state: String, pub best: bool, pub preview: bool }
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScoreEntry {
    pub name: Option<String>, pub score: f64, pub meta: Value,
    pub created_at: String, pub rank: u32, pub is_me: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LeaderboardPage { pub entries: Vec<ScoreEntry>, pub order: String, pub preview: bool, pub source: String }
/// `source` is always `game_reported`: an unlock is the game's claim, not the platform's.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AchievementUnlock { pub achievement_id: String, pub unlocked: bool, pub first_unlock: bool, pub unlocked_at: String, pub source: String }
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Achievement {
    pub achievement_id: String, pub title: String, pub description: String,
    pub unlocked: bool, pub unlocked_at: Option<String>, pub source: String,
}
/// `data` is a save made of JSON, and `base64` one made of bytes. `from` is `cloud` or `browser`, and
/// `version` the number of the save format that wrote it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoadedSave {
    #[serde(default)] pub data: Value, pub base64: Option<String>,
    pub label: Option<String>, pub saved_at: String, pub from: String, pub version: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveInfo { pub slot: String, pub label: Option<String>, pub saved_at: String, pub bytes: u64, pub device: Option<String>, pub from: String }
/// `state` is saved, saving, waiting, browser, moved, full or failed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SaveStatus { pub state: String, pub slot: String, pub label: Option<String>, pub at: Option<String>, pub reason: Option<String> }
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    Player(Player), Pause(bool), Mute(bool), Fullscreen(bool),
    SaveStatus(SaveStatus),
    /// Another save has taken this one's place, in a slot that called `watch`. `None` is an empty slot.
    SaveReplaced { slot: String, save: Option<LoadedSave> },
    /// What the player has now, whoever changed it, once `stats::on_change` or `stats::watch` has asked.
    StatsChanged(std::collections::HashMap<String, f64>),
    // A newer SDK may add an event this crate predates; pass it through rather
    // than failing the whole subscription.
    Unknown { name: String, value: Value },
}

pub(crate) fn decode<T: serde::de::DeserializeOwned>(json: &str) -> Result<T> {
    let value: Value = serde_json::from_str(json).map_err(|_| Error::InvalidResponse)?;
    match value.get("ok").and_then(Value::as_bool) {
        Some(true) => serde_json::from_value(value.get("value").cloned().unwrap_or(Value::Null))
            .map_err(|_| Error::InvalidResponse),
        Some(false) => Err(Error::Platform {
            code: value.get("error").and_then(Value::as_str).ok_or(Error::InvalidResponse)?.to_owned(),
            reason: value.get("reason").and_then(Value::as_str).map(str::to_owned),
        }),
        None => Err(Error::InvalidResponse),
    }
}

fn read_stats(value: &Value) -> Result<std::collections::HashMap<String, f64>> {
    let stats = value.get("stats").cloned().ok_or(Error::InvalidResponse)?;
    serde_json::from_value(stats).map_err(|_| Error::InvalidResponse)
}
pub(crate) fn event(name: &str, json: &str) -> Result<Event> {
    let value: Value = serde_json::from_str(json).map_err(|_| Error::InvalidResponse)?;
    let read = |value| serde_json::from_value(value).map_err(|_| Error::InvalidResponse);
    match name {
        "player" => Ok(Event::Player(serde_json::from_value(value).map_err(|_| Error::InvalidResponse)?)),
        "pause" => Ok(Event::Pause(read(value)?)),
        "mute" => Ok(Event::Mute(read(value)?)),
        "fullscreen" => Ok(Event::Fullscreen(read(value)?)),
        "saveStatus" => Ok(Event::SaveStatus(serde_json::from_value(value).map_err(|_| Error::InvalidResponse)?)),
        "saveReplaced" => Ok(Event::SaveReplaced {
            slot: value.get("slot").and_then(Value::as_str).ok_or(Error::InvalidResponse)?.to_owned(),
            save: serde_json::from_value(value.get("save").cloned().unwrap_or(Value::Null)).map_err(|_| Error::InvalidResponse)?,
        }),
        "statsChanged" => Ok(Event::StatsChanged(read_stats(&value)?)),
        _ => Ok(Event::Unknown { name: name.into(), value }),
    }
}
