# Event-sheet example

Create a global variable `LastError` (string, empty), and use the Construct JSON
object to read result/event JSON. The rows below describe event-sheet conditions
and actions; this is source guidance, not a `.c3p` project.

| Condition | Actions |
| --- | --- |
| System: On start of first layout | OpenGame: Initialize (`init`, `{}`) |
| OpenGame: On result (`init`), Result succeeded | Read capabilities; enable sign-in and leaderboard buttons for the ones present; OpenGame: Mark playable (`ready`) |
| Round ended; OpenGame: Has capability (`leaderboards`) | OpenGame: Submit score (`score`, `points`, player's score, `{}`) |
| OpenGame: On result (`score`), Result succeeded | OpenGame: Read scores around me (`around`, `points`) |
| OpenGame: On result (`around`), Result succeeded | Parse ValueJSON and show the rows |
| Boss defeated | OpenGame: Unlock achievement (`unlock`, `boss`) |
| OpenGame: On any result, Result succeeded inverted | Copy OpenGame.ErrorReason into LastError and offer an appropriate retry |
| OpenGame: On event (`pause`) | Pause/resume simulation from Is paused without suspending Construct's event loop |
| OpenGame: On event (`mute`) | Apply Is muted to the audio bus |
| Exit game session | OpenGame: Dispose |

Mark playable sits under the `init` result because results trigger on a later tick
than Initialize, so the layout has drawn by then. A layout that loads assets before it
can be played marks playable when that load finishes, still after `init` has succeeded.

`points` needs a leaderboard declaration and `boss` an achievement:

```json
{
  "leaderboards": [{ "key": "points", "order": "desc" }],
  "achievements": [{ "id": "boss", "title": "Beat the boss" }]
}
```

The SDK does not make submitted scores authoritative. Treat them as the game's claim.
