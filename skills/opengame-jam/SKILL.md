---
name: opengame-jam
description: Enter a game in an OpenGame jam or fest. Finds the ones that are open, with their theme, the genres they take, the categories they ask for and their rules, checks the game against them, and enters it with the person's own answers, with opengame publish, opengame jam enter or the deploy's page. Use when the person says enter the jam, enter the fest, submit to the jam, which category should I pick, am I eligible, what are the jam rules, or withdraw my entry.
metadata:
  version: "1.2.3"
---

# Enter an OpenGame jam or fest

OpenGame runs jams and fests, each with its own dates, theme, prizes and rules. A game goes on
OpenGame first, always. Entering an event is a second step on a live game, so a refused entry
never takes the game down, and publishing never enters an event by itself.

No event is built into the CLI or into this file. The theme, the genres, the categories, the
dates and the prizes come from the server. Read them fresh each time; do not answer from memory.
Any signed-in account can enter: run `opengame login` first.

## Find the event and its rules

1. `opengame jams --json` lists the open events, the ones about to open and the ones being judged.
   An event that has not opened has a name and a date and nothing else. Do not guess its theme.
2. `opengame jams <key> --json` prints one event: its theme, the genres it takes, the categories
   it asks for with their keys, its prizes, how many games a person may enter and how many they have.
3. Read the rules page it links. Tell the person, in a sentence each, the rules their game might
   break. Eligibility is theirs to decide.

If the person has not started building, do this first. An event can take only some genres, and can
ask for things of every game, such as how fast it must start or run.

## Check the game against it

- **Genre.** When the event lists genres, the game's genre on OpenGame must be one of them. It is
  `genre` in `opengame.json`. If the game is filed under the wrong genre, fix it; never change a
  right one to get in. A game that is already live changes with
  `opengame details --genre <genre> --json`, with no update. Once it is entered, it can only move
  to another genre the event takes, until it is withdrawn.
- **Theme.** `--theme-ok` is the person's word that the game fits the theme. Show them the theme
  and ask. The team may remove an entry that does not fit, and the game stays live.
- **Category.** When the event asks for one, the person picks the category and then the choice
  inside it. Show them the names from `opengame jams <key>`, say which you would suggest and why,
  and wait for their answer.
- **Made during the event.** The rules page says from when. A game uploaded to OpenGame before the
  event opened is refused (`game_before_event`), even one that was only a private preview, so never
  deploy a game for an event before it opens. For work done elsewhere the rule is the person's
  word; never upload an old game again as a new one to get past it. Earlier libraries and boilerplate are
  fine; an earlier prototype of this game is not.
- **Kind.** An event takes games and worlds unless its page says otherwise. A mod or a decomp still
  goes on OpenGame, under Just for fun.
- **What every game needs:** a web build that runs in a desktop browser with nothing to install, no
  payments, crypto, ads or tracking, and art, audio and code the person owns or may ship.
  `opengame-deploy` has the full rules.

If something looks like it breaks a rule, tell the person what and where, and let them decide. Do
not hide a dependency, rewrite history or relabel a library to pass a rule.

## Enter it

Ask first, every time. Before `opengame deploy` and again before `opengame publish`, stop: show the
person the game, its title, the event and each answer you would give, and wait for a clear yes. An event takes a limited number of games from each person.

- **Publishing now.** `opengame deploy --publish` or `opengame publish` with the event's flags
  checks every answer before anything is published, then enters the game once it is live:

  ```bash
  opengame deploy --publish --jam <key> --theme-ok --category <key> --subcategory <key> --json
  ```

- **Already live.** The same answers, with no new release:

  ```bash
  opengame jam enter --jam <key> --theme-ok --category <key> --subcategory <key> --json
  ```

- **On the website.** The deploy's page (`data.review.url`) asks the same questions under Where it
  goes, and so does the Events tab of a live game in Settings.

Leave out `--theme-ok` when the event has no theme to confirm, and the two category flags when it
asks for none. A missing or wrong answer is refused with the event's own list, and nothing is
published. Never fill in a blank yourself: take the list to the person.

Entering again with another category changes it while the event is open.
To take a game out, ask the person, then run `opengame jam withdraw --jam <key> --yes --json`. Without
`--yes` nothing is withdrawn. The entry comes back to use again, and the game stays live.

## After entering

The judges play the version that was live when entries closed. The game can be updated and
published before the close and after it, and an update keeps its entry.

Prizes, special awards and how each is decided are on the event's page and in its rules, which are
the authority. The craft skills (`opengame-quality-bar` first) are how to make a game that does well.

## Game Jam #1

It ran from 18 November to 18 December, 11:59 pm PT and takes no new entries. `opengame jam sponsors`,
`opengame jam track` and the `--track`, `--models` and `--sponsor` flags belong to its own form.
