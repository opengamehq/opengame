# Changelog

## 1.12.10

- `opengame-sdk` 1.0.24 — Covers cloud saves and stats, and what happens until they are open for a game.
- `opengame-deploy` 1.1.34 — Declares `stats` in `opengame.json`.
- `opengame-cli` 1.9.12 — Covers `opengame saves`.
- `opengame-api` 1.0.11 — Covers the saves routes.
- `opengame-all-in-one` 1.0.56 — Includes the four above.

## 1.12.9

- `opengame-jam` 1.2.3 — Says an event refuses a game uploaded before it opened.
- `opengame-all-in-one` 1.0.54 — Includes the one above.

## 1.12.8

- `opengame-cli` 1.9.10 — Changes a live game's genre with `opengame details --genre`.
- `opengame-jam` 1.2.2 — Points a wrong genre on a live game at that command.
- `opengame-all-in-one` 1.0.53 — Includes the two above.

## 1.12.7

- `opengame-jam` 1.2.1 — Written for any open jam or fest, now that Game Jam #1 has closed.
- `opengame-deploy` 1.1.33 — Enters a jam or fest with `--jam` and the answers it asks for.
- `opengame-cli` 1.9.9 — Names the event flags and `opengame jam enter`.
- `opengame-all-in-one` 1.0.52 — Includes the three above.

## 1.12.6

- `opengame-sdk` 1.0.23 — Reads `ok` on a player proof before sending its token.
- `opengame-all-in-one` 1.0.49 — Includes SDK 1.0.23.

## 1.12.5

- `opengame-sdk` 1.0.22 — Covers player proofs in embeds and private previews.
- `opengame-all-in-one` 1.0.48 — Includes SDK 1.0.22.

## 1.12.4

- `opengame-sdk` 1.0.21 — Covers `og.player.proof()` and `verifyPlayerProof`, so a game's own server knows who is playing.
- `opengame-deploy` 1.1.32 — Tells a game server to check a signed player proof instead of trusting the ID the game sends.
- `opengame-all-in-one` 1.0.47 — Includes SDK 1.0.21 and Deploy 1.1.32.

## 1.12.3

- `opengame-deploy` 1.1.31 — Covers mobile support in `opengame.json` (`touch` in `controls`, `requires.orientation`), deploying to a new event after Game Jam #1's close, and the opengamesandbox.com game domain.
- `opengame-mobile` 1.1.1 — Covers how a touch game runs on OpenGame, with the rotate prompt and menu corner the page provides.
- `opengame-all-in-one` 1.0.46 — Includes Deploy 1.1.31 and Mobile 1.1.1.

## 1.12.2

- `opengame-lo-fi-3d-realism` 1.0.3 — Adds a mouse input helper for simultaneous buttons, automatic startup and a route and portrait check at play distance.
- `opengame-retro-pc-realism` 1.0.2 — Adds independent mouse button transitions and checks for navigable scenery, signal direction and radio sound.
- `opengame-retro-cel-shaded` 1.0.1 — Adds footprint and travelling crest helpers, an orbit test for solid scenery and guidance for multi-stage journeys.
- `opengame-all-in-one` 1.0.42 — Includes Lo-fi 3D realism 1.0.3, Retro PC realism 1.0.2 and Retro cel shading 1.0.1.

## 1.12.1

- `opengame-lo-fi-3d-realism` 1.0.2 draws the outer wall of each pipe and lights it from the outside.
- `opengame-all-in-one` 1.0.41 includes the fix.

## 1.12.0

- `opengame-lo-fi-3d-realism` 1.0.1 covers late 1990s console graphics, from
  weathered streets and characters to a dithered picture.
- `opengame-retro-pc-realism` 1.0.1 covers early 2000s PC scenes, moving
  platforms and objects you can pick up in first person.
- `opengame-retro-cel-shaded` 1.0.0 covers expressive faces, ink outlines,
  stepped shadows and animated coastal scenes.
- Each workshop includes a curved CRT effect for the game and HUD, with
  matching pointer coordinates.
- Find each workshop through `opengame-router` 1.0.15 or install them together
  with `opengame-all-in-one` 1.0.40.

## 1.11.0

- `opengame-low-poly-realism-style` 1.1.0 adds a workshop on modelling people
  and checking their movement up close. Its Three.js helpers include four
  editable characters, matching first-person arms and a camera that switches
  between first-person and over-the-shoulder views. You can fit an arcade
  prop to the character's hands and change its enamel, trim and lights.
- `opengame-all-in-one` 1.0.38 includes the workshop and helpers.

## 1.10.0

- Adds `opengame-retro-3d-stylized` 1.0.0. The skill covers a colorful low-poly world,
  motion, a pixel HUD and CRT presentation in any engine. It includes a screen shader,
  pointer mapping and a tool to measure changes between frames.
- `opengame-router` 1.0.14 routes this style and `opengame-all-in-one` 1.0.37 carries it.

## 1.9.1

- `opengame-low-poly-realism-style` 1.0.1 adds a guide to matching reference
  shots and a frame comparison tool. It reads binary PPM directly and can use
  ffmpeg for other formats. `opengame-all-in-one` 1.0.36 includes both.

## 1.9.0

- `opengame-low-poly-realism-style` 1.0.0 helps build low-poly games with faceted shapes,
  believable lighting and materials. It includes three.js helpers and a verification tool.
- `opengame-router` 1.0.13 points to the new skill. `opengame-all-in-one` 1.0.35
  carries both and lists low-poly realism in its table of tasks.
- `opengame-cli` 1.9.8, `opengame-deploy` 1.1.27 and `opengame-sdk` 1.0.20 cover
  related games in the CLI, opengame.json and the SDK. `opengame-all-in-one` 1.0.34 carries them.

## 1.8.4

- `opengame-cli` 1.9.6 and 1.9.7: read `notices`, where `cli_update_available` names a newer CLI
  and the command that installs it; a deploy's `data.noReview` or `publish`'s
  `release_not_reviewed` means the release stays a private preview; and `opengame updates` keeps
  a game's Updates tab from the terminal (CLI 0.13.19).
- `opengame-deploy` 1.1.22 to 1.1.26: approving `opengame login` takes Google or the code
  OpenGame emails, from any browser; saves live in `localStorage` or IndexedDB under one fixed
  key and are checked on the published game; say a release goes live only when the result does;
  versions are minor unless `--major` or `--patch`, and a game's first published release is 1.0;
  notes for an earlier version are added with `opengame updates edit` (CLI 0.13.19).
- `opengame-sdk` 1.0.19: saves carry over to each new version under one fixed key, and a private
  preview starts empty.
- `opengame-all-in-one` 1.0.29 to 1.0.33 carry them.

## 1.8.3

- `opengame-deploy` 1.1.20: a new version of a game already on OpenGame says what changed, with
  `--update-title`, `--notes` or `--notes-file`, and `--minor` or `--patch` for its number (CLI
  0.13.15). `opengame-all-in-one` 1.0.27 carries it.
- `opengame-sdk` 1.0.17 and 1.0.18: a sign-in from the game finishes in the running game, and
  the game shows "Signing you in" while the account is handed over. `opengame-all-in-one`
  1.0.25 and 1.0.26 carry them.

## 1.8.2

- `opengame-jam` 1.1.6 and `opengame-cli` 1.9.5: a game already in the jam joins or leaves
  sponsor tracks with `opengame jam sponsors` (CLI 0.13.14), with no new release.
  `opengame-all-in-one` 1.0.21 carries them.

## 1.8.1

- `opengame-jam` 1.1.5: Meshy's track asks for a link to the person's post on X about the game.
  Ask for it and pass it with `--sponsor-post meshy=<link>`; an entry already in the track adds
  it on the entries page. `opengame-all-in-one` 1.0.20 carries it.

## 1.8.0

- `opengame-brush-stroke-shader-style` 1.0.2 is new: making a game look and play as if it were
  painted by hand, built into the game and not laid over its frame. A colour scheme per level,
  roles that keep the player, enemies and pickups readable, strokes that stay on surfaces,
  stepped values with coloured shade, an ink line, halftone, bare paper, a lettered HUD and
  drawn feedback. The stroke pass ships as helpers for three.js; the plan for other engines is
  a porting plan, tested in one engine of its own. `helpers/brush-check.mjs` measures any
  engine's before and after captures: painted enough to be seen, steady enough to play.
- `opengame-router` 1.0.12 routes a painted look to it, and `opengame-all-in-one` 1.0.19
  carries both.

## 1.7.6

- `opengame-cli` 1.9.4 and `opengame-all-in-one` 1.0.16: `opengame details --models` and
  `--clear-models` change the models a game says it was made with, after publishing.

## 1.7.5

- `opengame-multiplayer` 1.1.1, `opengame-deploy` 1.1.15, `opengame-sdk` 1.0.15 and
  `opengame-all-in-one` 1.0.14: Kaigen has multiplayer built in, with Kaigen Online for
  sign-in, sessions, friends, signalling and TURN relays, and an offline fallback that keeps
  the review sandbox rendering. Kaigen doesn't read `og.invite.code` yet, so its players join
  through Kaigen Online's session list and friend invites.

## 1.7.4

- `opengame-deploy` 1.1.14, `opengame-jam` 1.1.3, `opengame-router` 1.0.10 and
  `opengame-all-in-one` 1.0.13: an agent stops and asks the person before every
  `opengame deploy` or `opengame publish`, an update to a live game included, and waits for a
  clear yes. A deploy can use one of their jam entries, and an update goes live by itself.
- `opengame-router` 1.0.10 also has the agent read https://opengame.io/for-agents.md and the CLI's
  AGENTS.md first.

## 1.7.3

- `opengame-deploy` 1.1.13 and `opengame-all-in-one` 1.0.11: multiplayer works from any engine,
  through servers the creator runs over `wss:`, WebTransport or `https:`, or WebRTC between
  players, and a creator's server cannot verify `og.player.id`.
- `opengame-deploy` 1.1.13 and `opengame-all-in-one` 1.0.11, also in this release: a game may
  keep a service worker on its own address; a takedown removes it and a new version replaces it.
- `opengame-jam` 1.1.2 and `opengame-all-in-one` 1.0.12, also in this release: the rules page's
  five judging criteria, with none weighted above another.

## 1.7.2

- `opengame-deploy` 1.1.12 and `opengame-all-in-one` 1.0.10: `opengame.json` says how the game
  is played with `players`, set by `opengame init --players` and `opengame publish --players`.

## 1.7.1

- Unreal Engine 5.9 Wasm packages are hosted: `opengame-sdk` 1.0.14 says how C++ calls the
  `window.OpenGame` OpenGame adds to a threaded page, `opengame-deploy` 1.1.11 names Unreal
  among the engines, and `opengame-all-in-one` 1.0.9 carries both.
- `opengame-deploy` 1.1.10, also in this release: any web framework that builds static files
  deploys, and a Next.js app needs `output: "export"`. `opengame-all-in-one` 1.0.8 carried it.

## 1.7.0

- Matched to the CLI, the SDK and the API on 17 Nov 2026: `opengame-cli` 1.9.2, `opengame-deploy`
  1.1.9, `opengame-jam` 1.1.1, `opengame-router` 1.0.9, `opengame-performance` 1.1.2 and
  `opengame-all-in-one` 1.0.7 describe Auto details, the scopes jam withdraw takes, exit 7,
  `--json` against `--jsonl`, every review state, and `opengame setup` installing every skill.
- `opengame-cli` 1.9.1 and `opengame-deploy` 1.1.8: installing the CLI is followed by
  `opengame setup`, which gives every coding agent on the machine the OpenGame skills in its own
  home folder, and the CLI keeps them current. `opengame-all-in-one` 1.0.6 carries both.

## 1.6.0

- `opengame-cli` 1.9.0, `opengame-deploy` 1.1.7, `opengame-jam` 1.1.0 and `opengame-api`
  1.0.8 publish a release that passed review with `opengame publish`, `opengame deploy
  --publish` or `POST /api/v1/submissions/{id}/publish` when the creator asks, and say that an
  update of a live game publishes by itself. `opengame-all-in-one` 1.0.5 carries them.

## 1.5.0

- What OG Snipers (OS), Last Contact (LC) and OG Hero (OH) taught us, read from their
  whole records, is in the craft skills. Twenty of them move to 1.1.0, and
  `opengame-characters` to 1.2.0: accessibility, assets, audio, capture,
  depth, enemies, front-end, game-feel, lighting, loading, look, mobile, performance,
  production, quality-bar, scene-audit, stability, verification, weapons and world-physics.
  `opengame-quality-bar` defines the new game codes.
- New craft skills: `opengame-rhythm` 1.0.0, `opengame-maps` 1.0.0 and
  `opengame-multiplayer` 1.0.0, which teaches a game to bring its own server.
- A new video family: `opengame-trailer-plan`, `opengame-trailer-make`,
  `opengame-trailer-review-and-improve`, `opengame-montage-plan`, `opengame-montage-make`
  and `opengame-montage-review-and-improve`, all 1.0.0.
- `opengame-all-in-one` 1.0.0 carries every other skill whole, with the order to use them
  in, for a single install. `opengame skills add --all` leaves it out, because it repeats
  the others.
- `opengame-router` 1.0.8 routes to the new skills, `opengame-deploy` 1.1.3 says how to
  install every skill as one, and `opengame-sdk` 1.0.11 says what pause means in a shared
  online match.
- `opengame-multiplayer` 1.1.0: invites open the game on OpenGame through `og.invite`, and
  PeerJS runs on the creator's own PeerServer with TURN. `opengame-sdk` 1.0.13 and
  `opengame-deploy` 1.1.5 teach the same, and `opengame-all-in-one` 1.0.2 carries them.
- `opengame-performance` 1.1.1 and `opengame-scene-audit` 1.1.1 fix their helpers: a failed frame
  leaves the landing pacer's queue, and a hidden collider keeps its `nodraw` reason.

## 1.4.0

- `opengame-sdk` 1.0.10 teaches `og.player.stats()`, which reads the player's own entry on
  every board in one request, a career board's row included, so a game can read XP and
  levels back. It also has the higher event and score budgets and the 25-board limit, and
  drops the request to credit OG Radio's music.
- `opengame-cli` 1.8.0 and `opengame-deploy` 1.1.0: `opengame init` asks a person only the
  game's name, and the description, genre and jam entry are filled in on the deploy's page
  afterwards. Do not ask the creator for a description or genre before deploying.
- `opengame-deploy` 1.1.1 and `opengame-jam` 1.0.7: a build can be 4 GiB zipped, 5 GiB
  unpacked and 25,000 files, from 1 GiB, 1.5 GiB and 10,000.
- `opengame-api` 1.0.5, `opengame-cli` 1.8.1, `opengame-deploy` 1.1.1, `opengame-jam` 1.0.7
  and `opengame-router` 1.0.6: OpenGame opens on 18 November 2026, the jam's kickoff, all
  at once.
- `opengame-api` 1.0.6, `opengame-cli` 1.8.2, `opengame-deploy` 1.1.2, `opengame-jam` 1.0.8
  and `opengame-router` 1.0.7: any signed-in account can use the CLI, the creator API,
  uploads and jam entries before launch. Only a request with no account still hears
  `not_launched` until 18 November; sign in first.

## 1.3.0

- `opengame-cli` 1.2.0 teaches `opengame unpublish` and `opengame restore`, run only when
  the person asks, 1.3.0 `opengame details` and `opengame handle`, 1.4.0 `opengame jam
  withdraw` and `opengame jam reenter`, 1.5.0 `opengame delete`, 1.6.0 `opengame achievements`, and 1.7.0 `opengame stats --csv`.

## 1.2.0

- `opengame-cli` 1.1.0 teaches `opengame releases` and `opengame rollback`, and says to
  roll a live game back only with the person's go-ahead.

## 1.1.0

- `opengame-sdk` 1.0.9 teaches OG Radio (`og.radio` and its picker, in
  `references/radio.md`) and leaderboard runs (`board.submitRun` with stats and tags, and
  reads by sort, filter and offset).
- `opengame-deploy` 1.0.9 reads the origin a published game runs at from
  `data.gameOrigin`, and tells the creator to allow that exact origin on their own servers.
- `opengame-api`, `opengame-cli`, `opengame-deploy`, `opengame-jam`, `opengame-router` and
  `opengame-sdk` name the day the CLI, uploads and the creator API open, the jam's kickoff,
  read from the launch clock.

## 1.0.0

- First release on npm: the rendered OpenGame skills with their changelogs, the manifest
  `opengame skills add` installs from, and a Claude Code plugin marketplace.
