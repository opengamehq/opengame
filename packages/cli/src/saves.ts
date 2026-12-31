import { open, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { z } from "zod";
import { EXIT, openedSaveSchema, playerSavesSchema, restoredSaveSchema, SAVE_REASON_CHARS, saveFoundSchema, savePlayerSchema, savePlayersSchema, saveReason, saveRestoreCountSchema, saveRestoreStartedSchema, saveRestoreStatusSchema,
  savesApiPath, savesOverviewSchema, whenPacific, type PlayerSavesAnswer, type SaveRelease, type SaveRestoreStatus, type SavesOverviewAnswer } from "@opengame/protocol";
import { readableBytes } from "./bytes";
import { activeToken } from "./credentials";
import { gameIdentifier, linkedGameId, readGame } from "./games";
import { Api, ApiError } from "./http";
import { CliError, Output, agentMode, terminalText } from "./output";
import { confirm } from "./prompt";

/**
 * `opengame saves`: what a game has stored for its players, from a terminal. There is no page for it.
 *
 * THE SERVER DECIDES AND KEEPS THE RECORD. Whose game it is, whether the reason will do and the line in
 * the audit log are lib/saves/creator.ts's on the website, and its refusals are printed in its own words. What is asked here first is only what costs somebody a line in that record
 * for nothing: a reason too short to be one, a file already there, a save there is no way to print.
 *
 * PUTTING ONE PLAYER BACK IS SAID, AND EVERYBODY IS ASKED. One player's save can be put back again the
 * same way, so an agent is told what is about to change and it is done, as `related` does. restore-all
 * changes what every player finds, so it prints how many, a person answers, and an agent says --yes. The
 * number goes to the server with the yes, and the server refuses when it is no longer true.
 *
 * What a player saved is whatever their game wrote. It is printed through `terminalText` and never read
 * as anything but text.
 */
type Flags = Record<string, string | boolean>;
type Slot = PlayerSavesAnswer["slots"][number];
const ACTIONS = ["players", "show", "open", "restore", "restore-all", "export"] as const;
type Action = typeof ACTIONS[number];
/** Which action each flag goes with. The rest go with every one. */
const FLAGS: Record<string, readonly Action[]> = { cursor: ["players"], rev: ["open", "restore"], reason: ["open", "restore", "restore-all"], out: ["open", "export"], before: ["restore-all"], players: ["restore-all"], job: ["restore-all"], yes: ["restore", "restore-all"] };
/** How long restore-all stays to watch, and how often it looks. The job goes on without it. */
const WATCH_MS = 60_000, LOOK_MS = 2_000;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const text = (value: string | null) => value === null ? "" : terminalText(value).replace(/\s+/g, " ").trim();
const quoted = (value: string) => `"${value.replace(/["\\$`]/g, "\\$&")}"`;
const wrong = (message: string, next = "opengame saves --help") => new CliError("arguments", message, EXIT.input, { next });

/** An answer read as its shape, or said to be unreadable. `done` is for an act that has happened. */
function read<T>(schema: z.ZodType<T>, raw: unknown, done?: string): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new CliError("invalid_response", `${done ?? "The saves could not be read."} ${done ? "The answer could not be read. Run opengame saves to see where things stand." : "Update the CLI or try again."}`, EXIT.server);
  return parsed.data;
}
function whole(flags: Flags, name: "rev" | "players", least: number): number | undefined {
  const value = flags[name];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^\d{1,15}$/.test(value) || Number(value) < least) throw new CliError("invalid_flag", `Give --${name} a whole number${name === "rev" ? ", as opengame saves show prints it" : ""}.`, EXIT.input);
  return Number(value);
}
function reasonFrom(flags: Flags, action: Action): string {
  const reason = typeof flags.reason === "string" ? saveReason(flags.reason) : null;
  if (reason === null) throw new CliError("save_reason_required", `Say why with --reason, in ${SAVE_REASON_CHARS.min} to ${SAVE_REASON_CHARS.max} characters, such as --reason "They wrote in about a lost world". opengame saves ${action} is recorded with your name, the reason and the date.`, EXIT.input);
  return reason;
}

const MODE = {
  on: "Cloud saves are on.",
  read_only: "Cloud saves are read only right now: players load what they have, and new saves wait in their browsers.",
  off: "Cloud saves are not on for this game yet. Its saves stay in each player’s browser, and nothing in the game breaks.",
};
function overviewText(title: string, { mode, summary, stats, releases }: SavesOverviewAnswer): string {
  const days = summary.days.filter(day => day.players || day.saves || day.refused || day.conflicts).slice(-7);
  const lines = [`Saves in ${title}`, MODE[mode], "", `Players: ${summary.players.toLocaleString("en-US")}  Signed in: ${summary.accounts.toLocaleString("en-US")}  Slots: ${summary.slots.toLocaleString("en-US")}  Stored: ${readableBytes(summary.bytes)}`];
  if (days.length) lines.push("", "Newest days (UTC)", ...days.map(day => `  ${day.day}  ${plural(day.players, "player")}  ${plural(day.saves, "save")}  ${day.refused.toLocaleString("en-US")} refused  ${plural(day.conflicts, "conflict")}`));
  if (stats.length) lines.push("", "Stats", ...stats.map(stat => `  ${text(stat.label)} (${text(stat.stat)})  ${plural(stat.players, "player")}${stat.players ? `  median ${stat.median.toLocaleString("en-US")}, most between ${stat.low.toLocaleString("en-US")} and ${stat.high.toLocaleString("en-US")}` : ""}`));
  if (releases.length) lines.push("", "Versions you can put everybody back to before", ...releases.map(release => `  ${text(release.name)}${release.publishedAt ? `  published ${whenPacific(release.publishedAt)}` : ""}`));
  lines.push("", "List players with opengame saves players.");
  return lines.join("\n");
}
const saveLine = (save: Slot["saves"][number]) => [`save ${save.rev}`, text(save.label), whenPacific(save.at), readableBytes(save.bytes), text(save.device), save.version ? `version ${text(save.version)}` : ""].filter(Boolean).join("  ");
function playerText({ player, name, slots, stats }: PlayerSavesAnswer): string {
  const lines = [name ? `@${text(name)}  ${player}` : player];
  for (const slot of slots) lines.push("", text(slot.slot), ...slot.saves.map(save => `  ${saveLine(save)}${save.rev === slot.head ? "  (loads now)" : save.rev === slot.fork ? "  (waits for the game to merge it)" : ""}`));
  if (!slots.length) lines.push("", "No saves.");
  if (stats.length) lines.push("", "Stats", ...stats.map(stat => `  ${text(stat.label)}  ${stat.value.toLocaleString("en-US")}`));
  return lines.join("\n");
}

function fileRefusal(file: string, error: unknown): CliError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EEXIST") return new CliError("save_file_exists", `${file} already exists. Choose another file with --out, or remove it first. Nothing was opened.`, EXIT.input);
  const why = code === "ENOENT" ? "its folder does not exist" : code === "EACCES" || code === "EPERM" ? "this account may not write there" : code === "EISDIR" ? "that is a folder" : code === "ENOSPC" ? "the disk is full" : "the file could not be written";
  return new CliError("save_file_unwritable", `${file} was not written: ${why}. Give --out a path you can write to.`, EXIT.input);
}
/** The file is claimed before the server is asked, so a name already taken puts no line in the record,
 *  and one that could not be finished is removed, so half an export is never taken for a whole one. */
async function toFile(target: string, fetch: (write: (piece: Uint8Array) => Promise<unknown>) => Promise<number>): Promise<{ file: string; bytes: number }> {
  const file = resolve(target);
  let handle: Awaited<ReturnType<typeof open>>;
  // 0600: it holds what players wrote.
  try { handle = await open(file, "wx", 0o600); } catch (error) { throw fileRefusal(file, error); }
  try {
    const bytes = await fetch(piece => handle.writeFile(piece));
    await handle.close();
    return { file, bytes };
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(file).catch(() => undefined);
    throw error instanceof CliError ? error : fileRefusal(file, error);
  }
}

export async function savesCommand(action: string | undefined, args: readonly string[], root: string, flags: Flags, output: Output) {
  if (action !== undefined && !(ACTIONS as readonly string[]).includes(action)) throw wrong(`opengame saves takes players, show, open, restore, restore-all or export, not ${terminalText(action)}. With no action it prints the figures.`);
  const verb = action as Action | undefined;
  for (const [flag, actions] of Object.entries(FLAGS)) {
    if (flags[flag] !== undefined && !(verb && actions.includes(verb))) throw new CliError("unsupported_flag", `--${flag} goes with opengame saves ${new Intl.ListFormat("en", { type: "disjunction" }).format(actions)}.`, EXIT.input, { next: "opengame saves --help" });
  }
  const takes = verb === "show" ? 1 : verb === "open" || verb === "restore" ? 2 : 0;
  if (args.length !== takes) {
    throw wrong(takes ? `Name the player${takes === 2 ? " and the slot" : ""}: opengame saves ${verb} <player>${takes === 2 ? " <slot>" : ""}. opengame saves ${takes === 2 && args.length ? `show ${terminalText(args[0]!)} lists their slots` : "players lists them"}.` : `opengame saves${verb ? ` ${verb}` : ""} takes no other arguments. Run opengame saves --help.`);
  }
  const rev = whole(flags, "rev", 1), agreed = whole(flags, "players", 0), job = typeof flags.job === "string" ? flags.job : undefined;
  if (verb === "restore" && rev === undefined) throw wrong(`Say which save with --rev, as opengame saves show ${terminalText(args[0]!)} prints it.`, `opengame saves show ${terminalText(args[0]!)}`);
  if (verb === "export" && typeof flags.out !== "string") throw wrong("Say where with --out, as in opengame saves export --out saves.jsonl.");
  if (verb === "restore-all" && job === undefined && typeof flags.before !== "string") throw wrong("Say which version with --before, such as --before 1.4. opengame saves lists the ones you can go back to before.", "opengame saves");
  if (job !== undefined && !savePlayerSchema.safeParse(job).success) throw new CliError("invalid_flag", "Give --job the ID restore-all printed.", EXIT.input);
  const reason = verb === "open" || verb === "restore" || (verb === "restore-all" && job === undefined) ? reasonFrom(flags, verb) : "";

  const api = new Api();
  try {
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
    const token = active.token;
    api.tokenSource = active.source;
    const requested = typeof flags.game === "string" ? gameIdentifier(flags.game) : undefined;
    const id = requested ?? await linkedGameId(api, token, root);
    if (!id) throw new CliError("not_linked", `Run this in a linked folder, or name the game with opengame saves${verb ? ` ${verb}` : ""} --game <id>.`, EXIT.input, { next: "opengame games" });
    const game = await readGame(api, token, id), title = terminalText(game.title).replace(/\s+/g, " "), gameFlag = requested ? ` --game ${requested}` : "";
    const emit = (data: Record<string, unknown>) => output.emit({ type: "result", command: "saves", data: { action: verb ?? "overview", gameId: game.id, publicId: game.publicId, ...data } });
    const person = !output.json && !agentMode() && Boolean(process.stdin.isTTY);
    const overview = async () => read(savesOverviewSchema, await api.json(savesApiPath.overview(game.id), { token }));

    if (verb === undefined) { const all = await overview(); emit({ ...all, message: overviewText(title, all) }); return; }
    if (verb === "players") {
      const page = read(savePlayersSchema, await api.json(savesApiPath.players(game.id, typeof flags.cursor === "string" ? flags.cursor : undefined), { token }));
      const lines = page.players.map(line => `${line.name ? `@${text(line.name)}` : line.player}  ${line.account ? "signed in" : "guest"}  ${line.stats.map(stat => `${text(stat.label)} ${stat.value.toLocaleString("en-US")}`).join(", ") || text(line.label ?? "saved progress")}  ${whenPacific(line.at)}`);
      emit({ ...page, message: lines.length ? `Players with progress in ${title}, newest first\n\n${lines.join("\n")}\n\nSee one with opengame saves show <player>${gameFlag}.${page.nextCursor ? `\nMore: opengame saves players --cursor ${page.nextCursor}${gameFlag}` : ""}`
        : flags.cursor ? "No more players." : `Nobody has any progress in ${title} yet.` });
      return;
    }
    if (verb === "export") {
      const written = await toFile(flags.out as string, write => api.download(savesApiPath.export(game.id), { token, method: "POST" }, write));
      emit({ ...written, message: `Wrote every save in ${title} to ${written.file} (${readableBytes(written.bytes)}). Each line is one save, or one player’s stats, as JSON. It holds what players wrote, so keep it private and delete it when you are done.` });
      return;
    }
    if (verb === "restore-all") { await restoreAll(); return; }

    const player = savePlayerSchema.safeParse(args[0]!.toLowerCase()).data ?? read(saveFoundSchema, await api.json(savesApiPath.find(game.id, args[0]!), { token })).player;
    const theirs = read(playerSavesSchema, await api.json(savesApiPath.player(game.id, player), { token })), who = theirs.name ? `@${text(theirs.name)}` : player;
    if (verb === "show") { emit({ ...theirs, message: `${playerText(theirs)}\n\nRead one with opengame saves open ${who} <slot> --reason "..."${gameFlag}.` }); return; }

    const slot = theirs.slots.find(one => one.slot === args[1]);
    if (!slot) throw new CliError("save_slot_not_found", `${who} has no slot called ${terminalText(args[1]!)}. ${theirs.slots.length ? `They have ${new Intl.ListFormat("en").format(theirs.slots.map(one => text(one.slot)))}.` : "They have no saves."}`, EXIT.input, { next: `opengame saves show ${who}${gameFlag}` });
    const save = slot.saves.find(one => one.rev === (rev ?? slot.head));
    if (!save) throw new CliError("save_not_found", `${text(slot.slot)} has no save ${rev ?? slot.head} any more. opengame saves show ${who} prints the ones it has.`, EXIT.input, { next: `opengame saves show ${who}${gameFlag}` });

    if (verb === "open") {
      const body = { rev: save.rev, reason };
      if (typeof flags.out === "string") {
        const written = await toFile(flags.out, write => api.download(savesApiPath.act(game.id, player, slot.slot, "download"), { token, body }, write));
        emit({ player, slot: slot.slot, save, ...written, message: `Wrote ${who}’s ${saveLine(save)} to ${written.file}. Why you opened it is recorded.` });
        return;
      }
      // Asked before it is opened: printing nothing would still have been a line in the record.
      if (save.kind !== "json") throw new CliError("save_out_required", save.kind === "empty" ? `Save ${save.rev} is empty: the game cleared the slot. Nothing was opened.` : `Save ${save.rev} is ${readableBytes(save.bytes)} in the game’s own format, so there is nothing to print. Add --out <file> to keep it. Nothing was opened.`, EXIT.input);
      const opened = read(openedSaveSchema, await api.json(savesApiPath.act(game.id, player, slot.slot, "open"), { token, body }));
      emit({ ...opened, message: output.json ? `Save ${save.rev} of ${text(slot.slot)}${opened.truncated ? ", cut short. Add --out <file> for the whole of it" : ""}. Why you opened it is recorded.`
        : `${who}  ${text(slot.slot)}  ${saveLine(save)}\n\n${terminalText(opened.text ?? "")}${opened.truncated ? "\n\nCut short. Add --out <file> for the whole of it." : ""}\n\nWhy you opened it is recorded.` });
      return;
    }

    const now = slot.saves.find(one => one.rev === slot.head);
    if (save.rev === slot.head) { emit({ player, slot: slot.slot, rev: save.rev, changed: false, message: `${who} already loads save ${save.rev} in ${text(slot.slot)}. Nothing changed.` }); return; }
    const change = `${who} will load ${saveLine(save)} in ${text(slot.slot)}${now ? `, in place of ${saveLine(now)}, which is kept` : ""}.`;
    output.emit({ type: "notice", code: "save_restore", message: change });
    if (!flags.yes && person && !await confirm("Put it back?")) throw new CliError("cancelled", "Cancelled. Nothing changed.", EXIT.input);
    read(restoredSaveSchema, await api.json(savesApiPath.act(game.id, player, slot.slot, "restore"), { token, body: { rev: save.rev, reason } }), "The save was put back.");
    emit({ player, slot: slot.slot, rev: save.rev, replaced: slot.head, changed: true,
      message: `Put back save ${save.rev} in ${text(slot.slot)} for ${who}. They get it the next time the game loads.\nTo undo it: opengame saves restore ${who} ${text(slot.slot)} --rev ${slot.head} --reason "..."${gameFlag}` });

    async function restoreAll() {
      const status = async (which: string) => read(saveRestoreStatusSchema, await api.json(savesApiPath.restoreStatus(game.id, which), { token }));
      const report = (at: SaveRestoreStatus) => emit({ ...at, message: at.done ? `Done. ${plural(at.changed, "player")} put back, of ${at.total.toLocaleString("en-US")}.${at.changed < at.total ? " The rest had no save left to go back to." : ""}`
        : `Still going: ${at.seen.toLocaleString("en-US")} of ${plural(at.total, "player")} so far. It carries on without this command. Look again with opengame saves restore-all --job ${at.job}${gameFlag}` });
      if (job !== undefined) { report(await status(job)); return; }

      const wanted = (flags.before as string).trim().toLowerCase(), { releases } = await overview();
      const release: SaveRelease | undefined = releases.find(one => one.version === wanted || one.name.toLowerCase() === wanted.replace(/^v/, ""));
      if (!release) throw new CliError("save_release_not_kept", `Saves from before ${terminalText(wanted)} are not kept. ${releases.length ? `You can go back to before ${new Intl.ListFormat("en", { type: "disjunction" }).format(releases.map(one => text(one.name)))}.` : "No version of this game has any yet."}`, EXIT.input, { next: `opengame saves${gameFlag}` });
      const name = text(release.name), { players: counted } = read(saveRestoreCountSchema, await api.json(savesApiPath.restoreAll(game.id, release.version), { token }));
      if (!counted) { emit({ release, players: 0, changed: false, message: `Nobody has a save from before ${name}, so there is nothing to put back.` }); return; }
      const change = `${plural(counted, "player")} will go back to the last save they had before ${name}. What they have now is kept, and can be put back one player at a time.`;
      if (!flags.yes) {
        if (!person) throw new CliError("confirmation_required", `${change} Nothing has changed yet. Add --yes to do it.`, EXIT.input, { next: `opengame saves restore-all --before ${name} --reason ${quoted(reason)} --players ${counted}${gameFlag} --yes` });
        output.emit({ type: "notice", code: "save_restore", message: change });
        if (!await confirm(`Put ${plural(counted, "player")} back?`)) throw new CliError("cancelled", "Cancelled. Nothing changed.", EXIT.input);
      } else output.emit({ type: "notice", code: "save_restore", message: change });
      const started = read(saveRestoreStartedSchema, await api.json(savesApiPath.restoreAll(game.id), { token, body: { before: release.version, players: agreed ?? counted, reason } }), "The restore has started.");
      const until = Date.now() + WATCH_MS;
      let at: SaveRestoreStatus = { ...started, total: started.players, seen: 0, changed: 0, done: false };
      for (;;) {
        // It has started whatever happens here, so a look that fails is not a failed restore.
        try { at = await status(started.job); } catch (error) { if (!(error instanceof CliError) || error.exitCode === EXIT.auth) throw error; }
        if (at.done || Date.now() + LOOK_MS > until) break;
        output.emit({ type: "progress", stage: "restore", message: `Putting players back, ${at.seen.toLocaleString("en-US")} of ${at.total.toLocaleString("en-US")}` });
        await sleep(LOOK_MS);
      }
      report(at);
    }
  } catch (error) {
    /* A server from before these routes answers the API's catch-all 404, which the client names as the
       whole API being absent. It is only this one. */
    if (error instanceof ApiError && error.code === "api_unavailable") throw new CliError("saves_api_unavailable", "This OpenGame server cannot show cloud saves yet. Try again after it is updated.", EXIT.server, { retry: "after-fix" });
    throw error;
  } finally { await api.close(); }
}
