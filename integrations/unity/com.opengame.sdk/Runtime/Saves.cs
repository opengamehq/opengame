using System;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using OpenGame.Bridge;

namespace OpenGame
{
    /// <summary>One place a player's progress is kept. `version` is the number of your own save
    /// format: raise it when the shape changes, and read LoadedSave.version to change an older one.</summary>
    public sealed class SaveSlot
    {
        public string Name { get; }
        private readonly int version;
        internal SaveSlot(string name, int version) { Name = name; this.version = version; }
        /// <summary>value is null when there is no save. When ok is false there is no telling, and a
        /// new game begun then never replaces the player's save.</summary>
        public Task<Result<LoadedSave>> Load() => Dispatcher.Request<LoadedSave>("saves.load", new { slot = Name, version });
        public Task<Result<object>> Save(JToken data, string label = null) => Dispatcher.Request<object>("saves.save", new { slot = Name, version, data, label });
        public Task<Result<object>> Save(byte[] bytes, string label = null) => Dispatcher.Request<object>("saves.save", new { slot = Name, version, base64 = Convert.ToBase64String(bytes), label });
        public Task<Result<object>> Flush() => Dispatcher.Request<object>("saves.flush", new { slot = Name, version });
        public Task<Result<object>> Clear() => Dispatcher.Request<object>("saves.clear", new { slot = Name, version });
        /// <summary>Say that this game reads OG.SaveReplaced for this slot. Without it the page starts the
        /// game again when another save takes this one's place.</summary>
        public Task<Result<object>> Watch() => Dispatcher.Request<object>("saves.watch", new { slot = Name, version });
    }
    /// <summary>Numbers OpenGame keeps for each player, declared in opengame.json. Use the call that
    /// matches the stat's op.</summary>
    public static class Stats
    {
        private static Action<JObject> changed;
        private static JObject latest;
        private static bool started, watching;
        /// <summary>The player's stats: once they are read, and again whenever one changes, here, on another
        /// device or because your server changed it. Adding a listener is all it takes, before OG.Init or
        /// after, and one added later is given what is known at once. They are read once OG.Init or OG.Ready
        /// has been called.</summary>
        public static event Action<JObject> Changed
        {
            add
            {
                changed += value;
                if (latest != null) value?.Invoke(latest);
                Watch();
            }
            remove { changed -= value; }
        }
        // From OG.Init and OG.Ready, once they have reached the SDK, which keeps the options of the first call.
        internal static void Start() { started = true; Watch(); }
        private static void Watch()
        {
            if (!started || watching || changed == null) return;
            Dispatcher.Ensure();
            if (!Dispatcher.Available) return;
            watching = true;
            _ = Dispatcher.Request<object>("stats.watch");
        }
        internal static void Receive(JObject stats) { latest = stats; changed?.Invoke(stats); }
        internal static void Reset() { changed = null; latest = null; started = false; watching = false; }
        public static Task<Result<object>> Add(string key, double amount) => Change("add", key, amount);
        public static Task<Result<object>> Max(string key, double value) => Change("max", key, value);
        public static Task<Result<object>> Min(string key, double value) => Change("min", key, value);
        public static Task<Result<object>> Set(string key, double value) => Change("set", key, value);
        public static Task<Result<JObject>> Get() => Dispatcher.Request<JObject>("stats.get");
        public static Task<Result<object>> Flush() => Dispatcher.Request<object>("stats.flush");
        private static Task<Result<object>> Change(string op, string key, double value) => Dispatcher.Request<object>("stats." + op, new { key, value });
    }
}
