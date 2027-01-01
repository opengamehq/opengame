# Using @opengamehq/sdk from a coding agent

For an agent adding OpenGame to a game, or changing this package. README.md is the full
reference; this file is the short list of rules that keep a game working on OpenGame, and
the error catalogue in one place.

## Deployment

<!-- generated:procedure -->
Before every `opengame deploy` or `opengame publish`, stop and ask the creator: show them the game and its title, for a jam entry the track and models you suggest, and wait for a clear yes. An update to a live game publishes by itself. Then deploy to a private preview, give them its link, and publish after review only if they asked. Read each command's result before the next one.

## Install

```bash
npm i -g @opengamehq/cli
opengame setup
```

Once `opengame` is installed, confirm it and read the command reference:

```bash
opengame version --json
opengame help --json
```

`help --json` lists every command, flag, exit code, environment variable and event, with the finding schema.

`opengame setup` installs every OpenGame skill in the home folder of each coding agent it finds (Claude Code, Codex, Cursor and OpenCode), and later commands keep them current. If your session started before that, read `opengame-router/SKILL.md` in the folder it names.

To commit the skills with the game instead:

```bash
opengame skills add .
```

That installs a starting set. `opengame skills list` names the rest; add one with `--skill <name>`, or `--skill opengame-all-in-one` for every skill as one.

The CLI talks to `https://opengame.io`. Never put a token in a command argument, a file in the repository, a log or a reply. For CI, set `OPENGAME_TOKEN` or pipe the token with `--token-stdin`.

## Output

Every command takes `--json`. When stdout is not a terminal, or `CI`, `CLAUDECODE` or another agent's variable is set, `--json` is the default. A command then prints one object:

```json
{
  "type": "result",
  "command": "deploy",
  "data": { "state": "queued", "done": false },
  "ok": true,
  "url": "https://opengame.io/settings/deployments/<id>",
  "next": "opengame status --watch",
  "findings": [],
  "notices": []
}
```

An error has `"type": "error"`, `"ok": false`, a `code`, a `message`, an `exitCode` and, when there is one, a `next` command to run. `--jsonl` streams one event per line instead: `progress`, `notice`, `finding`, then a `result` or `error` last. In either mode there are no prompts and no browser opens.

| Exit | Meaning | What to do |
| --- | --- | --- |
| 0 | Done | Read `data`. `data.done: false` means the server is still working. |
| 1 | The game needs a change | Fix each finding, then run its `verify` command. |
| 2 | The command needs input | Read the message. It names the missing flag or choice. |
| 3 | Sign in, or a token with the right scope | Run `next` when the error has one. |
| 4 | An allowance is used up | Wait `retryAfterSeconds`, then run the same command. |
| 5 | Our side or the network | Leave the game as it is. Run `next` when the error has one; otherwise wait and retry, at most a few times. |
| 6 | The CLI is too old | Run `opengame upgrade --json`, then the npm command in `data.command`. |
| 7 | OpenGame did not let this CLI in | Ask the creator to run `opengame login`, then run the command again. |

Keep the CLI current: when `notices` has `cli_update_available`, tell the creator and run its `command`. An old CLI can misreport a command, and OpenGame refuses such a command from it with exit 6.

Promise a release goes live only when the result does. `data.noReview` with `settled: true`, or the error `release_not_reviewed`, means it remains a private preview. Tell the creator in the message's words.

## Sign in with the creator

```bash
opengame whoami --json
```

Exit 0 means a saved login works. Exit 3 means start one:

```bash
opengame login --json
```

`login --json` prints the approval link and code as a `device_approval` notice, then exits 3 with `login_pending`. Give the creator both. They open the link, sign in with Google or with the code OpenGame emails them, type the code and press Allow access. Sign-in shows no checkbox, so an existing account signs in from any browser, an automated or cloud one included; a new account is easiest to make with Google or the browser they normally use. They approve once; the CLI keeps the login. You cannot approve it for them. When they say they have, finish:

```bash
opengame login --continue --json
```

`--continue` waits up to 10 seconds for the approval.

| Result | What to do |
| --- | --- |
| Exit 0 | Signed in. `data.handle` is the creator's handle. |
| Exit 3, `login_pending` | Not approved yet. Run `login --continue --json` again once the creator has pressed Allow access. |
| Exit 3, `access_denied` | The creator pressed Deny, or the account cannot be used. Read the message to them. |
| `login_expired` or `no_pending_login` | The code ran out. Run `login --json` for a new one. |

## Deploy a private preview

Run these from the game folder.

If the folder has no `opengame.json`, create one. The title is all it needs. A decomp or a mod says so with `--kind` and names the game it is based on:

```bash
opengame init . --title "My game" --json
opengame init . --title "Doom but blue" --kind mod --based-on "Doom" --json
```

Do not ask the creator to write a description or pick a genre. When you know them, pass `--description` (40 characters or more), `--genre` and `--players`; when you do not, leave them out. Every field defaults to Auto: review writes the description and the genre from the game, and the creator accepts or changes them on the deploy's page, where they can also enter an open jam or fest. A title or description you pass comes back tidied for casing and grammar; `opengame publish --keep-words` keeps it as written. Later, set the description with `opengame details --description "..." --json`. If the file already exists, `init` fills in only the fields it leaves blank; edit the file to change the rest.

For a game that already exists on OpenGame, in a new checkout, link the folder first so the deploy does not create a second game:

```bash
opengame games --json
opengame link --game <id> --json
```

Check, ask the creator, then deploy:

```bash
opengame check . --build --json
opengame deploy . --json
```

When the deploy is a new version of a game already on OpenGame, tell its players what changed: draft a short title and notes from your work, show them to the creator with the deploy, and pass them with `--update-title` and `--notes` (or `--notes-file`). Links are refused, and the words are checked before anything uploads. In `--json` mode nobody is asked for notes; add them later with `opengame updates edit`. [Update a live game](https://docs.opengame.io/guides/updating#tell-players-what-changed) has the details.

Major, minor or patch: `--patch` for fixes with no visible change; no flag for an ordinary update (a minor, the answer when unsure); `--major` only for a big new version players should notice. Versions are numbered from 1.0 when published; an unpublished deploy gets none.

`deploy` runs the manifest's build command, checks the output and uploads it, up to 4 GiB zipped. It returns once the upload is in, with exit 0 and `data.done: false`, while the checks run on the server. Keep `.opengame/`: later commands resume and follow the same deploy from it. Use `--no-build` only when the creator says the export is already built and its build cannot run here, never to get past a failing build.

| Field | What it holds |
| --- | --- |
| `data.deploymentUrl` | The deploy's page. Give it to the creator straight away: it shows each check and plays the preview once they pass. |
| `data.state` | `uploading`, `queued`, `checking`, `ready`, `failed` or `expired`. |
| `data.done` | `true` once the server has finished. |
| `data.releaseId` | The release. Keep it: `opengame publish --release` takes it. |
| `data.previewUrl` | The private preview link, once `state` is `ready`. It can be `null` on a ready release the server will not play; the deploy's page says why. |
| `data.gameOrigin` | The origin the published game runs at, such as `https://k3v9q2m7x4ab.opengamesandbox.com`. Give it to the creator when the game talks to their own servers. `null` when the server sent none, or sent one this CLI cannot read. |

To follow the checks, run `status --watch`, which follows the deploy for up to 5 minutes. Set `--timeout <seconds>` for a short tool call; when it runs out the command exits 5 with `checks_pending` and the checks carry on.

```bash
opengame status --watch --timeout 60 --json
```

To block on the outcome in one command, deploy with `--wait`:

```bash
opengame deploy . --wait --json
```

Tell the creator the preview is ready only when a result says `data.state: "ready"` and `data.done: true`. Give them `data.previewUrl` and `data.releaseId`. Play it, or ask them to, before you say the game works.

## Fix findings

Each finding has a `fault`, a `certainty` and a `retry`:

| Finding | What to do |
| --- | --- |
| `fault: game` | Read `evidence`, make the change in `fix`, then run the command in `verify`. |
| `certainty: heuristic` | Check the evidence before you change working code. |
| `fault: platform` | Leave the game as it is. Follow `retry`: `now` runs again, `later` waits `retryAfterSeconds`, `after-fix` and `never` mean waiting will not help, so read `fix`. |
| `fault: unknown` | Nothing to change. The playtest and the automatic review settle it. Report it to the creator. |

A plain `deploy` resumes a saved upload, or starts a fresh one with an `upload_restarted` notice when the saved one can no longer finish. A deploy started with `--idempotency-key` exits 2 instead. Start a fresh one with a new key, or without the flag:

```bash
opengame deploy . \
  --idempotency-key <a new key> --json
```

An account can begin 5 deploys in a rolling day before its first live game, 10 after it and 25 once it is Experienced, so fix what `opengame check` finds before you deploy again. To try a build on another device first, use `opengame deploy --preview`: only the creator can play it, it is not reviewed and it does not count toward those deploys. Run `opengame limits --json` for the upload limits and the allowance left on the account. If the same platform failure repeats, stop and give the creator the command, the error code and the evidence.

## Review and publishing

Review starts automatically once a deploy is ready: it plays the game, then passes it or returns it with findings.

When review passes, a game's first release waits to be published. `opengame status --json` shows `data.review.state: "awaiting_details"`, `data.review.next: "opengame publish"` and the deploy's page in `data.review.url`.

- **The creator asked you to publish it.** Run `opengame publish --json`. It confirms the title, description and genre review wrote, publishes, waits until the game is live and prints the address to share in `data.url`. Change what review wrote with `--description`, `--genre` and the other flags in `opengame publish --help`. Add `--jam` only when they asked to enter an event, as below.
- **They did not ask.** Give them `data.review.url`. Signed in, they check the details, choose any event to enter and publish on that page.

To publish in one step, `opengame deploy --publish --json` stays until review passes, then publishes. Add `--unlisted` only when the creator wants it: anybody with the link can play the game, but no gallery, profile, search or event lists it.

An update to a game that is already live publishes by itself once it passes review. It keeps the live game's details, including the genre when the deploy left it to Auto, and its jam entry. The token that deployed it has to hold `submit`, as the `opengame login` token does. When the creator asked only for a preview of an update to a live game, run `opengame deploy --preview`. Keep the `releaseId` it prints once it is ready. Nothing goes to review until they say so and you run `opengame submit --release <releaseId>`.

`opengame submit` does not confirm a release that is already in review. The server keeps that submission, and the CLI prints a `jam_answers_unused` notice: the jam answers you passed were not used.

The creator chooses whether to enter a jam or fest. `opengame jams <key> --json` shows an event's theme, genres and categories. Show the creator the theme and the category you suggest, and ask. Do not choose for them. When they agree, add `--jam <key> --theme-ok --category <key> --subcategory <key>` to `opengame publish` or `opengame deploy --publish`, and leave out any flag the event does not ask for. If one is missing or is not on the event's list, the game is not published. `opengame jam enter` takes the same flags for a game that is already live or already entered, and `opengame jam withdraw --jam <key> --yes` takes it out.

Game Jam #1 has closed and is being judged. Entered games can still update, and the judges play the version live at the close. All published games go on OpenGame. An account can enter up to 2 games in an event, unless the event sets another number. Leave out `--track`, `--models` and `--sponsor`, which answered Game Jam #1's form: a publish that passes them fails. [Enter a jam](https://docs.opengame.io/guides/jams) has the rules.

Follow the release to the end:

```bash
opengame status --watch --json
```

| `data.review.state` | What to do |
| --- | --- |
| `review`, `playtesting`, `waiting` | Review is running. Watch again. |
| `approved` | Review passed. When `data.review.next` is `opengame publish`, do as for `awaiting_details`; otherwise watch again. |
| `awaiting_details` | Run `opengame publish --json` when the creator asked you to publish. Otherwise give them `data.review.url`, and watch again once they say they have published. |
| `needs_certification` | Give the creator `data.review.url`. Watch again once they say they have done it. |
| `publishing`, `published` | The game is going live. Once it is, `data.submission.live.url` is the address to share. |
| `returned` | Read the findings and run `data.review.next`. Usually that means fix the game and deploy again, and the new deploy is reviewed automatically. A jam entry returned for a fault on our side gets `opengame submit --release <id>` instead: the game needs no change, and the command names any jam answer it still needs. |
| `blocked` | Review refused the game. Give the creator `data.review.message`. |
| `withdrawn` | The creator withdrew this submission. Nothing more happens to it unless they ask you to enter it again. |
| `superseded` | Another submission took its place, and `data.submission.replacedBy` names it. Run `opengame status --json` again to follow that one. |

## What a game may do

OpenGame hosts static browser exports. The build needs `index.html` at the root of its output folder.

At runtime the game may call its own origin, `https://api.opengamesandbox.com`, and any other `https:` or `wss:` host. Each call comes from the player's browser, so that host sees the player's IP address. Keep API keys on the creator's server, never in the bundle: players can read every file in it. The review sandbox has no internet, so the game must draw its first frame without its server.

A game may keep a service worker on the game's address; a takedown removes it and a new version replaces it.

Keep a player's progress with cloud saves: `saves.slot("main")` from `@opengamehq/sdk/saves`, with `load()` before play and `save(state)` as progress happens. It is a data store: OpenGame shows players none of it, so draw what you read back in the game. It writes to the browser first, so it also works where cloud saves aren't available. Use `stats` from the same import for XP, coins and other totals, declared in `opengame.json`, and don't store progress in leaderboards. A private preview starts with empty saves. [Cloud saves](https://docs.opengame.io/guides/saves) and [player stats](https://docs.opengame.io/guides/stats) have the details.

The published game runs at `https://<label>.opengamesandbox.com`, one origin per game, and `opengame deploy` returns it as `data.gameOrigin`. While an experiment runs, players load each version taking part from a `v-` origin instead. If the creator's servers check `Origin` (WebSocket) or send CORS headers (HTTP), they reject the game's requests until that exact origin is on their list, and online play fails with a closed socket, a 401 or 403 on the upgrade, or a CORS error in the console. Tell the creator to add it, and to add a version's `v-` origin before starting an experiment with it. Never suggest allowing `*.opengamesandbox.com`, `null` or any pattern on `opengamesandbox.com`, because other people's games are served there too and could then call the creator's server. A private preview runs on a temporary `p-` origin, not the game's: a private link to keep out of committed config and logs. [Games that talk to your own servers](https://docs.opengame.io/guides/packaging#games-that-talk-to-your-own-servers) has server examples.

A game may not take payments, use crypto, make players create an account or give an email address, show ads, or carry ad pixels or session recording. [Packaging](https://docs.opengame.io/guides/packaging) has every rule and every check.

## Multiplayer

OpenGame runs no game server or rooms. A game in any engine can reach the creator's servers (Colyseus, Nakama, Photon or their own) over `wss:`, WebTransport or `https:`, or links browsers over WebRTC, since a browser has no raw UDP or TCP. Kaigen invites and relays through Kaigen Online, since it doesn't read `og.invite.code` yet.

- **Invites.** Share `og.invite.link(code)`, the game's page on opengame.io with `?join=CODE`, never the game's `opengamesandbox.com` address. After `await og.init()`, a player with `og.invite.code` set opened an invite: join them to that lobby with no menu in between. `link` is `null` outside OpenGame and for a code the page would change, so show the code too.
- **Game servers.** Allow only the game's exact origin. Send a token in a header or the first socket message, not a cookie. The player can change `og.player.id`, so the server sends a one-use nonce, the game answers with `og.player.proof({ nonce })`, and the server checks that with `verifyPlayerProof` (`@opengamehq/sdk/verify`) and decides results.
- **Peer to peer.** Run a signalling server, such as PeerServer for PeerJS, over `wss:` instead of `0.peerjs.com`, check `Origin` in front of it, and prefix peer ids with the game's name. Use STUN plus TURN, with TURN credentials from the creator's server, not the bundle. The next host keeps the lobby id.

[Multiplayer](https://docs.opengame.io/guides/multiplayer) covers engines, servers and testing.

## Engines

OpenGame supports games built with Three.js, Unity, Godot, Unreal Engine, Kaigen and WebAssembly, and static web builds from any JavaScript engine. `opengame check` and the server detect the engine from the build. Any other static browser export uploads as a custom build, under the same file and runtime checks.

Any web framework works once it builds static files: Vite, React, React Three Fiber, webpack, Parcel, Astro, SvelteKit with adapter-static, Nuxt with `nuxt generate`, and Next.js with `output: "export"` in `next.config`, which writes `out/`. `init` reads the framework's config and writes the folder the build fills. A project configured for a server fails with `static_build_required`, which names the setting to change; change that setting instead of passing `--output`. [Web frameworks](https://docs.opengame.io/guides/web-frameworks) has each one.

Run `opengame init . --engine <id>` to record an engine's export folder. `opengame help --json` lists the IDs, and `init` prints the export steps and the guide for the one you choose. The [engine overview](https://docs.opengame.io/engines/overview) links every engine page.

Play the private preview before you tell the creator the game works.
<!-- /generated:procedure -->

## Adding OpenGame to a game

1. `await og.init()` once at startup, and `og.ready()` when the first playable frame is
   drawn. Both are safe to call anywhere, including outside OpenGame.
2. Check `og.capabilities` before showing a feature. Hide sign-in when it lacks
   `identity`.
3. Declare every leaderboard in `opengame.json` next to `index.html`. A board that is
   not declared answers `board_unavailable`.
4. Handle results, do not catch them. Core, events and leaderboards return
   `{ ok: false, error, reason? }` instead of throwing. Show `reason ?? error` or move on.
5. Never put a key, token or account id in a game. The SDK has none to give and needs none.
   To call an API that needs a key, such as an AI model, put the key on your own server
   and have the game call that server.
6. `og.track` takes only the shared property keys. Do not try to send names, emails or ids
   in values; they are dropped.
7. Keep progress with `saves.slot('main')` from `@opengamehq/sdk/saves`: `load()` before the
   first frame, `save(state)` as progress happens. It is a data store, and OpenGame shows players
   none of it: draw what you read back. Check `ok` on `load()`: a failure is not an
   empty save. Raise `version` when the save's shape changes, and give `upgrade`. A `merge` takes
   the higher of two totals, never their sum. Numbers that add up belong in `stats`, declared in
   `opengame.json`.
8. To draw the player's OG, read it with `watchAvatar` from `@opengamehq/sdk/avatar` and
   fall back to the game's default character on null. Never store the recipe, ask the
   player for it or send it to other players. The docs guide "Draw the player's OG" has
   the rest.

## Checking a game locally

- Run `opengame dev .` and open the address it prints. Scores stay in `localStorage`.
  Under any other server, such as Vite's, the SDK has no mock: it resolves with no
  player and no services.
- Saves and stats stay in this browser. `?og-dev-saves=offline|conflict|moved|full` shows what
  the game does in each state. A stat is checked against the `stats` in `opengame.json`.
- Achievements and the radio answer `unavailable` in the mock; check them in a private
  preview (radio) or once published (achievements).
- `?og-dev-player=guest|signed-in|no-handle` sets the pretend player;
  `og.player.requestSignIn()` signs the mock in and fires `onChange`.
- `og.track` validates locally and prints each batch with `console.debug`.

## Changing this package

- `src/index.ts` core, `src/leaderboards.ts`, `src/errors.ts` the error table,
  `src/saves.ts` and `src/stats.ts` the saves entry (`docs/cloud-saves.md` is its contract, and
  `tests/saves-world.mjs` a server that keeps it), `src/bridge.ts` the native FFI marshaller, `src/global/` the script-tag builds,
  `src/avatar.ts` the avatar entry, whose colour tables `build.mjs` reads from
  `packages/ui`'s mascot folder and `packages/shared`. `dist/opengame-global.js` is the
  singleton served at `/_og/sdk.js`; native callers use `OpenGame.bridge` and never copy
  the handshake or implement a second transport. See README for operation arguments.
- Numbers come from `packages/shared/limits.json` through `build.mjs`. Never copy one.
- `npm test` for unit suites.
- Add an error by adding a row to `src/errors.ts`, then `node scripts/error-docs.mjs`. The
  package test fails while the docs are out of date.
- The OpenGame page answers the other side of every bridge message, so a change to a
  message's shape is a change to the platform too. Open an issue before sending one.

## Error catalogue

<!-- errors:start -->
| Code | Where | Retry? | What to do |
| --- | --- | --- | --- |
| `unavailable` | both | no | The page did not offer this capability. Check og.capabilities first; the local mock simulates account, leaderboard and analytics features. |
| `invalid_event` | returned | no | Event names are lowercase letters, digits and underscores, starting with a letter, at most 48 characters, and 1 KB with properties. |
| `rate_limited` | both | yes | Too many calls in the window. Events allow 600 a minute. Wait, then try again. |
| `invalid_board` | returned | no | Use a board key declared in opengame.json: lowercase letters, digits and underscores, starting with a letter. |
| `board_unavailable` | returned | no | This board is not declared in opengame.json, or the published game has no such board. |
| `invalid_score` | returned | no | Scores are finite numbers. |
| `invalid_meta` | returned | no | Score metadata takes only label, mode, level and character as strings, and duration_ms, accuracy and combo as numbers. Keep strings short. |
| `invalid_run` | returned | no | A run's stats are finite numbers keyed by the board's columns, and its tags name one of the board's variants and one of its values. A career board takes no runs; submit to the board it is fed from. The reason names the field or the source board. |
| `invalid_limit` | returned | no | A read limit is a positive integer. Values above the maximum are capped. |
| `invalid_query` | returned | no | Sort by score or a sortable column, filter by the board's variants, and page top() with a whole-number offset. The reason names the part. |
| `invalid_manifest` | returned | no | opengame.json has an invalid leaderboards list. The reason names the board and the field; opengame check says the same. |
| `gesture_required` | returned | yes | Call og.openLink, or a radio control that makes sound (radio from @opengamehq/sdk/radio, or OpenGame.radio), directly from a click or key handler. For a link, then confirm the destination on the OpenGame page. |
| `muted` | returned | yes | The player has silenced this game on OpenGame, or another part of the page has the speakers, so the radio stays quiet. Offer Play again once og.audio.onHostMute reports false. |
| `not_found` | returned | no | No station, genre or song by that id. Use the ids the radio’s stations() and tracks() return. |
| `invalid_request` | returned | no | The API could not read the request. Check the arguments against the README. |
| `invalid_achievement` | returned | no | Use a declared achievement ID with lowercase letters, digits, hyphens or underscores within the shared length limit. |
| `achievement_unavailable` | returned | yes | The achievement service refused the request. Check the published game and retry when it is available. |
| `unavailable_in_preview` | returned | no | Achievements work in a published game only. A preview answers this every time; unlock and list them after publishing. |
| `network` | returned | yes | The request failed before any service answered. Check the connection, then try again. |
| `cancelled` | returned | yes | The call was stopped before it finished: the player chose Keep playing on a link, or the request was given up. Nothing to fix. |
| `timeout` | returned | yes | The page did not answer in time. Try again. |
| `session_changed` | both | yes | The player signed in, out or switched account. Read the player again. |
| `disposed` | both | no | og.dispose() was called on this client. |
| `invalid_response` | both | yes | A service answered with something the SDK does not accept. Try again, and report it if it repeats. |
| `invalid_slot` | returned | no | A slot name is up to 64 lowercase letters, digits, hyphens and underscores, and does not begin with og-. A version is a whole number from 1. |
| `invalid_save` | returned | no | Save a JSON value, a Uint8Array or an ArrayBuffer with something in it. Nothing was kept. Use clear() to empty a slot. |
| `newer_format` | returned | no | The save was made by a newer version of the game than this one, so it is not loaded and nothing replaces it. Raise the slot's version when the shape of the save changes, and ask the player to load the page again. |
| `upgrade_failed` | returned | no | The slot's upgrade() threw, so the save is left as it was and nothing replaces it. The reason has the message. Fix upgrade() and publish again. |
| `too_large` | returned | no | The save is over the size limit. It is kept in this browser and not on OpenGame. |
| `quota` | returned | no | The player has no room left for this game's saves. It is kept in this browser and not on OpenGame. Use fewer slots, or clear() the ones not needed. |
| `slots_full` | returned | no | The player has as many slots as one game may use. It is kept in this browser and not on OpenGame. |
| `moved` | returned | no | The player is playing this slot in another tab or on another device, so this page stopped sending. It goes on from the newest save when they come back to it, or when you call load(). |
| `not_loaded` | returned | no | This player already has a save in this slot and the game has not loaded it, so nothing was replaced. Call load() before save(). |
| `save_deleted` | returned | no | This save was deleted for good while the game was running, with the player's account or because they asked. Nothing is kept. |
| `storage_unavailable` | returned | yes | This browser would not store the save, because its storage is blocked or full, and OpenGame does not have it either. It is in memory until the page closes. |
| `invalid_stat` | returned | no | Use a stat declared in opengame.json, with the call that matches its op, and a finite number. The reason names the stat. |
| `server_only` | returned | no | This stat is declared with by: "server", so only the game's own server may change it. |
| `busy` | returned | yes | Too many requests are waiting on the page. Let one finish first. |
<!-- errors:end -->
