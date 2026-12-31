# @opengamehq/cli

Deploy browser games to [OpenGame](https://opengame.io) from your terminal. The `opengame`
command checks a game folder, uploads it and gives you a private preview to play.

## Install

<!-- install:cli -->
```bash
npm i -g @opengamehq/cli
opengame setup
```
<!-- /install -->

It needs Node.js 18.17 or later. `opengame --version` prints the version you have.

## Sign in

```bash
opengame login
```

Your browser opens on opengame.io. Sign in with Google or an emailed code and press
Allow access. The CLI keeps the token in the macOS Keychain, and elsewhere in a private
file under `~/.config/opengame`. In CI, pass a token through `OPENGAME_TOKEN` or
`--token-stdin`, never as a command argument.

## Deploy a game

Run these from the folder that holds your game's `index.html`, or its source when the
build writes one.

```bash
opengame init .
opengame check .
opengame deploy .
```

`init` writes `opengame.json`, the manifest with your game's title and build. It asks
you one thing, the game's name, and leaves every other field on Auto: review writes the
description and chooses the genre from the game, and you accept or change them on the
deployment page. Your agent can set the title, tagline and description with
`opengame details`. `check` runs the same checks the upload will, on your machine.
`deploy` builds, checks and uploads a release, then prints its deployment page:

```
Uploaded. The checks run on our side, so you can close this terminal.
Your upload is queued for checks.
Watch them, and play the preview once it is ready, at https://opengame.io/settings/deployments/<id>
Or follow them here with opengame status --watch.
```

The private preview plays on that page once the checks pass, and the release goes to
review by itself. Add `--wait` to stay in the terminal until the checks finish.

When review passes, publish the game on that page, where you also enter the jam, or with
`opengame publish`. `opengame deploy --publish` deploys, waits for review and publishes in
one command. An update of a game that is already live publishes by itself once it passes
review.

## Scripts and agents

Every command takes `--json` and prints one result object. For `deploy`:

```json
{
  "type": "result",
  "command": "deploy",
  "ok": true,
  "data": { "operationId": "<id>", "done": false, "deploymentUrl": "https://opengame.io/settings/deployments/<id>" },
  "url": "https://opengame.io/settings/deployments/<id>",
  "next": "opengame status --watch",
  "findings": [],
  "notices": []
}
```

A failure prints `"type": "error"` with `ok: false`, a `code` such as `not_launched`, a
`message` and the process exits with a non-zero code. `opengame help --json`
lists every command, flag and exit code. `--jsonl` streams progress events.

`opengame setup` installs the OpenGame skills for Claude Code, Codex, Cursor and OpenCode
in your home folder, so a coding agent can do all of the above for you, and the CLI keeps
them current as it updates. `opengame setup --no-skills` turns that off.
`opengame skills add .` installs them into one project instead, to commit with it.

## What the CLI sends

Every API request includes the CLI's version, `x-opengame-client: cli` and the name of the
command, such as `deploy`. Never an argument, a path, a game or a flag's value. OpenGame
counts requests per token, version and command per day, to learn which commands people
use. `init`, `check`, `dev`, `vendor`, `setup`, `skills` and `token` run on your machine and
send no command name. `gui` reads the Game UI Database at gui.opengame.io, a separate host
that takes no token, and sends the OpenGame API nothing, except `gui library`, which reads
your saved library from the OpenGame API with your token. Each picture or gameplay clip it
downloads is asked for with `?via=cli`, so that host can count downloads made through the CLI.
`characters` reads the Game Character Database at characters.opengame.io in the same way.

## Commands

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

`opengame <command> --help` prints that command's flags and examples.

## Documentation

The full guide, the API reference and the limits are at
[docs.opengame.io](https://docs.opengame.io).

## License

Apache-2.0
