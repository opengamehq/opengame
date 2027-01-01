# OpenGame for Unity Web

A Unity package; its version is the `version` field in `package.json`. Minimum Unity 6000.0; the recommended editor is Unity 6.3 LTS or later. Only Web builds call the platform. Editor and other targets return unavailable results and an empty environment; they do not emulate an account or a leaderboard.

Build the shared JavaScript SDK separately, then run `python3 integrations/unity/package.py` from the repository. It writes a Unity package archive (`.tgz`); in Unity, open Package Manager and choose **+ > Install package from tarball**. Packaging copies `packages/sdk/dist/opengame-global.js` without changing it and records its SHA-256. It does not run Unity, build the SDK or download dependencies. The package declares Unity's Newtonsoft JSON package 3.2.1.

Choose **Tools > OpenGame > Install Web template**, which copies the package template into `Assets/WebGLTemplates/OpenGame` and selects it. Installing again updates the page only if you have not edited it; an edited `index.html` is kept, with a warning in the Console, and **Tools > OpenGame > Replace Web template, discarding local changes** takes the package's copy. The page has no Fullscreen button, because the OpenGame page has its own (call `OG.RequestFullscreen` from the game for one), and it shows Unity's errors in its status line, because the game frame drops `alert()`. Build the Web player into a directory with `index.html` at its root. The postprocessor copies the same shared SDK beside the HTML. Compression variants and threaded builds are allowed.

```csharp
using OpenGame;
using UnityEngine;

public class GameStart : MonoBehaviour
{
    async void Start()
    {
        var environment = await OG.Init();
        OG.Paused += paused => Time.timeScale = paused ? 0 : 1;
        Time.timeScale = OG.IsPaused ? 0 : 1; // A tab that opened in the background is paused already.
        // Load the first playable scene before reporting ready.
        OG.Ready();
        var result = await OG.Leaderboard("points").Top();
        if (!result.ok) Debug.Log(result.error);
    }
}
```

`OG.Env`, `OG.Player`, `OG.Has`, `OG.HostMuted`, `OG.IsPaused`, `PlayerChanged`, `HostMuteChanged`, `FullscreenChanged`, `SigningInChanged` and `IsSigningIn` expose the shared SDK state. `Track`, `RequestSignIn`, `OpenLink`, `RequestFullscreen`, `UnlockAchievement`, `Achievements`, saves, stats and leaderboard methods return tasks containing the core Result envelope. They start the JS operation before their first await, preserving browser activation where possible. Call them directly from input handlers and check the result.

`OG.Slot("main", version: 1)` is one place a player's progress is kept: `Load()`, `Save(JToken or byte[], label)`, `Flush()` and `Clear()`. `Load` gives `null` when there is no save, and a `LoadedSave` otherwise, with `data` or `Bytes` and the `version` that wrote it. A failed `Load` is not an empty save. `OG.Saves()` lists every slot and `OG.SaveStatusChanged` follows them. Call `Watch()` and read `OG.SaveReplaced` to take another save while the game runs; without it the page starts the game again. `Stats.Add`, `Max`, `Min`, `Set` and `Get` change and read the stats declared in `opengame.json`.

Stats arrive by themselves: add a listener to `Stats.Changed` and it is given a `JObject` of them once they are read, and again whenever one changes, including on another device or by your own server. A listener added later is given what is known at once. A newer save arrives the same way, through `OG.SaveReplaced`, for each slot that called `Watch()`.

All calls belong on Unity's main thread. Do not call them from Burst jobs. The current jslib callback ABI is wasm32; wasm64/Memory64 is not verified.

The Unity facade requires **exclusive ownership of `OpenGame.bridge.setHandler`** for the player's lifetime. Do not also attach the C, Rust or Godot bridge handler, or one of your own. The shared SDK has no handler-loss callback: an unexpected replacement suppresses old results and events and cannot be detected by this facade, so such a takeover is unsupported. On a normal Unity shutdown the facade detaches the SDK, which drops results still in flight, and completes every pending task locally with an `unavailable` result.

Regression sources live in `Tests/Editor` and require Unity Test Framework.

**No Unity player has been built with this package yet**, so IL2CPP, stripping and the Web template are untested. What has run, on 31 Dec 2026: the runtime compiles against Unity 6000.6.11f1's own assemblies; the dispatcher tests pass on .NET; and the package's C#, run by .NET in headless Chromium inside OpenGame's own frame bridge against local services, saves, loads and hears of changes, as does its jslib linked by the editor's Emscripten and called from C.
