# opengame-deploy changelog

## 1.1.36

A private preview is sent to review with `opengame submit --release <releaseId>`. (1 Jan 2027)

## 1.1.35

Deploys a day depend on the account: 5, 10 with a live game, 25 once Experienced. `opengame deploy --preview` uploads a private preview that uses none of them. (1 Jan 2027)

## 1.1.34

Progress is kept with cloud saves and stats, with `stats` declared in `opengame.json`; until they are open for a game, saves stay in the browser. (29 Dec 2026)

## 1.1.33

The CLI enters a jam or fest: `--jam` with `--theme-ok`, `--category` and `--subcategory` on `opengame publish` and `opengame deploy --publish`, and `opengame jam enter` for a game that is already live, once the creator has agreed. (28 Dec 2026)

## 1.1.32

A game server checks who is playing with a signed player proof instead of trusting the ID the game sends. (23 Dec 2026)

## 1.1.31

`controls` takes `touch`, for a game that plays on a phone or a tablet with its own on-screen controls, and `requires.orientation` (`landscape`, `portrait` or `any`) says which way up a phone holds it. (21 Dec 2026)

## 1.1.30

Game Jam #1 has closed: publishing from the CLI enters no jam or fest, the creator enters one under Where it goes or on the game's Events tab, and `--unlisted` is for when the creator asks. (21 Dec 2026)

## 1.1.29

Updated the documented published game origin domain to `opengamesandbox.com`. (19 Dec 2026)

## 1.1.28

A new build of a game entered in a jam publishes after the jam closes, like any other update. (15 Dec 2026)

## 1.1.27

opengame.json takes `related`: the person's other games to show on this one's page, linked by a new game's first deploy, never with a build. (8 Dec 2026)

## 1.1.26

A version deployed without notes gets them later with `opengame updates edit`, and `opengame updates` keeps the rest of the Updates tab. Needs CLI 0.13.19. (11 Dec 2026)

## 1.1.25

A deploy that is never published gets no number, a game's first published release is 1.0, and a deploy that names no kind is a minor. Choose `--patch` for fixes, nothing for an ordinary update, and `--major` only for a big new version players should notice. Needs CLI 0.13.19. (11 Dec 2026)

## 1.1.24

Keep the CLI current when a `cli_update_available` notice says a newer one is out, and say a release goes live only when the result says so: `data.noReview` or `release_not_reviewed` means it stays a private preview. (11 Dec 2026)

## 1.1.23

Saves: keep progress in `localStorage` or IndexedDB under a fixed key so it carries over to each new version, and test it on the published game, since a private preview starts empty. (11 Dec 2026)

## 1.1.22

Signing the creator in to approve `opengame login` takes Google or the code OpenGame emails. Sign-in shows no checkbox any more, so an existing account signs in from any browser, an automated or cloud one included; a new account is easiest to make with Google or a normal browser. (11 Dec 2026)

## 1.1.21

`large-game-v1` holds up to 6 GiB in 4,608 files, 12,000 with the boot files: what its check can finish in one deploy. (7 Dec 2026)

## 1.1.20

A new version of a game already on OpenGame says what changed on its Updates tab: draft a title and notes, show them with the deploy, and pass `--update-title` and `--notes`, with `--minor` or `--patch` for its number. Needs CLI 0.13.15. (7 Dec 2026)

## 1.1.19

`large-game-v1` holds up to 10 GiB in 30,000 files. (4 Dec 2026)

## 1.1.18

`large-game-v1` takes a game from any engine, Kaigen included with its licence stamp, and up to 51,200 files. (4 Dec 2026)

## 1.1.17

A game's description may be up to 1,000 characters, from 500. (2 Dec 2026)

## 1.1.16

OpenGame is open: the opening no longer describes a pre-launch refusal, and exit 7 says only to sign in and run the command again. (19 Nov 2026)

## 1.1.15

Multiplayer: Kaigen invites and relays through Kaigen Online, since it doesn't read `og.invite.code` yet. (18 Nov 2026)

## 1.1.14

Stop and ask the creator before every `opengame deploy` or `opengame publish`: show them the game and its title, for a jam entry the track and models you suggest, and wait for a clear yes. A deploy can use one of their jam entries, and an update to a live game publishes by itself. (18 Nov 2026)

## 1.1.13

A game may keep a service worker on its own address: a takedown removes it and a new version replaces it, from the docs' agent guide. Multiplayer works from any engine: a game reaches servers the creator runs, such as Colyseus, Nakama, Photon or their own, over `wss:`, WebTransport or `https:`, or connects players over WebRTC, and PeerJS is one way among several. A creator's server cannot verify `og.player.id`, so it issues its own token. (18 Nov 2026)

## 1.1.12

`opengame.json` takes `players`: `"single"`, or private lobbies or online with the fewest and the most players, set with `opengame init --players` and `opengame publish --players`, and Auto when left out. (17 Nov 2026)

## 1.1.11

Names Unreal Engine among the engines OpenGame hosts, from the docs' agent guide. (17 Nov 2026)

## 1.1.10

Any web framework that builds static files deploys: Vite, React, React Three Fiber, webpack, Parcel, Astro, SvelteKit with adapter-static, Nuxt with `nuxt generate`, and Next.js with `output: "export"`. A project set to build a server stops with `static_build_required` and the setting to change. (17 Nov 2026)

## 1.1.9

`opengame.json` takes `auto` for the title, tagline, description, genre and controls, which review writes. The JSON reference tells `--json` (one object) from `--jsonl` (one event a line), lists the stages the CLI emits, and shows `platform-engine` as a notice. The procedure says what each review state means, `approved`, `blocked`, `withdrawn` and `superseded` included, and keeps `releaseId` for `opengame publish --release`. (17 Nov 2026)

## 1.1.8

Install runs `opengame setup` after the CLI, which gives every agent on the machine the OpenGame skills and keeps them current. `opengame skills add .` stays for a project that commits its skills.

## 1.1.7

An agent publishes with `opengame publish` or `opengame deploy --publish` when the creator asks, and otherwise gives them the deploy's page. An update of a live game publishes by itself, keeping its details and jam entry (16 Nov 2026).

## 1.1.6

The creator no longer certifies anything on the deploy's page: entering the jam is the track and the models, then publish (16 Nov 2026).

## 1.1.5

A multiplayer section: invite links through `og.invite.link`, PeerJS on the creator's own servers with TURN, and game servers over `wss:` with an exact `Origin` check and a token rather than a cookie.

## 1.1.4

The procedure now says review starts by itself once a deploy is ready, and the creator confirms the details on the deploy's page; init's fields default to Auto. OpenGame no longer scans builds for malware or keys, moderates images or reviews text: the packaging reference says to keep keys on the creator's server and rotate any that shipped, lists the native programs a build is refused for, and drops the malware scan and the checks a person used to decide from its table. The JSON reference lists exit code 7 (`not_launched`) and shows the engine finding as the CLI prints it now.

## 1.1.3

Says that `opengame skills add .` installs a starting set, how to add one more skill, and that `--skill opengame-all-in-one` installs every skill as one.

## 1.1.2

Any signed-in account can use the CLI, the creator API, uploads and jam entries before launch, so a `not_launched` answer means the request came with no account: sign in (`opengame login`) and run it again rather than waiting for 18 November.

## 1.1.1

A build can be 4 GiB zipped, 5 GiB unpacked and 25,000 files, from 1 GiB, 1.5 GiB and 10,000 files. The manifest and packaging references now say a game may declare 25 leaderboards, as 1.1.0 did, where they still said 10. OpenGame opens on 18 November 2026, the jam's kickoff, not 17 November: the site no longer opens a day before the rest.

## 1.1.0

Do not ask the creator for a description or a genre before deploying. init writes a placeholder description and a provisional genre when the game says neither, the deploy's page asks for both, and `opengame details --description` sets the description once the game exists.

A game may declare up to 25 leaderboards.

## 1.0.9

The site opens on one day and the CLI, uploads and the creator API on the next, the jam's kickoff. Until then an account outside the team is told that day, read from the launch clock.

## 1.0.8

`opengame deploy` returns the origin the published game runs at as `data.gameOrigin`, such as `https://k3v9q2m7x4ab.opengame.gg`. When the creator's own servers check `Origin` or send CORS headers, the agent tells them to allow that exact origin, never `null` or a pattern on `opengame.gg`, to add a version's `v-` origin before an experiment, and to send a token rather than rely on a cookie. A private preview runs on a temporary origin of its own. That address is a private link, so the agent keeps it out of committed config and logs.

## 1.0.7

`opengame.json` no longer takes a `cover`. OpenGame makes the cover, banner and share image after review approves the game, so leave the field out; a file that still names one passes `check`, and the CLI does not upload it.

A build can be 1 GiB zipped and 1.5 GiB unpacked, from 500 MiB and 1 GiB. The CLI sends an archive that large in parts and resumes it where it stopped. The packaging notes and the submit step no longer say a reviewer plays or publishes every game.

## 1.0.6

Until the CLI is on npm, the install step tells the agent to stop when `opengame` is missing and send the creator to team@opengame.io for a copy, rather than writing in itself.

## 1.0.5

Names the day OpenGame opens and the day jam entries open, read from the launch clock. The install step says to write to team@opengame.io for the CLI while it is not on npm.

## 1.0.4

Before the packages are on npm, the install step says to ask the OpenGame team for the CLI, and copy that only fits a real npm install waits until then.

## 1.0.3

The note about launch no longer prints a date, which lives only in the launch clock, and names every command that answers before launch. The install step follows the docs: it names no npm command until the packages are published.

## 1.0.2

The manifest reference lists only the fields a release uses, and the packaging notes name achievements among what the page provides. The note that OpenGame is not open yet is back at the top.

## 1.0.1

Use the public npm CLI installation and API origin instructions.

## 1.0.0

First public release, in the opengamehq/opengame repository and the OpenGame CLI.
