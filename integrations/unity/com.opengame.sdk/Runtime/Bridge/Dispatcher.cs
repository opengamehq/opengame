using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using AOT;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace OpenGame.Bridge
{
    internal static class Dispatcher
    {
        private static readonly Dictionary<int, Action<JObject>> Pending = new Dictionary<int, Action<JObject>>();
        // IL2CPP must keep this delegate alive for every asynchronous JavaScript callback.
        private static readonly BridgeNative.Callback Receiver = Receive;
        private static bool installed, releasing, quit;
        private static int ownerThread;
        internal static event Action<string, JToken> Event;
        internal static bool Available => !quit && !releasing && BridgeNative.OG_Available() != 0;
        private static readonly JsonSerializerSettings JsonSettings = new JsonSerializerSettings { NullValueHandling = NullValueHandling.Ignore };

        internal static void Ensure()
        {
            if (ownerThread != 0 && ownerThread != System.Threading.Thread.CurrentThread.ManagedThreadId)
                throw new InvalidOperationException("OpenGame must be called on Unity's main thread.");
            // Install the global listener before any API can trigger synchronous state replay.
            OG.Subscribe();
            if (installed || !Available) return;
            ownerThread = System.Threading.Thread.CurrentThread.ManagedThreadId;
            installed = true;
            BridgeNative.OG_SetHandler(Receiver);
        }
        internal static async Task<Result<T>> Request<T>(string operation, object args = null)
        {
            Ensure();
            if (!Available) return Result<T>.Unavailable();
            var id = BridgeNative.OG_Request(operation, JsonConvert.SerializeObject(args ?? new object(), JsonSettings));
            if (id <= 0) return Result<T>.Unavailable();
            return await Register<T>(id);
        }
        // The shared SDK always answers after request() has returned, so registering on the
        // calling stack, before the first await, cannot miss a result.
        internal static async Task<Result<T>> Register<T>(int id)
        {
            var completion = new TaskCompletionSource<JObject>(TaskCreationOptions.RunContinuationsAsynchronously);
            Pending.Add(id, value => completion.TrySetResult(value));
            return (await completion.Task).ToObject<Result<T>>();
        }
        internal static T Snapshot<T>(Func<IntPtr> read) where T : new()
        {
            Ensure();
            if (!Available) return new T();
            var json = BridgeNative.TakeString(read());
            return json == null ? new T() : Read(json).ToObject<T>();
        }
        // Newtonsoft reads text that looks like a date as one, and writes it back as other text. A save has
        // to come back as it was, and savedAt is the SDK's own text whatever the player's language.
        internal static JToken Read(string json)
        {
            using (var reader = new JsonTextReader(new StringReader(json)) { DateParseHandling = DateParseHandling.None })
                return JToken.ReadFrom(reader);
        }
        [MonoPInvokeCallback(typeof(BridgeNative.Callback))]
        private static void Receive(IntPtr kind, int id, IntPtr name, IntPtr json)
        {
            try { Dispatch(Marshal.PtrToStringUTF8(kind), id, Marshal.PtrToStringUTF8(name), Read(Marshal.PtrToStringUTF8(json))); }
            catch (Exception error) { Debug.LogException(error); }
        }
        internal static void Dispatch(string kind, int id, string name, JToken payload)
        {
            if (kind == "result")
            {
                if (Pending.TryGetValue(id, out var complete))
                {
                    Pending.Remove(id);
                    complete((JObject)payload);
                }
                return;
            }
            // The SDK sends its state events with id 0; anything else is not addressed to this facade.
            if (id != 0) return;
            var listeners = Event;
            if (listeners == null) return;
            foreach (Action<string, JToken> listener in listeners.GetInvocationList())
                try { listener(name, payload); } catch (Exception error) { Debug.LogException(error); }
        }
        internal static void Release()
        {
            if (releasing) return;
            releasing = true;
            try
            {
                var pending = new List<Action<JObject>>(Pending.Values);
                Pending.Clear();
                // Detaching starts a new handler generation in the shared SDK, so a result still
                // in flight for an old request is never delivered to the next session.
                if (installed) BridgeNative.OG_ClearHandler();
                installed = false;
                foreach (var complete in pending) complete(JObject.FromObject(Result<object>.Unavailable()));
            }
            finally { releasing = false; }
        }
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.SubsystemRegistration)]
        private static void Reset()
        {
            Release(); quit = false; Event = null; ownerThread = 0; OG.Reset();
            Application.quitting -= Quit;
            Application.quitting += Quit;
        }
        // A call from OnDestroy after this must not attach the handler again.
        private static void Quit() { quit = true; Release(); }
    }
}
