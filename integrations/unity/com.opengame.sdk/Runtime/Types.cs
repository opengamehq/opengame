using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace OpenGame
{
    [Serializable] public sealed class Environment
    {
        public bool embedded, connected, preview;
        public string sdkVersion = "unavailable";
        public string[] capabilities = Array.Empty<string>();
    }
    [Serializable] public sealed class PlayerInfo
    {
        public string id, handle;
        public long? ogNumber;
        public bool signedIn;
        public JObject avatar;
    }
    [Serializable] public sealed class InitOptions { public JObject manifest; public JObject dev; }
    [Serializable] public sealed class Result<T>
    {
        public bool ok;
        public T value;
        public string error, reason;
        internal static Result<T> Unavailable() => new Result<T> { error = "unavailable", reason = "OpenGame requires a Web build and the shared browser SDK." };
    }
    [Serializable] public sealed class ScoreReceipt { public double score; public string state; public bool best, preview; }
    [Serializable] public sealed class ScoreEntry { public string name, createdAt; public double score; public JObject meta; public int rank; public bool isMe; }
    [Serializable] public sealed class LeaderboardPage { public ScoreEntry[] entries; public string order, source; public bool preview; }
    // source is always game_reported: an unlock is the game's claim, not the platform's.
    [Serializable] public sealed class AchievementUnlock { public string achievementId, unlockedAt, source; public bool unlocked, firstUnlock; }
    [Serializable] public sealed class Achievement { public string achievementId, title, description, unlockedAt, source; public bool unlocked; }
    // data is what was saved as JSON; Bytes is what was saved as bytes. from is cloud or browser.
    [Serializable] public sealed class LoadedSave
    {
        public JToken data;
        public string label, savedAt, from, base64;
        public int version;
        [JsonIgnore] public byte[] Bytes => base64 == null ? null : Convert.FromBase64String(base64);
    }
    [Serializable] public sealed class SaveInfo { public string slot, label, savedAt, device, from; public long bytes; }
    // state is saved, saving, waiting, browser, moved, full or failed.
    [Serializable] public sealed class SaveStatus { public string state, slot, label, at, reason; }
    // save is null when the slot is empty now, so begin a new game.
    [Serializable] public sealed class SaveReplacement { public string slot; public LoadedSave save; }
    public sealed class OpenGameException : Exception
    {
        public string Code { get; }
        public OpenGameException(string code, string reason) : base(reason ?? code) { Code = code; }
    }
}
