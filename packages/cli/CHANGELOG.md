# Changelog

## 0.13.48

- `opengame limits` says what Experienced takes now: 50 different players. A number of live games no longer stands in
  for them.
- OpenGame tells CLI 0.13.47 the tier and its deploys a day, and leaves out what Experienced takes (`next` is null),
  because that release would word it wrongly. Run `opengame upgrade` to see it.

## 0.13.47

- `opengame deploy --preview` uploads a build only you can play, to try it on another device. It is checked like any
  deploy, it never goes to review by itself, and it does not use one of your deploys for the day. Send it to review
  with `opengame submit --release <id>`, or from its page.
- `opengame limits` says which deploy tier your account is on and what the next one needs: 5 deploys a day to start,
  10 with a live game and 25 once you are Experienced.
- A token can have a daily deploy limit of its own, set in Settings. A deploy past it says so, and uploads nothing.

## 0.13.46

- The SDK file that comes with the CLI is 0.8.1's. A guest who signed in at the moment a newer save from another
  device was being brought in, with no connection, could not save again until the page was loaded again. If you
  copied `opengame-global.js` into your game, copy it again.

## 0.13.45

- The SDK file that comes with the CLI is 0.8.0's. If a player switched accounts while a save was loading, the one
  in 0.13.44 could give them the last account's save. Copy the file again if your game ships it.
- `opengame dev` shows a stat on a leaderboard declared with `"from": "stat:<key>"`.

## 0.13.44

- `opengame saves` is new: see whether cloud saves are on for your game, list its
  players' saves, open one, put an earlier one back, put everybody back to before
  a version, and export them all. Opening or putting back a player's save asks for
  `--reason`, which OpenGame keeps.
- `opengame.json` takes `stats`, numbers kept for each player. A leaderboard with `"from": "stat:<key>"` shows a stat, and `opengame check`
  names a stat it cannot find.
- `opengame dev` keeps saves and stats in the browser, so both work offline.

## 0.13.43

- A game can have more than one author. `opengame collaborators` lists the people on
  a game, and `add`, `role`, `remove` and `leave` change who they are and what each
  may do: read-only, editor or admin. Somebody invited is on the game once they accept.
- `opengame invitations` lists the games you have been invited to, and accepts or
  declines one.
- `opengame games` shows the games you collaborate on, with your role and the owner.
  An admin ships a new version of a live game with `opengame link --game <id>`, then
  `opengame deploy`.

## 0.13.42

- A jam or fest takes only games uploaded after it opened, private previews
  included. `opengame deploy --publish --jam`, `opengame publish --jam` and
  `opengame jam enter` say so before anything is published or entered
  (`game_before_event`), and the list of open events shows it beside the event.

## 0.13.41

- Change a published game's genre without an update:
  `opengame details --genre <genre>`, with `--subgenre <subgenre>` for the
  subgenre inside it or `--subgenre none` to clear it. `opengame details` prints
  the genre the game is filed under and the ones each flag takes. While the game
  is entered in a jam or fest that takes only some genres, a genre it does not
  take is refused, and the message says how to withdraw first.
- When an event refuses a live game's genre, the message gives that command
  instead of asking for an update.

## 0.13.40

- Enter a jam or fest from the CLI. `opengame deploy --publish` and
  `opengame publish` take `--jam <key>`, with `--theme-ok` when the event has a
  theme and `--category` and `--subcategory` when it asks for a category. All of
  it is checked before anything is published. A missing or wrong answer is
  refused with the event's list and the command to run next. In a terminal, the
  CLI asks for what you left out, and Enter alone never enters an event.
- `opengame jam enter --jam <key>` enters a game that is already live, or changes
  its category, without a deploy. `opengame jam withdraw --jam <key>` takes it
  out; the game stays live.
- `opengame jams` lists jams and fests: the open ones, the ones about to start,
  and the closed ones. `opengame jams <key>` shows one with its theme, the genres
  it takes, its categories by key, its prizes and your entries.
- After a publish that named no event, a person at a terminal is asked whether to
  enter an open one, and a script or an agent gets an `event_not_entered` notice.
  `--no-jam` skips both.

## 0.13.39

- A board in opengame.json can say `"submit": "server"`: it then takes results
  from the game's own server only, and a run sent from a browser is refused.
  Leave the field out and a board works as it did.

## 0.13.38

- `opengame characters` searches and downloads the OpenGame Game Character
  Database: OpenGame's own original 3D characters, rigged and animated, free to
  use in your own games, including games you sell, with no credit needed. Please
  don't redistribute the files, even for free, or put them in a package, asset
  pack or library. It needs no sign-in and no token.
- `opengame characters search knight --style anime` finds characters,
  `opengame characters show <slug>` prints one, `opengame characters types` lists
  every filter value, and `opengame characters animations run` finds animations.
- `opengame characters get <slug>` saves the model and its eight pictures into
  `--out <folder>`, and never writes over a file that is already there. The model
  is a plain GLB that three.js, Babylon.js, Blender and Godot open.
  `--animated` saves it with every animation inside, `--fbx` saves it for Unity
  and Unreal, `--small` saves the copy for web pages, and `--animation
  standard_run,breathing_idle` saves those animations beside it. `--model-only`
  leaves the pictures out.
- `opengame characters library` lists the characters you saved on
  opengame.io/gcd. It is the one `characters` action that signs in.

## 0.13.37

- `players` in opengame.json, and `--min-players` and `--max-players` on `init`
  and `publish`, take up to 100 players instead of 16, so a game on its own
  servers can list its real size.

## 0.13.36

- A deploy that changes no achievement no longer saves each of them again. Once
  the deploy is ready, the CLI reads the game's achievements and saves only the
  ones in opengame.json that are missing, retired or worded differently, so
  `--wait`, `--publish` and `opengame status` finish sooner. A token without the
  `read` permission saves every one, as before.

## 0.13.35

- A deploy with hundreds of files over 1 MiB finishes in one run. Such a deploy
  could make more requests than a token may in a minute, so it stopped with
  `rate_limited` and had to be run again. These files now take two requests each
  instead of three and start fewer at a time, and an upload that still reaches
  the limit says so once (`upload_paused` with `--jsonl`), waits and goes on by
  itself. `--wait` rides out that limit too.

## 0.13.34

- `opengame stats` no longer counts your own plays of your game: not in plays,
  players, playtime or any breakdown. The numbers come from OpenGame, so an older
  CLI shows the same ones; this version's help and footer say so. See
  https://docs.opengame.io/guides/plays.

## 0.13.33

- Mobile support. `controls` in opengame.json takes `touch`, for a game with its
  own on-screen controls, and `requires.orientation` takes `landscape`,
  `portrait` or `any`. A game that lists `touch` plays in the full browser window
  on phones and tablets. See https://docs.opengame.io/guides/mobile.
- Every game still needs a version for computers, so `touch` has to be listed
  with `keyboard` or `mouse`, and `opengame check` says so before an upload.
- `opengame check` accepts a portrait lock from a game that lists `touch` beside
  `keyboard` or `mouse` and sets `requires.orientation` to `portrait`.
- This is the first CLI that reads those two settings. An older one that runs
  `opengame pull` on a game using them is told by the server to run
  `opengame upgrade`, and leaves opengame.json as it was.

## 0.13.32

- `opengame gui` searches and downloads the OpenGame Game UI Database: game
  interface screens in complete sets, such as title screens, HUDs, menus,
  inventories, maps and settings, free to use for anything except reselling
  the pictures themselves. It needs no sign-in and no token. `opengame gui search inventory --style pixel-art`
  finds screens, `opengame gui sets zelda` finds sets, `opengame gui set <slug>`
  lists one set's screens and `opengame gui types` lists every filter value.
  `opengame gui get <set> [screen]` saves one screen or the whole set as .webp
  files, at `--size 1920`, `960` or `480`, into `--out <folder>`. It never
  writes over a file that is already there.
- `--category` narrows a search to one group of screen types, and `--offset`
  pages past the first 100 results. Every list ends with the command for its
  next page, and a value the database does not have is named, with what it
  most likely meant.
- Every set has a gameplay clip: six seconds of AI generated footage in the
  set's style, free to use for anything except reselling the clips themselves.
  `opengame gui videos [words]` lists sets with their clips, and `--has-video`
  on `opengame gui search` and `opengame gui sets` keeps only sets with one.
  `opengame gui set <slug>` names the clip, and `opengame gui get <set> --video`
  saves it beside the pictures as `<set>-gameplay.mp4`, or `--video-only` saves
  the clip alone. The clip is 1080p with sound. `--size 960` takes the 720p
  file and `--size 480` a small silent preview.
- `opengame gui set` and `opengame gui get` name the models a set was made
  with: the screens with Nano Banana 2 and the gameplay clips with Veo 3.1
  Fast. `--json` carries both.
- `opengame gui library` lists the sets and screens you saved on
  opengame.io/gui, after `opengame login`. It is the one `gui` action that
  signs in, and it sends your token to opengame.io only.

## 0.13.31

- `opengame listing` prints whether a game is public or unlisted, and
  `opengame listing public` or `opengame listing unlisted` changes it. An
  unlisted game is playable by anybody with its link, and its plays and
  visits count as usual, but it is on no gallery, profile or jam list, and
  not in search. A game is private until you publish it, and
  `opengame unpublish` still makes a live one private.
- `opengame publish --unlisted`, and `opengame deploy --publish --unlisted`,
  publish a game unlisted, so it is never listed for a moment. A jam lists
  only public games, so `--unlisted` beside a jam flag is refused.

## 0.13.30

- Around a jam's close, a deploy that began before entries closed and then
  stopped says what that means for the jam, under the failure line: that it
  is still eligible if you deploy the same build again, unchanged, before
  the grace ends, or that a fixed build made after the close is too late
  when a check failed it. An upload interrupted after the close says it
  still counts and by when to run `opengame deploy` to finish it.

## 0.13.29

- `opengame status --watch`, `opengame deploy`, `opengame publish` and
  `opengame submit` ask for news less often while nothing changes. The wait
  doubles after each unchanged answer, up to 15 seconds, and is never shorter
  than before. Each wait also varies a little, so many terminals watching at
  once spread out. When the server asks for a longer pause with
  `Retry-After`, the CLI waits that long.

## 0.13.28

- Installs the three updated retro game workshops with automatic boot, independent mouse controls and tests for movement around scenery.

## 0.13.27

- `opengame deploy` now finishes on a network that can reach opengame.io but
  not our file storage. In Spain, internet providers block Cloudflare's
  storage addresses while LaLiga matches are on, and files over 1 MiB used to
  stop at `upload_interrupted` every time. Now any file up to about 4 MB goes
  through opengame.io instead, and the CLI tells you when it does. A larger
  file still needs the direct route, and the error now says where the block is.

## 0.13.26

- Skills 1.12.1 fixes the orientation of pipe surfaces in the Lo-fi 3D realism workshop.

## 0.13.25

- Skills 1.12.0 adds optional art workshops with Three.js helpers.
  Choose `opengame-lo-fi-3d-realism` for dithered console graphics,
  `opengame-retro-pc-realism` for textured first-person scenes or
  `opengame-retro-cel-shaded` for bold outlines and stepped shadows.
  Each includes a curved CRT effect with matching pointer controls.
  Install one with `opengame skills add . --skill <name>`.

## 0.13.24

- `opengame jam track <genre>` moves your game's jam entry to another genre
  track until the jam closes, and files the game under that genre too. Add
  `--subgenre <slug>` to choose a subgenre under it, or `--subgenre none`. If
  your opengame.json names a different genre, the command tells you to change it.

## 0.13.23

- Skills 1.11.0 includes `opengame-low-poly-realism-style` 1.1.0. Use its
  Three.js helpers to pose four characters and switch between first-person
  and over-the-shoulder views. Give the characters an arcade prop and adjust
  its colors in both views. The workshop covers how to check faces, hands
  and foot placement up close in any engine.

## 0.13.22

- Adds `opengame-retro-3d-stylized` to the bundled skills. Install it in a project with
  `opengame skills add . --skill opengame-retro-3d-stylized` for a colorful console-era
  world, a pixel HUD and a curved CRT in any engine.

## 0.13.21

- Skills 1.9.1 includes `opengame-low-poly-realism-style` 1.0.1. Its new
  `helpers/match.mjs` compares a game frame with a reference and suggests
  changes to lighting, colour and detail.

## 0.13.20

- Skills 1.9.0 adds `opengame-low-poly-realism-style`. `opengame setup` installs it
  with the other skills. To add it to one project, run
  `opengame skills add . --skill opengame-low-poly-realism-style`.
- `opengame related` links a game to your other games. Each linked game shows on the other's
  page under Related games, and a game that is not live yet shows once it is. With no action it
  lists the game's related games and the ones it can link; `add`, `remove` and `set` change the
  list, naming each game by its slug, public id or opengame.io address (up to 8), and `clear`
  empties it. Clearing a live game's list asks first, and needs `--yes` from an agent or a
  script. Changing them needs a token with `submit`, as `opengame login`'s has.
- opengame.json takes `related`, the same list. It never travels with a build. The first deploy
  of a game that is not live and has no links yet links them, before anything is live; a deploy
  of a live game, or one whose links were set on the website, leaves them as they are and says
  when the file differs. `opengame related --sync` makes the website match the file. A token
  that can only deploy, or an older server, leaves the deploy as it was, with one line saying
  how to link them.
- A plain first `opengame deploy` of a new game, which returns before OpenGame has named the
  game, says `related_pending`, and the next `opengame status` from the folder links the list.
  An address that names a creator (`/@someone/og-snipes`) goes to OpenGame as typed, which refuses
  another creator's, rather than being read as your game of the same slug.
- `opengame publish --related og-snipes,og-shotguns` links them as the game is published.
  Without it, a publish from the game's folder sends opengame.json's list only under the
  deploy's rule, for a game not live with no links yet, so it never puts back links changed on
  the Details tab; a file that differs is said, with `opengame related --sync`. An older server
  that cannot take them publishes without the file's list and says so, and refuses a
  `--related` it was given, with nothing published.
- A token pinned to one game sees a game's links but not the account's other games, and cannot
  change them. `opengame related` says so, and a deploy or a publish goes on with one line on
  how to link them.
- `opengame pull` writes the website's related games into opengame.json as slugs. A file that
  already names the same games keeps its own names, and a game with no links on the website
  keeps the file's list.
- `opengame stats` counts the game owner's own plays, as every count on OpenGame does. Its text
  output ends with a link to what counts as a play.

## 0.13.19

- A new version is a minor update unless you say otherwise: 1.2, then 1.3. `opengame deploy
  --major` makes the next major (1.3, then 2.0), `--patch` makes a fix (1.2.1), and `--minor`
  still works. At a terminal you are asked as before, and Enter now picks a minor; an agent, a
  script or `--json` is never asked and gets a minor. A deploy that is never published gets no
  number, and a game's first published release is 1.0, existing games included, so earlier
  previews no longer push a first public release to 29.0. With an older CLI, Enter at the
  "major, minor or patch" question sent nothing, which OpenGame now reads as a minor: use
  `--major` here, or renumber the release on the game's Updates tab.
- `opengame updates` keeps a game's Updates tab without the website. `list` prints every
  entry, newest first, with its id, its release number and the start of its notes (`--json`
  gives them whole); `show` prints one. Name an entry by the number the page prints, such as
  `1.2`, or by its id or the first eight characters of one. `edit 1.2 --notes-file CHANGES.md`
  adds or replaces a version's notes and keeps what you leave out; `post --notes "..."` leaves
  a post between versions; `delete` removes a post, or clears a version's title and notes, and
  asks first (`--yes` for agents and scripts). Every save is checked as it is on the page.
  `edit` and `delete` refuse an entry that changed on the website since your last `list` or
  `show` (`update_changed_since_read`), print the newer text and save nothing; run the same
  command again to go ahead on that text, or add `--force` to replace it. Listing needs a token
  with read, deploy, submit or media; saving needs submit or media.
- `opengame publish` and `opengame deploy` no longer say a release "goes to review within a
  minute" or "goes live by itself" when OpenGame will not send it to review. After a jam
  closes, a new build of a game entered in it stays a private preview: publish says so in the
  words the deploy's page uses, with the version that stays live, and exits 2 with
  `release_not_reviewed`, and `publish --wait` no longer waits on such a build. A reason that
  passes by itself, such as the day's review allowance, is said as a wait (`review_pending`).
  `opengame deploy` prints the same as a notice, `release_not_reviewed` when it is final and
  `review_not_started` when review starts by itself later, and returns it as `data.noReview`.
- `opengame publish` names the release it acted on in every answer, in its message and as
  `data.releaseId`, and names the live version by its release number ("Version 1.2 is live",
  "Version 1.2 stays live until then"). Its `--json` answer adds `release` beside `version`,
  which stays for scripts that read it.
- Agents, CI, pipes and `--json` are now told when a newer CLI is out. JSON carries a
  `cli_update_available` notice with `current`, `latest` and the `command` that installs it;
  text gets the line on stderr. `publish`, `status` and `submit` ask too, as `deploy` and
  `--version` did. `OPENGAME_UPDATE_NOTICE=0` or `NO_UPDATE_NOTIFIER` still turns it off.
- OpenGame now stops `opengame publish` from CLI 0.13.1 with exit 6 and "run opengame
  upgrade", because it could print "published" and a link for the version that was already
  live while a new release waited for its review. Its other commands keep working.
- The bundled agent guide (`AGENTS.md`) says where a game keeps its saves (`localStorage` or
  IndexedDB under one fixed key, which carries over to every new version, checked on the
  published game since a private preview starts empty), and that approving `opengame login`
  takes Google or the code OpenGame emails, from any browser.
- `opengame stats` reads reports for small weeks, which OpenGame stops withholding. A report
  may now carry a group of one or two players and say `minPlayers` 0, and the text output then
  ends "Every count is shown, however small." Earlier versions refuse such a report as
  `invalid_response` ("Update the CLI or retry later").

## 0.13.18

- `opengame deploy` no longer sends a build that OpenGame's checks then refuse as corrupt. A
  build too big for the file-by-file upload goes up as one zip, and for some files (fonts and
  level data seen so far) the zip library the CLI uses wrote compressed data that could not be
  unpacked. The checks then refused the deploy as a fault in the game, with "invalid distance too
  far back". The CLI now writes those files correctly. Nothing in the game was ever wrong: deploy
  the same build again.
- A Unity build whose framework or wasm is compressed by Unity itself (`.js.unityweb`,
  `.wasm.unityweb`) now keeps them in the upload's main archive. On the large-game route,
  `opengame deploy` could send a big `.wasm.unityweb` separately as an asset, and the checks
  refused it as a program outside the main archive.

## 0.13.17

- `opengame deploy` and `opengame --version` now say when a newer CLI is out, in one line at
  the end: "OpenGame CLI 0.13.18 is out (this is 0.13.17). Update with: npm i -g
  @opengamehq/cli". The CLI asks npm at most once a day and keeps the answer in its config
  folder, never waits on npm during a deploy, and says nothing when it cannot reach npm. Only a
  person at a terminal sees it: CI, agents, pipes and `--json` never ask. Set
  `OPENGAME_UPDATE_NOTICE=0` (or `NO_UPDATE_NOTIFIER`) to turn it off.

## 0.13.16

- `opengame deploy` no longer sits on an upload whose connection has gone quiet. A large file
  (over 1 MiB) goes straight to storage, and when its connection stopped moving without closing,
  the CLI waited out the whole upload deadline, ten minutes at least, and then did the same
  twice more before the deploy said anything. Now an upload that moves no bytes for 30 seconds
  is stopped and sent again on a new connection, three tries in all, and the deploy says so each
  time: "An upload was interrupted (it stalled, with nothing moving for 30 s). Trying it again,
  2 of 3; everything already sent is kept." If it still cannot get through, the deploy ends
  within a couple of minutes and names the cause. Run `opengame deploy` again to resume: files
  already sent are not sent again. A slow connection that is still moving is not stopped.
- When OpenGame restarts one of its own checks, or cannot read its own spending allowance, the
  CLI now says the check runs again in a few minutes and exits 5 with "retry later"
  (`spend_reservation_replayed`, `spend_reservation_unreadable`). Nothing in the game is the fix.

## 0.13.15

- Every version that goes live now gets an entry on the game's Updates tab, and `opengame deploy`
  can say what changed: `--notes "..."` or `--notes-file CHANGES.md` for the notes (Markdown,
  up to 4,000 characters, no links) and `--update-title "..."` for a short headline. A person
  at a terminal deploying a new version is asked for both once the build is done. The words
  are checked before anything uploads, and refused ones say why.
- Versions are numbered MAJOR.MINOR.PATCH. A deploy is a major version (3.0, then 4.0) unless
  it says `--minor` (3.1) or `--patch` (3.0.1); a person at a terminal is asked which. Passing
  both is refused with `conflicting_flags`.

## 0.13.14

- `opengame jam sponsors` changes which sponsor tracks a game already in the jam is in, with no
  new release. Name every track the entry should be in: `--sponsor meshy,fal`, with
  `--sponsor-email meshy=you@example.com` and, for Meshy's track,
  `--sponsor-post meshy=https://x.com/you/status/...`. A track you add asks what a new entry is
  asked: a model from that sponsor in your game's Made with list, the email of your account
  there, and for Meshy a link to your post on X. A track the entry already holds keeps its
  details unless you give new ones. Leaving a track needs `--yes`, so `--sponsor meshy` typed to
  mean "add Meshy" cannot drop another track by accident. `--sponsor none --yes` leaves them all.
  The same choice is on the game's Jam panel and on opengame.io/jam/entries.
- A token made with only the `submit` scope can run `opengame jam sponsors`, `opengame jam
  reenter` and `opengame jam withdraw --yes`. They read the game first, which needs `read` or
  `deploy`, and were refused before they reached the jam.

## 0.13.13

- `--sponsor-post <sponsor>=<link>` on `opengame publish`, `opengame deploy --publish` and
  `opengame submit` adds the link to your post on X about the game, for a sponsor track that
  asks for one. Meshy's track does: its judges score Workflow from the video, and an entry
  without the link is refused and nothing is published. `x.com` and `twitter.com` links are
  both accepted, and a link that is not a post is refused before anything is sent.
- `opengame jams <slug>` marks each track that asks for a post on X.
- Already entered? Add or change the link on your entries page, opengame.io/jam/entries, or in
  the game's Jam panel on Your games, until entries close.

## 0.13.12

- When a deploy is refused because the account has used its five deploys for the day, or its
  hourly allowance, the message says when the next one frees up, both how long and the time on
  your clock. The CLI's file-by-file upload asked the server by a route that left that out, so
  the message ended at "Try again later".
- A deploy refused that way no longer looks like an upload in progress. `opengame status` used to
  say the deploy "was saved before the server answered"; it now says it was refused, that
  nothing was uploaded, and when to try again. The next `opengame deploy` packs your files as
  they are then, not the refused copy.
- A saved deploy whose archive was deleted from `.opengame` starts again from your current files,
  with an `upload_restarted` notice, instead of stopping with `archive_unavailable`. A deploy
  with its own `--idempotency-key` still stops, as before.
- The CLI cleans up after itself: each deploy removes the archives and packaging receipts in
  `.opengame` that no saved deploy needs. They used to stay until deleted by hand.
- A `.opengameignore` at the top of the folder you upload keeps your own tools, tests and
  screenshots out of `check` and the upload. It reads like a `.gitignore`. Drop and GitHub
  deploys read it too.
- `opengame deploy.`, with no space before the folder, says to put one in and gives the command
  as it should be.

## 0.13.11

- On Windows, a game kept in a OneDrive folder (Documents and Desktop are on many machines)
  reads as files and folders. Windows can list a file OneDrive syncs as a link, and then `init`
  found no `index.html` there and `check` refused the build as a symlink. The CLI now asks
  again about anything listed as a link, and refuses only real links and junctions.
- Build commands run on Windows as written for macOS and Linux: `GOOS=js GOARCH=wasm go build`
  sets those variables, Godot's quoted preset name reaches Godot without its quotes, and a
  program named by path, such as Kaigen's `hz/hzbuild`, runs. `init` now writes Kaigen's build
  command on Windows too.
- On Windows, a build whose program is missing says so instead of only "the build command
  failed", and the commands the CLI suggests next quote a folder in a way cmd.exe and
  PowerShell both read and install another folder's dependencies without `cd ... &&`, which
  Windows PowerShell refuses.

## 0.13.10

- `init`, `dev` and `vendor` run on Windows. They stopped there with "This command needs Python 3
  on macOS or Linux", and installing Python did not help, because the CLI only looked for it where
  macOS and Linux keep it. `check` and `deploy` ran, but skipped what they read from
  `package.json` and never sent a large build file by file. On Windows the CLI now reads the
  build folder itself and refuses a file or folder whose real path is not where it was asked
  for, which covers symbolic links and junctions. macOS and Linux read through
  Python 3 as before.
- Running `opengame vendor` again over an existing export works on Windows. It named its new
  folder with a backslash, which the staging step refuses.

## 0.13.9

- When `publish` or `deploy --publish` cannot save `--banner-style` after a release goes live,
  the command it offers to save it again names the game (`opengame details --game <id>
  --banner-style <style>`), and so does the one that reads back an answer it could not read. A
  bare `opengame details` picks the folder's own game, which is not always the one published.

## 0.13.8

- Skills 1.8.0, which adds `opengame-brush-stroke-shader-style`: making a game look and play as
  if it were painted by hand, built into the game and not laid over its frame. `opengame setup`
  installs it with the rest, and `opengame skills add . --skill
  opengame-brush-stroke-shader-style` adds it to one project.
- `--banner-style directed|classic` on `opengame publish`, `deploy --publish` and
  `opengame details` chooses how OpenGame draws the game's banner. An update of a live game
  goes live by itself once it passes review, with no details step to carry the style, so
  `publish` and `deploy --publish` save it through `opengame details`'s own save once the
  release is live, and say whether the banner is being redrawn. A server from before
  22 Nov 2026 refuses the style with `edit_unavailable` and saves nothing; after a publish,
  that is said beside the release that went live.

## 0.13.7

- `opengame details` prints the models and tools the game says it was made with, the list
  under Made with on its page, and `--models gemini,claude-code` replaces that list after
  publishing; `--clear-models` empties it. A jam entry keeps at least one, and a model from
  each sponsor track it entered. Skills 1.7.6.
- `opengame publish --models` on a release already entered in its jam declares those models.
  Until now they were dropped without a word, and a different `--track` or `--sponsor` for
  that entry is now refused rather than ignored.

## 0.13.6

- A Kaigen build is recognised by its module's `hzlic` or `hz_flags` section, not by the names
  of the functions it imports. Kaigen 0.7.1 shortened those names, so `opengame check` passed
  a 0.7.1 export with a `kaigen-assets-v1` plan that the server then refused. Both now read
  the same sections.
- `opengame check --external-assets` and `opengame deploy --external-assets` ask whether the
  plan admits the build before anything uploads, as the server does: a plan that names an
  engine needs that engine to be recognised, and the large-game plan still refuses a Kaigen
  build. Until now check passed a plan the server would refuse.
- `opengame check` accepts BC6H and RGB9E5 `.ktx` textures, which Kaigen 0.7.1 cooks its sky
  into. ETC textures are still refused.

## 0.13.5

- AGENTS.md and the bundled skills now cover Kaigen's built-in multiplayer: Kaigen doesn't
  read `og.invite.code` yet, so a Kaigen game's players join through Kaigen Online.
  Skills 1.7.5.

## 0.13.4

- `opengame delete` is the one step to remove a game. It unpublishes the game, withdraws its
  jam entry and frees the entry slot, and closes any review, so a game whose entry is in
  review no longer needs `opengame jam withdraw` first. It can't be undone, and the prompt
  says so. Once a jam has closed and the round is being scored, delete is still refused.
- To leave the jam and keep the game, `opengame unpublish` then `opengame jam withdraw`.
  The help for `opengame jam` says so.

## 0.13.3

- The AGENTS.md in the package and the skills it installs tell an agent to stop and ask the
  creator before every `opengame deploy` or `opengame publish`, an update to a live game
  included, and to wait for a clear yes. Skills 1.7.4.

## 0.13.2

- `opengame publish` says where the game's newest release stands. While an update is still
  being checked it says so, names the version that stays live until then, and exits 5
  (`review_pending`) rather than repeating the earlier release's "published". With `--wait`
  it follows the update through its checks and into review, whichever it has reached. Once a game is live, an update that passes review goes live by
  itself, and publish says that and points at `opengame status --watch`.
- A release that is already live reads "already live as version N", and a publish that puts
  one live names its version, when the server sends it.
- `opengame jams` points at `opengame publish --track ... --models ...` and
  `--sponsor-email`, and no help text or notice says "certify" any more: the step is
  confirming the details.

## 0.13.1

- `check` and `deploy` say how long the files an engine downloads before its first frame
  take on a 50 Mbps line, when that is 3 s or more: its `.wasm`, Unity's `.data` and
  framework, Godot's `.pck` and Emscripten's `.data`, each counted as the copy OpenGame sends.
  The note names the largest files and the export settings to change in Unity, Godot, Unreal
  or Emscripten. It shipped in 0.13.0 without a line here.
- A Unity `.data` uploaded through the asset plan now counts toward that note. It is still
  downloaded before the first frame, and the CLI's check left it out.
- `opengame deploy` picks a dropped upload up again in the same run. When the connection
  drops and a file or part runs out of tries, it waits 5, 15, 30 and then 60 s and resumes,
  keeping everything already sent, and says so each time. It used to exit and ask you to run
  it again. `OPENGAME_UPLOAD_RESUME_ROUNDS=0` stops at the first drop, for a job that would
  rather fail fast.
- Sending an archive says its rate and the time left ("Sending 1.2 GB of 4.0 GB at 12 MB/s,
  about 4 min left"), as sending files already did, and the line moves at least once a second.

- Every request to the OpenGame API now names the CLI (`x-opengame-client: cli`) and the
  command that made it (`x-opengame-cli-command`, such as `deploy` or
  `achievements:retire`), beside the version it already sent. Never an argument, a path, a
  game or a flag's value. OpenGame counts requests per token, version and command per day to
  learn which commands people use. `init`, `check`, `dev`, `vendor`, `setup`, `skills`,
  `token` and `deploy --dry-run` send no command name, and no command makes a request it did
  not make before.
- `opengame dev` serves SDK 0.5.1, which tells OpenGame its version and which of its
  features a game uses.
- While an upload goes up, its rate and time left are read from what this run sends. Picking
  an upload back up used to count the files already there as speed, and could say
  "at 402 MiB/s, about 2 s left" over a slow line.
- A Godot export with Progressive Web App output is no longer warned about: a game's service
  worker now runs on its own address on OpenGame. `opengame dev` still runs none and says so;
  check caching on a private preview.

## 0.13.0

- `opengame.json` says how the game is played with `players`: `"single"`, or
  `{ "mode": "private", "min": 2, "max": 8 }` for friends who join by a code or a link, or
  `"mode": "online"` for players matched with strangers. `min` 1 is a game that can also be
  played alone. Left out, or `"auto"`, review works it out and the deploy's page offers it. A
  file with the older `"multiplayer": { "mode": "none" | "p2p" }` deploys as before.
- `opengame init` writes `"players": "auto"`, or what `--players`, `--min-players` and
  `--max-players` say, and `opengame publish` takes the same three flags.
- `opengame pull` writes the website's players back as `players`.

## 0.12.0

- Unreal Engine 5.9 Wasm packages. `opengame init` recognises a `.uproject`, sets the export
  folder to `Build/Wasm` and adds `"requires": { "renderer": "webgpu" }`, and run inside a
  package it names Unreal Engine from the package itself. `check` admits the Brotli copies
  Unreal writes beside its `.pak`, `.utoc`, `.ushaderbytecode`, `.stinfo` and `.json` files, and
  leaves out `index.html.br`, a compressed copy of the page that OpenGame never serves.
- `check` no longer runs out of memory on a large Brotli-compressed `.wasm`: a 140 MB module
  stopped it with "invalid array length" before it printed anything.
- `opengame init` reads a site framework's own config for the output folder: `out/` for a
  Next.js static export (or `distDir`), `dist/` for Astro, `build/` for SvelteKit's
  adapter-static (or `pages`), `.output/public/` for `nuxt generate`, webpack's
  `output.path`, and parcel's default `dist/`. Until now a Next.js game with three.js in it
  got `dist/`, and a webpack or parcel project could get its source page.
- A project set to build a server stops with `static_build_required` and the setting to
  change: a Next.js app without `output: "export"`, SvelteKit without adapter-static,
  `nuxt build`, Astro's server output, or a base path such as Next.js `basePath: "/game"`.
- A multi-page build is one export: pages inside the build folder, and the copy SvelteKit
  keeps under `.svelte-kit/`, are no longer offered as separate choices.
- `opengame dev` serves `/menu/` as `menu/index.html`, `/about` as `about.html`, and sends
  `/menu` to `/menu/`, the way games are served on OpenGame.
- `~/.config/opengame/skills.json` records each agent's own CLI version and skills, so
  `opengame setup --agent codex` after an update leaves Claude Code to be refreshed by the next
  command rather than marking it current. A file from before is read as each agent's own.
- An `opengame setup --no-skills` saved while another command was installing skills stands:
  every change to that file is read and written under a lock, from the file as it is then.
- Carries the skills from `@opengamehq/skills` 1.7.1.

## 0.11.0

- `opengame setup` gives your coding agents the OpenGame skills: every skill this CLI carries,
  in each agent's own folder in your home directory (`~/.claude/skills`, or under
  `$CLAUDE_CONFIG_DIR`; `~/.agents/skills` for Codex; `~/.cursor/skills`;
  `~/.config/opencode/skills`), for the agents installed on the machine or the ones `--agent`
  names. Run it once after installing.
- Any other command does the same the first time it runs, and again after the CLI is updated,
  so the skills stay as current as the CLI. A notice says when it happens. Skills you edited,
  folders the CLI did not write, and skills you removed are left as they are.
- `opengame check`, `dev` and `deploy` bring older copies from `opengame skills add` in the
  project's agent folders up to this CLI's, one agent's folder at a time.
- `opengame setup --no-skills` stops the install and the updates for good, and
  `OPENGAME_SKILLS_AUTO=0` for one run. In CI they never run.
- The staging folder an install uses beside an agent's folder must be a real folder, never a
  link, and is tidied only where an install writes.
- Carries the skills from `@opengamehq/skills` 1.7.0, which install the CLI with `opengame setup`.
- `opengame` with no command lists `publish` among the first five, in place of `submit`, which
  is now only for a release that was not sent to review by itself. `achievements` no longer
  says the website has a retire control; `opengame achievements retire` is the way.
- `opengame dev`'s SDK names the radio by its real module in its error hints, and says what a
  `cancelled` means: the call was stopped, as when the player chose Keep playing on a link.

## 0.10.0

- `opengame publish` publishes a release that passed review, as Confirm and publish does on
  the deploy's page and through the same confirmation: the details review wrote, or the ones
  given as flags (`--description`, `--genre`, `--subgenre`, `--tagline`, `--controller`,
  `--keep-words`), and for a jam entry its track, models and sponsor tracks
  (`--track`, `--models`, `--sponsor`, `--sponsor-email`), or `--no-jam` for the gallery. It
  follows the publication until the game is live and prints the address to share. `--wait`
  waits for review first. Needs a token with `submit`; `opengame login` has it.
- `opengame deploy --publish` waits for the checks and review and publishes the release the
  moment review passes, first publish included, taking the same jam flags.
- An update of a game that is already live publishes by itself once it passes review, keeping
  the live game's details and jam entry, so `opengame status` no longer sends you to the
  deploy's page for it. For a release that waits, `next` is now `opengame publish`.
- A deploy step past its usual time says how long it has run ("18 s so far"), not that it is
  taking longer than usual.
- Carries the skills from `@opengamehq/skills` 1.6.0, which publish with `opengame publish`.

## 0.9.9

- Carries the skills from `@opengamehq/skills` 1.5.0: what OG Snipers, Last Contact and OG Hero
  taught, a rhythm skill, a maps skill, six skills for planning, making and reviewing a launch
  trailer and a gameplay montage, and `opengame-all-in-one`, which holds every skill as one.
- `opengame skills add --all` installs every skill once and leaves `opengame-all-in-one` out,
  since it repeats them; `--skill opengame-all-in-one` installs it. `opengame skills list` says so.
- Carries `@opengamehq/sdk` 0.5.0 under `opengame dev`, so `og.invite` works locally: the link is
  the local page with `?join=`, opened as the other test player. The AGENTS.md it writes has a
  Multiplayer section, and the skills it bundles teach invite links through `og.invite`.

## 0.9.8

- `opengame check` and `opengame deploy` leave git's own files out of the upload:
  `.gitignore`, `.gitattributes`, `.gitmodules` and `.gitkeep`, in any folder. The `.gitignore`
  that `opengame init` writes, so `.opengame/` is never committed, shipped with every game that
  has no build step. The upload notice names what it left out.

## 0.9.7

- `opengame --help` gives one line to each command and exit code, and names the environment
  variables. Each command's own `--help` still has its details, and `--json` has every word.
- `opengame init` and `opengame check` wait at most two seconds for the launch notice. A server
  that took the connection and never answered held them for 30 seconds.
- The editor schema for `opengame.json` accepts every spelling the CLI reads as Auto: `"auto"`
  in any case, a blank value or `null`.

## 0.9.6

- Every field the CLI collects defaults to Auto. `opengame init` writes `"auto"` for the title,
  tagline, description, genre and controls unless you pass a flag, and Enter at the name prompt
  takes Auto. Review writes each Auto field from your game, picks the subgenre too, and the
  deploy's page shows what it wrote for you to accept or change before anything publishes.
- In `opengame.json`, a field left out, blank or `"auto"` is Auto, so `check`, `dev` and
  `deploy` read it. `--genre auto` works too, and a wrong genre lists `auto` first.
- Words you type are yours. `opengame deploy` prints how review will tidy their casing and
  grammar, and on the deploy's page you pick the tidied copy or your own.

## 0.9.5

- `opengame init` and `opengame check` work before OpenGame opens to creators, signed in or not,
  and say the opening day beside their result. Nothing about deploying changes: it still waits
  for the day.
- Signed out, a command that needs OpenGame says to sign in first (`opengame login`), then the
  opening day, rather than the day alone.
- `opengame status` on a release review sent back, with no preview link, still names the
  deployment page, which says why there is no preview.

## 0.9.4

- `opengame check` warns about a missing favicon, web manifest or touch icon, or one named with
  the wrong case, and about a missing image preload, rather than refusing the build: none of
  them stops a game from starting. A missing script or stylesheet still blocks.
- An icon's link reads as an icon however many attributes come before its `href`, so a
  long `<link rel="icon" type=... sizes=... href=...>` with a wrong-case file warns too.
- `opengame status` leads with review's return when it sent the build back, rather than
  "Private preview ready" above it. The preview link follows.
- A large Brotli or gzip file (a Unity `.data.br` over about 21 MB) is read on Node 18, whose
  buffers stop at 4 GiB, instead of being reported as unreadable.
- `opengame init` names a game from its page's `<title>` or package.json only when that names a
  game. "Game Development Assignment", "index" or "Unity WebGL Player" give way to the folder's
  name, a long name is cut at a word and never inside a bracket, and a name nobody typed is sent
  as a suggestion the deploy's page can improve on.
- When the server's checks refuse a deploy, the error names the first file and what to change.
- `init` says the controls it found once, in words, and `check` says server packaging checks
  still run before a preview.
- The deployment checklist reads an estimate as "About 2 to 5 min", not with a dash, and keeps
  Details as a step from the start, so the count does not change under you.

## 0.9.3

0.9.2 was not published, so this release carries its changes too.

- Large and many-file deploys go up as fast as your connection allows. Against a server
  that offers it, `opengame deploy` sends up to 16 uploads at once, asks the server for 256
  files at a time instead of 32, and has them checked a page at a time rather than one by
  one. Storage checks each file's SHA-256 as it arrives, so the server no longer reads your
  files back to confirm them.
- Builds with many small files go up in a handful of requests. Files of up to 1 MiB go
  together, up to 1,024 or 4 MiB to a request, and the server checks every file's SHA-256
  as before. 25,000 files of 4 KiB that took about a minute on a 100 Mbps connection take
  about ten seconds.
- Any file over 1 MiB goes up in 16 MiB parts, read from disk a part at a time, so a large
  export never sits in memory whole. A dropped connection costs one part, and running
  `opengame deploy` again sends only the parts that have not arrived. Archives sent in parts
  ask for their upload addresses many at a time.
- While it uploads, the CLI shows how much has gone, how fast and about how long is left.
- A deploy whose files the server is still putting together is followed until it is, rather
  than ending at "Upload pending".
- When an upload fails, the deploy stops with the error and the command to run next once
  every upload in flight has stopped. A failed check of a page of files now stops the deploy
  too, and the CLI reads at most 32 MiB of small files ahead of their uploads.

## 0.9.1

- `opengame deploy --wait` shows the deployment checklist shared with Drop and prints the page where upload, checks, review and publication update live. JSON output keeps its existing event format.

## 0.9.0

- `opengame login --continue` no longer loses a login you already allowed. Each run
  started from the first polling interval and polled again as its time ran out, so a
  script or agent running it over and over was told to slow down every time, until the
  next poll it was allowed fell after the code expired. It now keeps the pace the server
  sets between runs and never polls early. The server also hands over an allowed login on
  the next poll whatever its pace, so 0.8.0 recovers too.
- `opengame deploy`, `check --build`, `dev --build` and `vendor --build` install your
  dependencies before the build in a fresh checkout (a lockfile and no `node_modules`), with
  the command the lockfile names (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install`
  or `bun install`). When `node_modules` is there but packages are missing, or the lockfile
  is in a parent workspace, or there is none, they stop and name the missing packages and
  the install to run, so nothing you installed is wiped. `--no-install` skips the step. A
  build that fails with "command not found" now says the tool is probably not installed.
- `opengame init` on a Vite or other bundler project sets the export folder to the
  bundler's output (`dist`, or `build.outDir` from vite.config) and no longer picks an
  `index.html` inside `src/`. It also reads a project's files in far fewer passes, so it
  no longer sits silent for many seconds after the last question.
- In a terminal, the CLI shows a spinner with a line saying what it is doing while a
  command works, and the time once it passes five seconds. Scripts, `--json`, `--jsonl`
  and agents get no spinner.
- Questions and the summary after them line up in one column, with one blank line around
  the form, and long lines wrap inside the terminal.
- An error that has a next step prints it as `Try: <command>`, and many errors that only
  said what went wrong now also say what to do. A build failure no longer repeats its
  next step.
- `opengame init` asks a person one thing, the game's name, with what it read from
  index.html, package.json or the folder offered as the answer. It no longer asks what you
  are making, which game a mod is based on, a description or a genre. `--kind`,
  `--based-on`, `--description` and `--genre` still set any of them.
- With no description of its own, a project gets a placeholder sentence, which a deploy
  marks provisional. The deploy prints its page, where you write the description, choose
  the genre and enter the jam; the game cannot publish with the placeholder.
- `opengame submit` no longer walks a person through the jam's form. With no jam answer
  named, it prints the deploy's page, where the entry is made, and sends nothing. Agents
  still answer with `--track`, `--models` and `--sponsor`.
- Needs the website from the same release: an older server refuses `description` in a
  deploy's provisional fields.
- `opengame check` and deploy no longer refuse a game for the `http://yandex.com/bots` entry
  in PostHog's bot list, which is text the library matches against and never requests.
  PeerJS's default public relays are one note instead of three warnings, and a file a
  loader asks for by bare name (KTX2Loader's `basis_transcoder.wasm`, a Draco decoder) is
  no longer reported missing when it is in the bundle under another folder.
- A build whose archive would be past 200 MiB goes file by file when your account allows
  it: files OpenGame already has are skipped, and the archive is written to
  disk a slice at a time instead of held in memory. A build can be 25,000 files, 5 GiB
  unpacked and 4 GiB zipped. A build the file-by-file plan cannot take, such as a Kaigen
  export or one whose bulk is code, or a machine without Python 3 (Windows included), still
  sends one archive as before.

## 0.8.0

- `opengame init` guesses a genre from the title, the description, the page's meta
  description and package.json's keywords, as its help says. When none of those names a
  genre, it asks a person, and an agent or a script gets `puzzle-casual`, with the line to
  change it. It used to leave genre blank, and `opengame check` then refused the file.
- `opengame init` in a folder whose opengame.json leaves title, description, genre or
  controls blank fills those in and keeps everything the file sets. It used to stop because
  the file existed. A file with nothing blank is still refused, and a flag for a field the
  file already sets is named as unused. If the file is saved while init is asking a
  question, init keeps that edit and writes nothing.
- `opengame init` sets controls from the keyboard, mouse, touch and gamepad listeners in
  your game's own source. Touch counts as mouse, so a game that only listens for taps or
  clicks gets `mouse`. It used to write keyboard and mouse whatever the game used, and
  still does when it finds no input at all.
- A genre or controls that init chose without being told are marked provisional when you
  deploy, as Drop and the GitHub tab already do, so the details form after review offers
  what review detected rather than treating the guess as your choice. Change either in
  opengame.json and it is yours.
- `opengame check` says how to set a blank or unknown genre, naming the genres and the
  init line that fills it, rather than "Correct genre in opengame.json".
- Ships the skills from `@opengamehq/skills` 1.3.0, as 0.7.0 did.

## 0.7.0

- `opengame unpublish` takes a game off the gallery and stops serving it, and `opengame
  restore` puts a game you unpublished back, through the same checks and audit as
  Unpublish and Put it back on Your games. A person is asked first; an agent or a script
  passes `--yes`. Both need a token with the `submit` permission, which `opengame login`
  gives.
- `opengame details` prints a game's title, tagline and description as the website shows
  them, and `--title`, `--tagline` and `--description` change them, through the same
  checks as the Details tab on the game's page. It needs the `submit` permission.
- `opengame handle <name>` renames your handle, through the same limits and checks as
  Settings. A person is asked first; an agent passes `--yes`. Only the `opengame login`
  token can do it.
- `opengame jam withdraw` takes the linked game's jam entry out of the jam and frees its
  place, and `opengame jam reenter` puts a withdrawn one back while the jam is open, as
  the jam entries page does. Withdrawing asks first; an agent passes `--yes`.
- `opengame delete` deletes a game for good, through the same checks as Delete for good
  on its page. You type its title to confirm; an agent passes `--title` and `--yes`. Only
  the `opengame login` token can delete.
- `opengame achievements` lists a game's achievements, and `opengame achievements retire
  <id>` retires one, as the website's achievements step does. Retiring now needs the
  `submit` permission as well as `deploy`, from the CLI and the API alike; a deploy's own
  save of its declared achievements still needs only `deploy`.
- `opengame stats --csv <file>` writes the week's figures as the CSV the Stats tab
  downloads, from the same export. It never writes over an existing file.
- Ships the skills from `@opengamehq/skills` 1.3.0.

## 0.6.0

- `opengame releases` lists a game's releases, newest first, as the Releases tab on its
  page does: which one is live, which were live before, which are drafts or in review,
  which were cleaned up, and which can be made live again.
- `opengame rollback <release>` makes a release that was live before live again, through
  the same check and audit as Make live again on the website. A person is asked first; an
  agent or a script passes `--yes`. It needs a token with the `submit` permission, which
  `opengame login` gives.
- Ships the skills from `@opengamehq/skills` 1.2.0.

## 0.5.0

- Before OpenGame opens for creators, a refused command names the day it opens ("OpenGame
  opens for creators on 18 November") rather than saying it is not launched.
- `opengame deploy` returns `gameOrigin`, the origin the published game runs at, and says
  to allow that exact origin when the game's own servers check `Origin` or send CORS
  headers.
- `opengame pull` names the website setting opengame.json cannot hold, such as a player
  count it has no room for, and the way past it, rather than a general manifest error.
- `--help --json` no longer carries `internal: true`, and the local checker's failure no
  longer tells you to reinstall an internal CLI.
- Ships the skills from `@opengamehq/skills` 1.1.0.

## 0.4.0

- First release on npm. This version is published by hand and has no npm provenance
  statement; versions published from this repository's workflow will.
- Add the launch check and the `not_launched` exit code (7): when OpenGame has not opened
  for the account, a command that needs it says so and stops.
- `AGENTS.md` is in the package: the procedure a coding agent follows to deploy a game.
