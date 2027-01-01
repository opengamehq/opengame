# OpenGame CLI: guidance for agents

How a coding agent deploys a creator's game with the `opengame` command. The command and exit code tables at the end are the CLI's own help; `opengame help --json` has every flag.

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

## Where it runs

`dev`, `vendor`, `check --vendor`, `deploy --vendor` and Unity asset uploads need Python 3 on macOS or Linux: they read files with a small Python helper that opens each one relative to a held directory, so a symlink swapped into the path mid-read cannot send it outside the project. The CLI looks for Python 3 at `/usr/bin/python3`, `/opt/homebrew/bin/python3`, `/usr/local/bin/python3` and `/bin/python3`, never through `PATH`; without one those commands stop with `filesystem_unsupported` before reading anything, and the fix is to install Python 3 from python.org or Homebrew. Plain `check` and `deploy` use the same helper when Python is found and otherwise read with a Node fallback, after a `node_reader_fallback` notice; they work either way.

## Commands and exit codes

<!-- generated:commands -->
| Command | What it does |
| --- | --- |
| `opengame init [dir] [options]` | Create opengame.json for an existing game. Every field defaults to Auto. Leave a field out, blank or "auto" and review writes it from your game; you accept or change it on the deploy's page, or with opengame publish. A person at a terminal is asked the game's name and nothing else, and Enter takes Auto. When opengame.json is already there, fill in the fields it leaves blank and keep the rest. |
| `opengame check [dir] [options]` | Find local build and asset problems before uploading. |
| `opengame dev [dir] [options]` | Serve a local export with game-runtime headers. Under a contract that adds the SDK, pages also get the host runtime and SDK, as they do when hosted. If the contract supports opting out, sdk.inject: false leaves out the SDK. |
| `opengame login [options]` | Sign in through your browser. |
| `opengame deploy [dir] [options]` | Build, check and upload a release, then return with the address of its deployment page, where the checks run and the private preview plays once they pass. Add --wait to stay until they finish. Once the preview is ready, the achievements opengame.json declares are saved by deploy --wait or by the next opengame status in this folder. Removing an achievement from opengame.json does not switch it off. To retire one, run opengame achievements retire <id> and take it out of opengame.json too, since a deploy that still declares it turns it back on. Unlocks are never deleted. |
| `opengame status [dir] [options]` | Show the most recent deploy for this folder, with its findings. Finishes saving its declared achievements if the deploy could not. Removing an achievement from opengame.json does not switch it off. To retire one, run opengame achievements retire <id> and take it out of opengame.json too, since a deploy that still declares it turns it back on. Unlocks are never deleted. |
| `opengame deployments [dir] [options]` | List the linked game's deploys, newest first: status, when, size, who started each one, why any stopped, and each one's page or preview. |
| `opengame open [dir] [options]` | Open the linked game's private page in your browser. |
| `opengame publish [dir] [options]` | Publish the linked game's release that passed review, as Confirm and publish does on its deploy's page, then follow it until it is live and print the address to share. Each detail left out is what that page would have sent: the game's words and genre, and review's choice for anything the deploy left to Auto. An update of a game that is already live publishes with no command once it passes review, so this is for a first publish, or a release that waits for a detail only you can give. Needs a token with submit; opengame login has it. |
| `opengame submit [dir] [options]` | Send one release to review that was not sent by itself. A deploy goes to review by itself once it is ready, and the jam is entered on its deploy's page, so this is only for a build that was not sent: a QA game (--qa), a build deployed before reviews started by themselves, or one whose deploy token could not replace a jam entry. A release already in review keeps its submission, and jam answers given here are not used. A person who names no jam answer is given the deploy's page, and nothing is sent. |
| `opengame jams [key] [options]` | List jams and fests, open ones first. With a key, show one: its theme, genres, categories and how to enter. |
| `opengame jam <enter\|withdraw\|reenter\|sponsors\|track> [genre] [options]` | enter --jam <key> puts the linked live game in that jam or fest, or changes its category; withdraw --jam <key> takes it out, and it stays live. Without --jam, withdraw and reenter are for its Game Jam #1 entry; unpublish a live one first. sponsors sets the standing entry's sponsor tracks. track <genre> moves the standing entry to another genre track, and the game to that genre, until the jam closes. Needs a token with submit; opengame login has it. |
| `opengame releases [dir] [options]` | List the linked game's releases, newest first, as the Releases tab on its page does: which one is live, which were live before, which are drafts and which were cleaned up, and which can be made live again. |
| `opengame rollback <release> [options]` | Make a release that was live before live again, as Make live again does on the game's page. The game must be live, and the release must still have its files. Players get it from their next load. Run again on the live release to rewrite its address after a failed one. Needs a token with read or deploy, and submit; opengame login has all three. |
| `opengame listing [public\|unlisted] [options]` | Print who can find the linked game, or change it, as Visibility on its Details tab does. public: on the gallery, your profile and jam lists, and in search. unlisted: anybody with the link can play it, and its plays and visits count as usual, but it is on none of those lists. A game is private until it is published, and opengame unpublish makes a live one private; the choice is kept for when it is live. Refused for a game entered in a jam. Printing needs a token with read or deploy, and changing needs submit; opengame login has them. |
| `opengame unpublish [dir] [options]` | Take the linked game off the gallery and stop serving it, as Unpublish does on Your games. Your build, uploads and review record are kept, and opengame restore puts it back. Needs a token with read or deploy, and submit; opengame login has all three. |
| `opengame restore [dir] [options]` | Put a game you unpublished back on the gallery, serving the version it was on, as Put it back does on Your games. Refused for a game we took down, one with an open report or a hold, and one under a copyright notice. Needs a token with read or deploy, and submit; opengame login has all three. |
| `opengame delete [dir] [options]` | Delete the linked game in one step, as its page does: it is unpublished and its jam entry withdrawn, freeing the slot. It can't be undone. You type its title to confirm. Refused under a legal hold or in a jam being scored. Only the opengame login token can do this, not a token made in settings. |
| `opengame details [dir] [options]` | Print the linked game's title, tagline, description, genre, the models it says it was made with and its banner style, as the website shows them, or change any of them, as the Details tab on its page does. A field you leave out stays as it is. On a published game players see the change at once. Printing needs a token with read or deploy, and saving needs submit too; opengame login has all three. |
| `opengame updates <list\|show\|edit\|post\|delete> [args] [options]` | The linked game's Updates tab: list, show, edit, post or delete entries, by release (1.2) or id. |
| `opengame related [add\|remove\|set\|clear] [game...] [options]` | The linked game's related games, each shown on the other's page: list them, or add, remove, set or clear them, up to 8, by slug, public id or address. --sync applies related from opengame.json. Changing them needs submit. |
| `opengame collaborators [list\|add\|role\|remove\|leave] [@handle] [role] [options]` | The people the linked game is made with, each credited on its page: list them, invite somebody by handle, change what they may do, take them off, or leave a game you are on. read-only sees its analytics and links; editor also edits the tagline, the description and updates; admin also ships new versions and edits the rest of its page. Nobody is on it until they accept. Changing them needs submit. |
| `opengame invitations [accept\|decline] [game] [options]` | The games you have been invited to work on, and your answer. Until you accept, you are not credited on a game and have no access to it. Answering needs a token with submit that is not pinned to a game; opengame login has it. |
| `opengame achievements [retire <id>] [options]` | List the linked game's achievements, active and retired, or retire one. Players keep what they unlocked, and the game can no longer award a retired one. Retiring needs a token with deploy and submit; opengame login has them. |
| `opengame games [options]` | List your games and their latest deploy. |
| `opengame link [dir] [options]` | Connect this folder to an existing game. |
| `opengame pull [dir] [options]` | Bring website metadata into this folder. |
| `opengame stats [game\|dir] [options]` | Read analytics for a game you own, or this folder's linked game, for one complete ISO week, Monday to Sunday in UTC, without your own plays. Average playtime is total playtime divided by distinct players in the week. |
| `opengame saves [players\|show\|open\|restore\|restore-all\|export] [args] [options]` | What the linked game has stored for its players. With no action, print whether cloud saves are on, the totals, the stats and the versions you can go back to before. players lists who has saves, show <player> lists one player's, open <player> <slot> shows one, restore <player> <slot> brings back an earlier one, restore-all returns everybody to before a version, and export writes them all to a file. A player is a handle or the player ID your game shows. open, restore and restore-all need --reason, which OpenGame keeps with your name and the date. Reading needs a token with read; the rest but players and show also need submit. opengame login has both. |
| `opengame media <spec\|check\|add\|add-recording\|list\|order\|edit\|rm\|sync> [args] [options]` | The linked game's page: its gallery of up to 4 videos and 10 images, each checked automatically before players see it. spec prints the rules. check measures files on this machine, as the server will, without uploading them. add uploads one image or video and, with --wait, follows the check: exit 0 when it is live, 3 when it is refused (with the code, the message and the fix), 75 when the check has not finished as the wait times out. add-recording features a recording you made of the game, and lists them when you name none. list, order, edit and rm change what is there. sync applies the page block in opengame.json, matching files by SHA-256 so each file is uploaded only once. Needs a token with media or deploy; opengame login has both. |
| `opengame banner <set <file>\|style <directed\|classic\|own>> [options]` | The linked game's banner. set uploads key art you made, checked automatically; your house banner remains until yours passes, and then the banner style is Your own. style chooses which banner the page shows: directed or classic, made by OpenGame, or own once yours is live. Needs a token with media or deploy; opengame login has both. |
| `opengame share-image <set <file>\|reset> [options]` | The picture links to the linked game unfurl to in X, Discord and iMessage: 1200×630 only, checked automatically. Without one, the card is built from the banner. set uploads one; reset returns to the built card. Needs a token with media or deploy; opengame login has both. |
| `opengame gui <search\|sets\|set\|types\|videos\|get\|library> [args] [options]` | Search and download the OpenGame Game UI Database: game interface screens in complete sets (title screens, HUDs, menus, inventories, maps, settings), each 1920×1080, every set with a six-second gameplay clip, free to use except reselling the files themselves. search finds screens, sets finds sets, set lists one set, videos lists clips, types lists filter values, get saves screens (.webp) and clips (.mp4) without writing over a file, and library lists what you saved on opengame.io/gui after opengame login, the one action that signs in. |
| `opengame characters <search\|show\|get\|animations\|types\|library> [args] [options]` | Search and download the OpenGame Game Character Database: OpenGame's own original 3D characters, rigged GLB models free to use in your own games, not to redistribute. show prints one, get saves its model and pictures without writing over a file, animations lists the moves that play on any of them, and types lists filter values. library lists what you saved on opengame.io/gcd after opengame login, the one action that signs in. |
| `opengame whoami [options]` | Show the account and permissions for this token. |
| `opengame handle <name> [options]` | Rename your handle, as Settings does. Your old handle becomes free for anyone to claim, your games keep their /g links, and your profile address changes. Renames are limited per day. Only the opengame login token can do this, not a token made in settings. |
| `opengame token create\|list\|revoke [options]` | Create, list or revoke tokens in your browser. |
| `opengame logout [options]` | Revoke this device's token and remove it locally. |
| `opengame limits [options]` | Show bundle limits and your remaining account allowance. |
| `opengame vendor [dir] [options]` | Create a separate export with dependencies downloaded at their exact versions, rewritten and hashed. |
| `opengame setup [options]` | Install the OpenGame skills for your coding agents and keep them updated with the CLI. Other commands also do it on first run and after an update. |
| `opengame skills add\|list [dir] [options]` | Install the OpenGame skills into one project, to commit them with it. |
| `opengame upgrade [options]` | Install the current CLI, or print the line that does. |
| `opengame version [options]` | Print the CLI version. |

| Exit | Name | Meaning |
| --- | --- | --- |
| 0 | `ok` | Done. With done:false in the result, the deploy is still running on our side: open data.url to watch it, or follow it with opengame status --watch. |
| 1 | `check` | The game needs a change. Read the finding events, or the error's finding and message when there are none, fix it, then run the finding's verify command. |
| 2 | `input` | The command needs input: a flag, a choice or a different command. The message names it. With retry never, running the same command again cannot help. |
| 3 | `auth` | Sign in, or use a token with the right scope. Run the error's next command when it has one. With retry never, signing in again will not help: the account itself has no access. From opengame media, banner or share-image with --wait, 3 with a code starting review. means the review turned down the file instead: show message and do what fix says. |
| 4 | `rateLimited` | An allowance is used. Wait retryAfterSeconds when the error has it, then run the same command. |
| 5 | `server` | Our side or the network, and the game is fine. Run the error's next command when it has one. With retry after-fix or never, waiting will not help; read the message. Otherwise wait (retryAfterSeconds when given) and run the same command. |
| 6 | `upgrade` | This CLI is too old. Run opengame upgrade. |
| 7 | `notLaunched` | OpenGame refused this caller as not open to creators, so nothing ran. Every signed-in account may use it: sign in (next is opengame login) and run the command again. Nothing about the game is wrong. |
| 75 | `stillChecking` | From opengame media, banner or share-image with --wait: the wait timed out before the check finished. The check continues; run opengame media list later to see the result. |
<!-- /generated:commands -->
