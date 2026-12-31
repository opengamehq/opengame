using System;
using System.Runtime.InteropServices;

namespace OpenGame.Bridge
{
    internal static class BridgeNative
    {
        internal delegate void Callback(IntPtr kind, int id, IntPtr name, IntPtr json);
#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] internal static extern int OG_Available();
        [DllImport("__Internal")] internal static extern void OG_SetHandler(Callback callback);
        [DllImport("__Internal")] internal static extern void OG_ClearHandler();
        [DllImport("__Internal")] internal static extern int OG_Request(string operation, string json);
        [DllImport("__Internal")] internal static extern IntPtr OG_Env();
        [DllImport("__Internal")] internal static extern IntPtr OG_Player();
        [DllImport("__Internal")] internal static extern void OG_Ready();
        [DllImport("__Internal")] internal static extern void OG_Free(IntPtr pointer);
#else
        internal static int OG_Available() => 0;
        internal static void OG_SetHandler(Callback callback) { }
        internal static void OG_ClearHandler() { }
        internal static int OG_Request(string operation, string json) => 0;
        internal static IntPtr OG_Env() => IntPtr.Zero;
        internal static IntPtr OG_Player() => IntPtr.Zero;
        internal static void OG_Ready() { }
        internal static void OG_Free(IntPtr pointer) { }
#endif
        internal static string TakeString(IntPtr pointer)
        {
            if (pointer == IntPtr.Zero) return null;
            try { return Marshal.PtrToStringUTF8(pointer); }
            finally { OG_Free(pointer); }
        }
    }
}
