# Event-sheet example

Import `OpenGame.json`. Add a scene variable `Status` (string). These rows describe
a GDevelop event sheet; they are not a serialized project file.

| Condition | Actions and subevents |
| --- | --- |
| At the beginning of the scene | OpenGame Initialize: tag `init`, options `{}` |
| While Result available with empty tag | Read next result with empty tag; handle the selected result in subevents |
| Subevent: ResultTag is `init` and Result succeeded | Read EnvironmentJSON; show the leaderboard button only with capability `leaderboards`; Mark playable: tag `ready` |
| Round ends; capability `leaderboards` | Submit score: tag `score`, board `points`, score, metadata `{}` |
| Result subevent: ResultTag is `score` and Result succeeded | Read scores around me: tag `around`, board `points` |
| Result subevent: ResultTag is `around` and Result succeeded | Parse ValueJSON and show the rows |
| Boss defeated | Unlock achievement: tag `unlock`, achievement `boss` |
| Result subevent: Result succeeded is false | Display ErrorReason and choose retry from the SDK error code |
| While Event available with empty name | Read next event with that filter; handle it in subevents |
| Event subevent: EventName is `pause` | Pause or resume the simulation from Host paused |
| Event subevent: EventName is `mute` | Apply Host muted to the audio bus |
| Exit session before changing scenes | Dispose |

Declare the services in the export's `opengame.json`:

```json
{
  "leaderboards": [{ "key": "points", "order": "desc" }],
  "achievements": [{ "id": "boss", "title": "Beat the boss" }]
}
```

Mark playable sits under the `init` result because a result is read at the earliest on
the frame after Initialize, so the scene has drawn by then. A scene that loads assets
before it can be played marks playable when that load finishes, still after `init`
has succeeded.

Each queue has one consumer. Keep the read and its subevents together so another
event cannot replace the selected value before you use it. Scores are the game's
claim and are not protected against forgery by this extension.
