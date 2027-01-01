using System;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using OpenGame.Bridge;

namespace OpenGame
{
    public static class OG
    {
        private static bool subscribed;
        public static event Action<bool> Paused, HostMuteChanged, FullscreenChanged, SigningInChanged;
        public static event Action<PlayerInfo> PlayerChanged;
        public static event Action<SaveStatus> SaveStatusChanged;
        // Only for a slot that called Watch().
        public static event Action<SaveReplacement> SaveReplaced;
        public static bool HostMuted { get; private set; }
        public static bool IsPaused { get; private set; }
        // True from the moment the player finishes signing in until PlayerChanged brings the account.
        public static bool IsSigningIn { get; private set; }
        public static bool Available => Dispatcher.Available;
        public static Environment Env { get { Subscribe(); return Dispatcher.Snapshot<Environment>(BridgeNative.OG_Env); } }
        public static PlayerInfo Player { get { Subscribe(); return Dispatcher.Snapshot<PlayerInfo>(BridgeNative.OG_Player); } }
        public static bool Has(string capability) => Array.IndexOf(Env.capabilities, capability) >= 0;
        internal static void Subscribe()
        {
            if (!subscribed) { subscribed = true; Dispatcher.Event += OnEvent; }
        }
        private static void OnEvent(string name, JToken value)
        {
            switch (name)
            {
                case "player": PlayerChanged?.Invoke(value.ToObject<PlayerInfo>()); break;
                case "pause": IsPaused = value.Value<bool>(); Paused?.Invoke(IsPaused); break;
                case "mute": HostMuted = value.Value<bool>(); HostMuteChanged?.Invoke(HostMuted); break;
                case "fullscreen": FullscreenChanged?.Invoke(value.Value<bool>()); break;
                case "signingIn": IsSigningIn = value.Value<bool>(); SigningInChanged?.Invoke(IsSigningIn); break;
                case "saveStatus": SaveStatusChanged?.Invoke(value.ToObject<SaveStatus>()); break;
                case "saveReplaced": SaveReplaced?.Invoke(value.ToObject<SaveReplacement>()); break;
                case "statsChanged": Stats.Receive((JObject)value["stats"]); break;
            }
        }
        public static async Task<Environment> Init(InitOptions options = null)
        {
            Subscribe();
            if (!Available) return new Environment();
            var answer = Dispatcher.Request<Environment>("init", options);
            Stats.Start();
            var result = await answer;
            if (!result.ok) throw new OpenGameException(result.error, result.reason);
            return result.value;
        }
        public static void Ready() { Dispatcher.Ensure(); if (Available) { BridgeNative.OG_Ready(); Stats.Start(); } }
        public static Task<Result<object>> RequestSignIn() { Subscribe(); return Dispatcher.Request<object>("signIn"); }
        public static Task<Result<object>> RequestFullscreen() { Subscribe(); return Dispatcher.Request<object>("fullscreen"); }
        public static Task<Result<object>> OpenLink(string httpsUrl) { Subscribe(); return Dispatcher.Request<object>("openLink", new { url = httpsUrl }); }
        public static Task<Result<object>> Track(string name, JObject props = null) { Subscribe(); return Dispatcher.Request<object>("track", new { name, props }); }
        public static Leaderboard Leaderboard(string key) => new Leaderboard(key);
        public static SaveSlot Slot(string name, int version = 1) => new SaveSlot(name, version);
        public static Task<Result<SaveInfo[]>> Saves() { Subscribe(); return Dispatcher.Request<SaveInfo[]>("saves.list"); }
        // Ids are declared in opengame.json; an undeclared one answers invalid_achievement.
        public static Task<Result<AchievementUnlock>> UnlockAchievement(string id) { Subscribe(); return Dispatcher.Request<AchievementUnlock>("achievements.unlock", new { id }); }
        public static Task<Result<Achievement[]>> Achievements() { Subscribe(); return Dispatcher.Request<Achievement[]>("achievements.list"); }
        internal static void Reset()
        {
            Dispatcher.Event -= OnEvent;
            subscribed = false; Paused = null; HostMuteChanged = null; FullscreenChanged = null; SigningInChanged = null; PlayerChanged = null;
            SaveStatusChanged = null; SaveReplaced = null; Stats.Reset();
            HostMuted = false; IsPaused = false; IsSigningIn = false;
        }
    }
}
