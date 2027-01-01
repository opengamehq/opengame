# Changelog

## 0.8.1

- A guest who signed in at the moment a newer save from another device was being brought in, with
  no connection, could not save or clear that slot again until the page was loaded again. They can.

## 0.8.0

- `@opengamehq/sdk/saves` is new, and is `OpenGame.saves` and `OpenGame.stats` in the injected
  global. It is a data store: a game puts data in, reads it back when it loads and shows it itself.
  `saves.slot(name)` keeps a player's progress in the browser at once and on OpenGame a
  moment later: `load`, `save`, `flush`, `clear`, `status`, `onStatus` and `onReplace`, with
  `version` and `upgrade` for a save format that changes and `merge` for two devices that both went
  on. Without `merge` the save on OpenGame stays and the other is kept in the history.
  `saves.list()` is every slot. A save is a JSON value or bytes, up to 16 MB.
- `stats` keeps numbers for each player that `opengame.json` declares: `add`, `max`, `min`, `set`,
  `get`, `flush` and `onChange`.
- Both catch up by themselves. A player who comes back to a page they left open, or presses Play on a
  poster, is given the newest save and numbers from wherever they last played.
- Offered as the `saves` capability. Without it, and in the local mock, both work from this browser.
  `?og-dev-saves=offline|conflict|moved|full` shows each state on a developer's machine.
- The native bridge answers `saves.*` and `stats.*`, and sends `saveStatus`,
  `saveReplaced` and `statsChanged`.
- The local mock refuses a run posted to a board that shows a stat (`"from": "stat:xp"`), as
  OpenGame does.
- `verifyPlayerProof` returns `player.previousIds`: the ids a signed-in player had in your game
  as a guest, newest first, so a server that stored a guest can move what it holds to the
  account. OpenGame lists only guests this account claimed in this game. Empty for a guest, and
  for a proof without the list. A list that is not one is refused as `malformed`.

## 0.7.1

- The local mock reads `"submit": "server"` on a board in opengame.json, and refuses
  `submit()` and `submitRun()` there with `invalid_run`, as OpenGame does: only the game's own
  server posts to such a board. Reading it works as before.

## 0.7.0

- `og.player.proof({ nonce })` returns a token OpenGame signs that says who is playing, for a
  game's own server: the game, the per-game player id, account or guest, the handle, the
  version and the server's nonce, for ten minutes. A server could not trust `og.player.id`,
  because the player controls the page it comes from. Offered as the `player-proof`
  capability; the local mock returns an unsigned test token, and the native bridge answers
  `player.proof`. The core is about 380 bytes gzip larger.
- `@opengamehq/sdk/verify` is new: `verifyPlayerProof(token, { game, nonce })` checks a proof
  on that server. No dependencies; runs in Cloudflare Workers, Node 20 or later, Deno and Bun.

## 0.6.0

- Games served from `opengamesandbox.com` are accepted as hosted game origins for
  leaderboards, player stats, achievements and events, and reach
  `https://api.opengamesandbox.com` instead of returning `unsupported_game_origin`. Games
  on `opengame.gg` continue to work unchanged.
- `og.related()` lists the games a creator linked this one to on OpenGame, the ones its
  page shows under Related games, as `{ publicId, title, tagline, coverUrl }`, and
  `og.openRelated(publicId)` asks the page to open one of them in the same tab, from a
  press. As with `openLink`, the page names the game in its own dialog and opens it only
  when the player chooses Go there; Keep playing resolves `cancelled`. The page answers
  only from its own list, and opens only a game on it, at the site's own address. Offered as the `related-games` capability on a game's page on
  opengame.io; elsewhere both calls return `unavailable`, and the local mock lists none.
  The core is about 440 bytes gzip larger.

## 0.5.1

- `sdk_ready` now includes the SDK's version, and the first time a page session uses one of
  fourteen features (custom events, score submits and reads, `player.stats()`, achievement
  unlocks and lists, invite links, `openLink`, fullscreen, sign-in, the avatar, `onPause`,
  host mute and the radio), the SDK sends one `sdk_feature` event naming it. Only with a
  session that grants analytics, once the game has called `ready`; never in the local mock.
  The events go the way every SDK event does and name nothing new about the player. They
  are not in a creator's reports. The core is about 440 bytes gzip larger.
- `sdk_feature` is the SDK's own name: `og.track('sdk_feature')` from a game returns
  `invalid_event`, since the SDK's notes do not count against a game's event limits.

## 0.5.0

- `og.invite.link(code)` is the game's page on opengame.io with `?join=CODE`, and
  `og.invite.code` is the code the player opened the game with, so a game that runs its own
  lobbies shares links that open on OpenGame and joins the friend to that lobby. `link`
  returns null for a code the page would change, before `init` settles and outside
  OpenGame; under `opengame dev` it links to the local page. The native bridge answers
  `invite.code` and `invite.link`. The core is about 260 bytes gzip larger.

## 0.4.0

- `og.player.stats()` reads the player's own entry on every leaderboard the game declares,
  in one request to og-api's `GET /v1/player/stats`: the best run on each board and a
  career board's row for all runs, so a game can read XP, levels and lifetime totals back.
  The request names no player or game; og-api reads both from the session token. The local
  mock answers from this browser's scores and reads career boards as empty. The core is
  about 320 bytes gzip larger.
- A game may declare 25 leaderboards (was 10). Events: 600 a minute per session (was 60),
  5,000 a page session (was 200), 200 a flush (was 50). Scores: 300 a minute per session,
  600 per player and 3,000 per address (were 60, 120 and 300).
- The radio docs no longer ask a game to credit the music.

## 0.3.0

- OG Radio: `@opengamehq/sdk/radio`, also `OpenGame.radio` in the injected global. A game
  lists stations and songs (A to Z, searched within all radios, a station or a station's
  genre), sends play, pause, skip, shuffle, repeat and volume, and hears back what is
  playing; the page plays the music at the player's radio volume, so the game never holds
  an audio URL. `radio.mountPicker` draws a complete, themeable picker. Sound starts only
  from a press in the game and stays off while the game is muted.
- Leaderboards take stat columns, variant tags and a keep rule, declared in
  `opengame.json`. `og.leaderboard(key).submitRun({ value, stats?, tags?, meta? })` submits
  a run; `top`, `me` and `around` take `sort` and `filter`, and `top` takes `offset`.
  Entries gain `stats` and `tags`; pages gain `total`, `offset`, `sort`, `filter` and
  `shape`; receipts gain `ignored`. `submit(value, meta)` and `top({ limit })` send exactly
  what they sent before.
- New error codes: `invalid_run` (a stat or tag the run cannot carry) and `invalid_query`
  (a sort, filter or offset a read cannot take).
- The local mock reads `opengame.json` through the same board parser as og-api and the
  manifest check, so a declaration it accepts is one a deploy accepts. It refuses keys
  with hyphens, which the manifest never allowed, and boards stored by an earlier version
  start fresh once.
- The native bridge's `board.submit` takes `stats` and `tags`, and `board.top`, `board.me`
  and `board.around` take `sort`, `filter` and (for `top`) `offset`.
- The core is about 2.8 KB gzip larger, most of it the shared board parser.
- Career boards (`keep: "career"`): a board fed from another board's accepted runs, whose
  score and columns aggregate them. Pages describe one with `from`, `scoreAgg` and each
  column's aggregate. `submit` and `submitRun` to one fail locally with `invalid_run`, and
  og-api refuses them hosted. The local mock cross-checks a career board against its source
  as the manifest check does. The core is about 400 bytes gzip larger again, most of it the
  shared parser's career rules.

## 0.2.0

- First release on npm. This version is published by hand and has no npm provenance
  statement; versions published from the public repository's workflow will.
- `AVATAR-SPEC.md` is in the package: the style spec for drawing a player's OG in any
  engine from the recipe that `@opengamehq/sdk/avatar` parses. `AGENTS.md` is in it too:
  the short rules for a coding agent and the error catalogue.
- Multiplayer is removed from the SDK. Games keep identity, leaderboards, achievements,
  events, pause, mute, fullscreen and external links. Removed:
  - The `@opengamehq/sdk/multiplayer` and `@opengamehq/sdk/netcode` entry points, and the
    script-tag builds `opengame-multiplayer.js` and `opengame-netcode.js`.
  - From `@opengamehq/sdk/multiplayer`: `multiplayer`, `Multiplayer`, `Room`, `RoomError`,
    `Lobby`, `mountLobby`, `binaryHeaderBytes`, `errorCatalogue` (now on the global only,
    as `OpenGame.errorCatalogue`), and the types `LobbySelection`, `LobbyOptions`,
    `LobbyViewOptions`, `LobbyState`, `LobbyTheme`, `MigrationAdapter`, `AuthorityChange`,
    `RoomMember`, `RoomConfiguration`, `Channel`, `Json`, `BinaryPayload`, `RoomData`,
    `RoomPeer`, `Signalling`, `RoomPhase`, `RoomReadiness`, `PhaseOptions`, `RoomClock`,
    `RoomEvents`, `PeerStats`, `RoomStats`, `HostOptions`, `JoinOptions`, `SendResult` and
    `ErrorEntry`.
  - From `@opengamehq/sdk/netcode`: `objectSchema`, `numberField`, `booleanField`,
    `stringField`, `oneOf`, `arrayField`, `tupleField`, `nullable`, `defineMessages`,
    `InputHistory`, `InputQueue`, `symmetricQuantizer`, `lagCompensationMs`, `cyclicLerp`,
    `extrapolateScalar`, `smoothCamera`, `EventLedger`, and the types `Validator`,
    `Fields`, `GameMessage`, `InputCommand` and `LedgerEntry`.
  - From the global: `OpenGame.Multiplayer`, `OpenGame.Room`, `OpenGame.RoomError`,
    `OpenGame.Lobby`, `OpenGame.mountLobby` and `OpenGame.netcode`.
  - The capabilities `multiplayer` and `lobby-controls`.
  - From the native bridge: the operations `room.host`, `room.join`, `room.joinInvite`,
    `room.close`, `room.ready`, `room.phase`, `room.state`, `room.stats` and `room.now`;
    the events `room.join`, `room.leave`, `room.message`, `room.phase`, `room.close`,
    `room.readiness`, `room.clock`, `room.signalling`, `room.members` and
    `room.configuration`; and `send`, `sendTo`, `disconnectPeer` and `maxPacketBytes`.
  - From `@opengamehq/sdk/og-platform`: `OG_RTC`, `OG_DIRECT_ONLY_NOTICE`, `ogJoinCode`,
    `ogInviteBase`, `ogLobbyTicket`, `ogIceServers`, `ogPeerOptions`, `ogHostPeerId` and
    `ogLobbySession`.
  - The room error codes `broker_unavailable`, `capacity_mismatch`, `checkpoint_too_large`,
    `closed`, `configuration_changed`, `connection_failed`, `connection_lost`,
    `host_lease_active`, `host_left`, `host_only`, `host_taken`, `ice_failed`,
    `identity_in_use`, `identity_unavailable`, `invalid_capacity`, `invalid_channel`,
    `invalid_checkpoint`, `invalid_configuration`, `invalid_message`, `invalid_name`,
    `invalid_peer`, `invalid_phase`, `invalid_readiness`, `invalid_room`, `left`,
    `local_unavailable`, `match_started`, `membership_changed`, `message_too_large`,
    `migration_unavailable`, `not_configured`, `not_connected`, `not_found`, `not_ready`,
    `refused`, `relay_unavailable`, `restore_failed`, `restore_not_ready`, `room_full`,
    `room_membership_required`, `room_not_found`, `session_expired`, `session_pending`,
    `signalling_lost`, `stale_epoch`, `stale_name_revision`, `ticket_rejected`,
    `token_rejected` and `version_changed`.
  - The `peerjs` dependency.
- `og.multiplayer` remains as an inert object whose calls answer `unavailable`, so games
  built against older integrations keep working.
