import { readFile } from "node:fs/promises";
import { LIMITS } from "@opengame/shared";
import { CliError } from "./output";

/**
 * The words of a game update, as the terminal takes them: `opengame deploy --notes` and
 * `--update-title` for the version a deploy brings, and `opengame updates post` and `edit` for
 * an entry on the Updates tab. One reading for both, so a note `deploy` takes is one `updates
 * edit` takes too. Nothing here screens the words; the server does that for every save.
 */

type Flags = Record<string, string | boolean>;

/* Notes past the cap would be refused by the server after the build and the upload, so they are
   refused here first, with the length. */
export function boundedNotes(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const max = LIMITS.gameUpdates.cliNotesMax;
  if (trimmed.length > max) throw new CliError("notes_too_long", `Notes can be up to ${max} characters, and these are ${trimmed.length}. Shorten them, or post the rest on the game's Updates tab.`, 2);
  return trimmed;
}

/* A title past the cap, refused before anything is built, as notes are. */
export function boundedTitle(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const max = LIMITS.gameUpdates.titleMax;
  if (trimmed.length > max) throw new CliError("title_too_long", `An update's title can be up to ${max} characters, and this one is ${trimmed.length}. Put the rest in the notes.`, 2);
  return trimmed;
}

/** The update's headline from `--<name>` (`--update-title` on deploy, `--title` on updates), or undefined without one. */
export function titleFlag(flags: Flags, name = "update-title"): string | undefined {
  const given = flags[name];
  if (given === undefined) return undefined;
  if (typeof given !== "string") throw new CliError("invalid_flag", `Give --${name} a few words, as in --${name} "Rebalanced pacing".`, 2);
  return boundedTitle(given) ?? undefined;
}

/** What --notes or --notes-file says, or undefined for neither. */
export async function notesFlag(flags: Flags): Promise<string | undefined> {
  const inline = flags.notes, file = flags["notes-file"];
  if (inline !== undefined && file !== undefined) throw new CliError("conflicting_flags", "Use --notes or --notes-file, not both.", 2);
  if (typeof inline === "string") return boundedNotes(inline) ?? undefined;
  if (inline !== undefined) throw new CliError("invalid_flag", "Give --notes the words, as in --notes \"Faster waves\".", 2);
  if (typeof file !== "string") return undefined;
  let text: string;
  try { text = await readFile(file, "utf8"); }
  catch { throw new CliError("notes_unreadable", `Could not read ${file} for --notes-file.`, 2); }
  return boundedNotes(text) ?? undefined;
}
