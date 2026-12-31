# opengame-cli changelog

## 1.9.12

`opengame saves` reads players' cloud saves, opens one for a reason, puts earlier ones back and exports them. (29 Dec 2026)

## 1.9.11

`opengame collaborators` invites people to a game by handle and sets what each may do, `opengame invitations` answers the ones sent to the person, and `opengame games` lists shared games with the person's role. An admin on a game deploys it with their own login. (29 Dec 2026)

## 1.9.10

`opengame details` prints the game's genre, and `--genre` and `--subgenre` change it on a published game with no update. Needs CLI 0.13.41. (29 Dec 2026)

## 1.9.9

`--jam`, `--theme-ok`, `--category` and `--subcategory` on `opengame publish` and `opengame deploy --publish` enter a jam or fest, `opengame jam enter` does it for a game that is already live, and `opengame jams` lists fests too. (28 Dec 2026)

## 1.9.8

`opengame related` links a game to the person's other games, shown on each other's pages under Related games; `related` in opengame.json is linked by a new game's first deploy or by `opengame related --sync`. (11 Dec 2026)

## 1.9.7

`opengame updates` reads and keeps a game's Updates tab: list the entries with their ids and release numbers, show one, edit a title or notes, leave a post, or delete one. An edit or delete of an entry that changed since your last read is refused with the newer text (`update_changed_since_read`); `--force` replaces it. Needs CLI 0.13.19. (11 Dec 2026)

## 1.9.6

Read `notices`: `cli_update_available` names a newer CLI and the command that installs it. A deploy's `data.noReview`, or `publish`'s `release_not_reviewed`, means the release stays a private preview, so never say it goes live. (11 Dec 2026)

## 1.9.5

`opengame jam sponsors` (CLI 0.13.14) changes a standing jam entry's sponsor tracks without a new release; leaving a track needs `--yes`. (1 Dec 2026)

## 1.9.4

`opengame details` prints the models a game says it was made with, and `--models` and `--clear-models` change them after publishing. (19 Nov 2026)

## 1.9.3

OpenGame is open: the opening and the exit 7 row no longer describe the days before launch. (19 Nov 2026)

## 1.9.2

`opengame jam withdraw` and `reenter` need a token with `submit` alone. The exit table has 7 (`not_launched`). `init` writes Auto for the fields it is not given, and `setup` keeps the skills current until `--no-skills` or `OPENGAME_SKILLS_AUTO=0` stops it. (17 Nov 2026)

## 1.9.1

The install is two lines: `npm i -g @opengamehq/cli`, then `opengame setup`, which installs every OpenGame skill in each coding agent's home folder. Later commands keep them current with the CLI; `opengame setup --no-skills` stops that. `opengame skills add` is for committing the skills with one project.

## 1.9.0

`opengame publish` publishes a release that passed review from the terminal, with the jam's answers as flags, and `opengame deploy --publish` waits for review and publishes in one command. An update of a live game publishes by itself (16 Nov 2026).

## 1.8.4

`opengame submit` is for a release that is not in review yet. A ready deploy goes to review by itself, and the person confirms the details and enters the jam on the deploy's page; jam flags given for a release already in review are not used (`jam_answers_unused`).

## 1.8.3

`opengame handle` frees the old handle for anyone to claim at once. The person's games keep their /g links and their profile address changes, so say that when asking before a rename.

## 1.8.2

Any signed-in account can use the CLI, the creator API, uploads and jam entries before launch, so a `not_launched` answer means the request came with no account: sign in (`opengame login`) and run it again rather than waiting for 18 November.

## 1.8.1

OpenGame opens on 18 November 2026, the jam's kickoff, not 17 November: the site no longer opens a day before the rest.

## 1.8.0

`opengame init` asks a person only the game's name, and `opengame submit` sends a person with no jam answers to the deploy's page, where the description, genre and jam entry are filled in.

## 1.7.0

Teaches `opengame stats --csv`.

## 1.6.0

Teaches `opengame achievements` and `opengame achievements retire`.

## 1.5.0

Teaches `opengame delete`: only when the person asks for that game to be deleted, with the title they confirmed, and unpublish offered first.

## 1.4.0

Teaches `opengame jam withdraw` and `opengame jam reenter`.

## 1.3.0

Teaches `opengame details` and `opengame handle`: changing a game's words on the website, and renaming the person's handle with their go-ahead.

## 1.2.0

Teaches `opengame unpublish` and `opengame restore`: taking a game off the gallery and putting it back, only when the person asks.

## 1.1.0

Teaches `opengame releases` and `opengame rollback`: listing a game's releases and making one that was live before live again, only with the person's go-ahead.

## 1.0.4

The site opens on one day and the CLI, uploads and the creator API on the next, the jam's kickoff. Until then an account outside the team is told that day, read from the launch clock.

## 1.0.3

Until the CLI is on npm, the install step tells the agent to stop when `opengame` is missing and send the creator to team@opengame.io for a copy, rather than writing in itself.

## 1.0.2

Names the day OpenGame opens, read from the launch clock. The install step follows whether the CLI is on npm: until it is, it says to write to team@opengame.io for a copy, and it never prints an npm command for a package that is not there.

## 1.0.1

The note about launch no longer prints a date, which lives only in the launch clock, and names every command that answers before launch.

## 1.0.0

First public release, in the opengamehq/opengame repository and the OpenGame CLI.
