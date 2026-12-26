import { join, resolve } from "node:path";
import { z } from "zod";
import { readableBytes } from "./bytes";
import { again, clean, count, NAME, openHost, pageOf, saveAll, type Database, type Flags, type Host } from "./open-database";
import { CliError, type Output } from "./output";

/**
 * `opengame gui`: the OpenGame Game UI Database from a terminal. Game interface screens in
 * complete sets (title screens, HUDs, menus, inventories, maps, settings), each set an
 * original concept inspired by one released game, every screen 1920x1080. Every set also
 * has one gameplay clip: six seconds of AI generated footage in the set's style.
 *
 * ANOTHER HOST, AND NO ACCOUNT. The database is a public API at gui.opengame.io that asks
 * for no key, no cookie and no sign-in, so this command never reads the saved login, never
 * sends a token and never asks opengame.io anything, the launch question included (cli.ts,
 * BEFORE_LAUNCH). The one exception is `library`, which is a person's own saves: it reads
 * the saved login and asks opengame.io, through `Api` like every signed-in command, and
 * never sends the token to the database's host (`library` below). How the host is read, and
 * how files are saved, is open-database.ts.
 *
 * WHAT THE HOST SAYS IS DATA. A title or a label goes through terminalText before it is
 * printed. A set's or a screen's name becomes part of a file name and of a request path
 * only when it is letters, digits and hyphens. A picture is fetched from the host this
 * command was pointed at and from its /i/ folder, and a clip from its /v/ folder, whatever
 * origin the answer names, so an answer cannot send the download somewhere else.
 *
 * WHAT COUNTS AS A USE. The host counts a full-size picture or a clip leaving it, and
 * `?via=cli` on the request is how it knows this CLI asked. Searching and listing are not
 * counted.
 */

const GUI: Database = { name: "Game UI Database", home: "https://gui.opengame.io", variable: "OPENGAME_GUI_URL", command: "opengame gui", code: "gui" };
const ACTIONS = ["search", "sets", "set", "types", "videos", "get", "library"] as const;
/** The flags search, sets and videos hand to the API as they are; each is a query parameter of the same name. */
const FILTERS = ["type", "category", "style", "genre", "platform", "era", "view", "limit", "offset"] as const;
const SIZES = ["1920", "960", "480"] as const;
type Size = typeof SIZES[number];
/** The clip's file for each --size, by the field of the API's answer that names it. The
 * picture widths choose it so that one flag sizes everything a run saves: the whole
 * 1920x1080 film with sound, the 720p one, or the small silent preview. */
const CLIPS = { "1920": { field: "mp4", lines: "1080", suffix: "" }, "960": { field: "mp4_720", lines: "720", suffix: "-720p" },
  "480": { field: "preview", lines: "480", suffix: "-480p" } } as const;
/** Where every refusal about a missing clip sends its reader. */
const FIND_CLIPS = "opengame gui sets --has-video";

/* A set's gameplay clip, or null when it has none. Every field is optional here because a
   list only prints what it is given; `get --video` is the reader that needs an address, and
   it refuses one that is not this set's own file. The schemas are loose, so the whole of
   what the host sent stays in --json whatever this names. */
const videoSchema = z.looseObject({ mp4: z.string().optional(), mp4_720: z.string().optional(), preview: z.string().optional(), seconds: z.number().optional(), generated_with: z.string().optional() }).nullish();
const screenSchema = z.looseObject({ screen: z.string().regex(NAME), label: z.string().optional(), type: z.string().optional(), image: z.string() });
/* What the host did not use, and the value it most likely meant: optional, since a host from before 18 Dec 2026 sends neither. */
const unreadFields = { not_understood: z.array(z.string()).optional(), did_you_mean: z.record(z.string(), z.string()).optional(), offset: z.number().optional() };
const searchSchema = z.looseObject({ total_screens: z.number(), total_sets: z.number(), ...unreadFields,
  results: z.array(screenSchema.extend({ set: z.string().regex(NAME), title: z.string().optional(), inspired_by: z.string().nullish(), video: videoSchema })) });
const setsSchema = z.looseObject({ total_sets: z.number(), ...unreadFields,
  results: z.array(z.looseObject({ set: z.string().regex(NAME), title: z.string().optional(), inspired_by: z.string().nullish(), screens: z.number(), matching_screens: z.number().optional(), video: videoSchema })) });
const setSchema = z.looseObject({ set: z.string().regex(NAME), title: z.string().optional(), inspired_by: z.string().nullish(), style_label: z.string().optional(),
  year: z.number().nullish(), screens_generated_with: z.string().optional(), screens: z.array(screenSchema), video: videoSchema, license: z.string().optional() });
const typesSchema = z.looseObject({ sets: z.number(), screens: z.number(),
  categories: z.array(z.looseObject({ label: z.string().optional(), types: z.array(z.looseObject({ type: z.string(), label: z.string().optional(), screens: z.number().optional() })) })),
  styles: z.array(z.looseObject({ style: z.string(), label: z.string().optional() })), genres: z.array(z.looseObject({ genre: z.string(), label: z.string().optional() })),
  platforms: z.array(z.string()), eras: z.array(z.string()), views: z.array(z.string()) });

/** search, sets and videos: the words as `q` and each filter under its own name, nothing renamed and nothing checked here. The API says what it did not understand. */
function query(words: string[], flags: Flags): string {
  const params = new URLSearchParams();
  if (words.length) params.set("q", words.join(" "));
  for (const name of FILTERS) if (typeof flags[name] === "string") params.set(name, flags[name]);
  // The one filter that is a switch, and the one whose flag is not spelled as the API spells it.
  if (flags["has-video"] === true) params.set("has_video", "1");
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** A filter value the API left out because it is not one. Said, with the value the host thinks was meant, or "everything" reads as the answer to the question asked. */
function notUnderstood(found: { not_understood?: string[] | undefined; did_you_mean?: Record<string, string> | undefined }): string[] {
  const unknown = found.not_understood;
  if (!unknown?.length) return [];
  const meant = (entry: string) => {
    const value = found.did_you_mean?.[entry];
    return typeof value === "string" && clean(value) ? ` (did you mean ${clean(value)}?)` : "";
  };
  return [`Not understood, and left out of the search: ${unknown.map(entry => `${clean(entry)}${meant(entry)}`).join(", ")}. opengame gui types lists every value.`];
}

/** The command that was run, for the next page's line (open-database.ts). */
const next = (action: string, words: string[], flags: Flags) => `${again(`${GUI.command} ${action}`, words, flags, FILTERS)}${flags["has-video"] === true && action !== "videos" ? " --has-video" : ""}`;

const inspired = (value: unknown) => clean(value) ? `inspired by ${clean(value)}` : "";
/** How long a clip runs, as the host says it, or nothing when it does not say. */
const clipLength = (video: { seconds?: number | undefined }) => typeof video.seconds === "number" ? count(video.seconds, "second") : "";

/** The set named on the command line, lower-cased, or the refusal that says how to find one. */
function setName(raw: string | undefined, action: "set" | "get"): string {
  const name = raw?.toLowerCase() ?? "";
  if (!NAME.test(name)) throw new CliError("arguments", `Name the set by its slug, as in opengame gui ${action} mossmarket-seasons. Find one with opengame gui sets <words>.`, undefined, { next: "opengame gui sets" });
  return name;
}

const noSet = (name: string) => () => new CliError("gui_not_found", `The Game UI Database has no set named ${name}. Find one with opengame gui sets <words>.`, undefined, { next: "opengame gui sets" });

/**
 * `get`: one screen or every screen of a set, as `NN-<screen>.webp` in one folder, NN being
 * the screen's place in the set so the files sort the way the set reads. With --video the
 * set's gameplay clip is saved beside them as `<set>-gameplay.mp4`, and with --video-only
 * the clip alone.
 *
 * A SET WITH NO CLIP. Every set had one on 18 Dec 2026, but a set can be added without. Asked for with the pictures, a missing clip is
 * said and the pictures are still saved with exit 0, because the pictures are all that set
 * has and a script walking many sets should not stop at the first without a clip. Asked for
 * alone, there is nothing to save, so that is the same refusal as a screen the set does not
 * have.
 */
async function get(host: Host, args: string[], flags: Flags, output: Output) {
  const only = flags["video-only"] === true, withClip = only || flags.video === true;
  if (args.length > 2) throw new CliError("arguments", "opengame gui get takes a set and, to save one screen, that screen. Run opengame gui --help.", undefined, { next: "opengame gui --help" });
  if (only && args.length > 1) throw new CliError("arguments", "opengame gui get --video-only saves a set's gameplay clip and none of its screens, so it takes the set alone. For one screen and the clip, use --video.", undefined, { next: "opengame gui --help" });
  const size = typeof flags.size === "string" ? flags.size : "1920";
  // `values` in the flag table is help text; this is the check.
  if (!(SIZES as readonly string[]).includes(size)) throw new CliError("invalid_flag", `Use --size ${SIZES.slice(0, -1).join(", ")} or ${SIZES.at(-1)}, the picture's width in pixels.`);
  const name = setName(args[0], "get");
  const set = await host.json(`/v1/sets/${name}`, setSchema, noSet(name));
  const title = clean(set.title) || name;
  const wanted = args[1]?.toLowerCase();
  const picked = only ? [] : set.screens.map((screen, at) => ({ screen, place: at + 1 })).filter(row => wanted === undefined || row.screen.screen === wanted);
  if (!only && !picked.length) {
    throw new CliError("gui_not_found", wanted === undefined ? `The set ${name} has no screens to save.`
      : `The set ${name} has no screen named ${clean(wanted)}. Its screens are: ${set.screens.map(screen => screen.screen).join(", ")}.`, undefined, { next: `opengame gui set ${name}` });
  }
  if (only && !set.video) throw new CliError("gui_not_found", `The set ${name} has no gameplay clip, so nothing was saved. Find sets that have one with ${FIND_CLIPS}.`, undefined, { next: FIND_CLIPS });
  const directory = resolve(typeof flags.out === "string" ? flags.out : name);
  const pictures = picked.map(({ screen, place }) => {
    /* The path of the API's full-size address, asked of the host this command reads, with the
       width swapped for the one wanted. An address that is not this set's own picture is refused. */
    let path = "";
    try { path = new URL(screen.image).pathname; } catch { /* refused below */ }
    if (!new RegExp(`^/i/${name}/${screen.screen}\\.[0-9a-f]+\\.1920\\.webp$`).test(path)) throw host.unreadable();
    const sized = path.replace(/\.1920\.webp$/, `.${size}.webp`);
    const file = `${String(place).padStart(2, "0")}-${screen.screen}.webp`;
    return { row: { name: file, file: join(directory, file), screen: screen.screen, label: clean(screen.label), type: clean(screen.type), image: `${host.origin}${sized}`, bytes: 0 },
      // `?via=cli` is how the host knows a picture left through this CLI.
      what: "picture" as const, fetch: () => host.file(`${sized}?via=cli`, `${name}/${screen.screen}`, "picture") };
  });
  const files = pictures.map(each => each.row);
  /* The clip's file for the size asked, by the address the API gives for that file, and
     again only the path of it and only when it is this set's own clip at that size. */
  const clipOf = (video: NonNullable<typeof set.video>) => {
    const kind = CLIPS[size as Size];
    let path = "";
    try { path = new URL(String(video[kind.field])).pathname; } catch { /* refused below */ }
    if (!new RegExp(`^/v/${name}/[0-9a-f]+\\.${kind.lines}\\.mp4$`).test(path)) throw host.unreadable();
    const file = `${name}-gameplay${kind.suffix}.mp4`;
    return { row: { name: file, file: join(directory, file), quality: `${kind.lines}p`, seconds: typeof video.seconds === "number" ? video.seconds : null, video: `${host.origin}${path}`, bytes: 0 },
      what: "clip" as const, fetch: () => host.file(`${path}?via=cli`, `the gameplay clip of ${name}`, "clip") };
  };
  const clips = withClip && set.video ? [clipOf(set.video)] : [];
  const clip = clips[0]?.row;
  const asked = [...pictures, ...clips];
  const saving = [files.length ? count(files.length, "screen") : "", clip ? "the gameplay clip" : ""].filter(Boolean).join(" and ");
  const bytes = await saveAll(GUI, directory, asked, `${saving} of ${title}`, output);
  const width = Math.max(...asked.map(each => each.row.name.length));
  const from = `${title}${inspired(set.inspired_by) ? ` (${inspired(set.inspired_by)})` : ""} to ${directory}`;
  const saved = !clip ? `Saved ${count(files.length, "screen")} of ${from} at ${size} pixels wide`
    : files.length ? `Saved ${count(files.length, "screen")} and the gameplay clip of ${from}, the ${files.length === 1 ? "picture" : "pictures"} ${size} pixels wide and the clip at ${clip.quality}`
    : `Saved the gameplay clip of ${from} at ${clip.quality}`;
  const noClip = withClip && !clip;
  const notes = [...(noClip ? [`${title} has no gameplay clip, so only its pictures were saved. Find sets that have one with ${FIND_CLIPS}.`] : []),
    // Said where the file lands, because the file itself cannot say it and it looks like a game.
    ...(clean(set.screens_generated_with) && files.length ? [`The screens were generated with ${clean(set.screens_generated_with)}.`] : []),
    ...(clip ? [`The clip is AI generated footage${clean(set.video?.generated_with) ? ` made with ${clean(set.video?.generated_with)}` : ""} in the style of the set, not footage of a released game.`] : []),
    ...(clean(set.license) ? [clean(set.license)] : [])];
  /* `video` is in the result only when the clip was asked for: the file that was saved, or
     null for a set that has none. `files` stays the pictures, as it was before clips. */
  output.emit({ type: "result", command: "gui", data: { set: name, title: clean(set.title), inspired_by: clean(set.inspired_by) || null, size: Number(size), directory,
    files, ...(withClip ? { video: clip ?? null } : {}), bytes, generated_with: { screens: clean(set.screens_generated_with) || null, video: clean(set.video?.generated_with) || null }, license: clean(set.license) || null, ...(noClip ? { next: FIND_CLIPS } : {}),
    message: [`${saved}, ${readableBytes(bytes)} in all:`, ...asked.map(each => `  ${each.row.name.padEnd(width)}  ${readableBytes(each.row.bytes)}`), ...(notes.length ? ["", ...notes] : [])].join("\n") } });
}

const librarySchema = z.looseObject({ saves: z.array(z.looseObject({ set: z.string().regex(NAME), screen: z.string().regex(NAME).nullable(),
  title: z.string().nullish(), inspired_by: z.string().nullish(), label: z.string().nullish() })) });

/**
 * `opengame gui library`: the sets and screens this account saved on opengame.io/gui.
 * The saves are the account's, so this is the one action that signs in: the
 * token goes to opengame.io, where every signed-in command sends it, through `Api`, and never
 * to gui.opengame.io or to OPENGAME_GUI_URL, which names a host a test or a person chose.
 */
async function library(args: string[], flags: Flags, output: Output) {
  if (args.length) throw new CliError("arguments", "opengame gui library takes no arguments.", undefined, { next: "opengame gui library" });
  const [{ activeToken }, { Api, ApiError }] = await Promise.all([import("./credentials"), import("./http")]);
  const api = new Api();
  try {
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Your library is the sets and screens you saved on opengame.io/gui, kept with your OpenGame account. Run opengame login, then run this again.", 3, { next: "opengame login" });
    api.tokenSource = active.source;
    let answer: Record<string, unknown>;
    try {
      answer = await api.json("/api/v1/gui/library", { token: active.token });
    } catch (error) {
      /* A server from before this route answers the API's catch-all 404. */
      if (error instanceof ApiError && error.code === "api_unavailable") {
        throw new CliError("library_unavailable", `This OpenGame server cannot read your library from the CLI yet. It is on the website: ${api.origin}/gui?library=1`, 5, { retry: "after-fix" });
      }
      throw error;
    }
    const parsed = librarySchema.safeParse(answer);
    if (!parsed.success) throw new CliError("invalid_response", "OpenGame sent a library this CLI could not read. Update the CLI with opengame upgrade, or try again later.", 5, { next: "opengame upgrade" });
    /* A set's saves together, in the order of its newest save: the whole set first, then its screens. */
    const sets = new Map<string, { title: string; inspiredBy: string; whole: boolean; screens: string[] }>();
    for (const save of parsed.data.saves) {
      const held = sets.get(save.set) ?? { title: clean(save.title), inspiredBy: clean(save.inspired_by), whole: false, screens: [] };
      if (save.screen) held.screens.push(`${clean(save.label) || save.screen} (${save.screen})`);
      else held.whole = true;
      sets.set(save.set, held);
    }
    const lines = [...sets].flatMap(([slug, held]) => [
      `${[`${held.title || slug} (${slug})`, inspired(held.inspiredBy)].filter(Boolean).join(", ")}${held.whole ? ": the whole set" : ""}`,
      ...held.screens.map(screen => `  ${screen}`),
    ]);
    const wholeSets = [...sets.values()].filter(held => held.whole).length;
    const screens = [...sets.values()].reduce((sum, held) => sum + held.screens.length, 0);
    const last = sets.size
      ? `${count(wholeSets, "set")} and ${count(screens, "screen")} saved. See a set's screens with opengame gui set <slug>, or save its pictures with opengame gui get <slug> [screen], the names in brackets.`
      : "Your library is empty. Press the bookmark on a set or a screen at opengame.io/gui and it is kept here.";
    output.emit({ type: "result", command: "gui", data: { saves: parsed.data.saves, sets: wholeSets, screens, message: [...lines, last].join("\n") } });
  } finally { await api.close(); }
}

export async function guiCommand(action: string | undefined, args: string[], flags: Flags, output: Output) {
  if (!(ACTIONS as readonly string[]).includes(action ?? "")) {
    throw new CliError("arguments", `${action ? `opengame gui has no ${clean(action)}. ` : ""}Choose one of ${ACTIONS.join(", ")}, as in opengame gui search inventory.`, undefined, { next: "opengame gui --help" });
  }
  if (action === "library") return library(args, flags, output);
  const host = openHost(GUI);
  try {
    if (action === "search") {
      const found = await host.json(`/v1/search${query(args, flags)}`, searchSchema);
      const rows = found.results.map(row => {
        // "video" is about the set the screen is in: it has a clip. In the brackets, so the address stays last.
        const about = [clean(row.type), inspired(row.inspired_by), row.video ? "video" : ""].filter(Boolean).join(", ");
        return `${clean(row.title) || row.set}: ${clean(row.label) || row.screen}${about ? ` (${about})` : ""}  ${clean(row.image)}`;
      });
      const at = pageOf(found.results.length, found.total_screens, found.offset, ["screen", "screens"], next("search", args, flags));
      const last = found.results.length
        ? `${at.which} that matched, in ${count(found.total_sets, "set")}.${at.next} Save one with opengame gui get <set> <screen>, the two names after /i/ in its address.`
        : found.total_screens ? `No screens past ${found.offset ?? 0}: ${count(found.total_screens, "screen")} matched. Ask from an earlier --offset.`
        : "No screens matched. Run opengame gui types to see every value the filters take.";
      output.emit({ type: "result", command: "gui", data: { ...found, message: [...rows, ...notUnderstood(found), last].join("\n") } });
      return;
    }
    if (action === "sets") {
      const found = await host.json(`/v1/sets${query(args, flags)}`, setsSchema);
      const rows = found.results.map(row => [`${clean(row.title) || row.set} (${row.set})`, inspired(row.inspired_by),
        `${count(row.screens, "screen")}${row.matching_screens !== undefined && row.matching_screens !== row.screens ? `, ${row.matching_screens} matching` : ""}`].filter(Boolean).join(", ") + (row.video ? " (video)" : ""));
      const at = pageOf(found.results.length, found.total_sets, found.offset, ["set", "sets"], next("sets", args, flags));
      const last = found.results.length
        ? `${at.which} that matched.${at.next} See a set's screens with opengame gui set <slug>, the name in brackets.`
        : found.total_sets ? `No sets past ${found.offset ?? 0}: ${count(found.total_sets, "set")} matched. Ask from an earlier --offset.`
        : "No sets matched. Run opengame gui types to see every value the filters take.";
      output.emit({ type: "result", command: "gui", data: { ...found, message: [...rows, ...notUnderstood(found), last].join("\n") } });
      return;
    }
    if (action === "videos") {
      // The sets that have a clip, by the same words and filters as `sets`; the API keeps a route for them.
      const found = await host.json(`/v1/videos${query(args, flags)}`, setsSchema);
      const rows = found.results.map(row => [[`${clean(row.title) || row.set} (${row.set})`, row.video ? clipLength(row.video) : ""].filter(Boolean).join(", "), clean(row.video?.mp4)].filter(Boolean).join("  "));
      const at = pageOf(found.results.length, found.total_sets, found.offset, ["set with a gameplay clip", "sets with a gameplay clip"], next("videos", args, flags));
      const last = found.results.length
        ? `${at.which} that matched.${at.next} Save a clip with opengame gui get <slug> --video-only, the name in brackets.`
        : found.total_sets ? `No sets past ${found.offset ?? 0}: ${count(found.total_sets, "set")} with a gameplay clip matched. Ask from an earlier --offset.`
        : "No sets with a gameplay clip matched. Run opengame gui types to see every value the filters take.";
      // The host's own sentence on what a clip is, when it sends one: it is the host's to word.
      const note = clean(found.note);
      output.emit({ type: "result", command: "gui", data: { ...found, message: [...rows, ...notUnderstood(found), last, ...(note ? [note] : [])].join("\n") } });
      return;
    }
    if (action === "types") {
      if (args.length) throw new CliError("arguments", "opengame gui types takes no arguments.", undefined, { next: "opengame gui types" });
      const facets = await host.json("/v1/types", typesSchema);
      const types = facets.categories.flatMap(category => category.types);
      const pad = (values: string[]) => Math.max(...values.map(value => value.length), 0);
      const typeWidth = pad(types.map(row => clean(row.type))), labelWidth = pad(types.map(row => clean(row.label)));
      const pairs = (rows: { key: string; label?: string }[]) => {
        const width = pad(rows.map(row => clean(row.key)));
        return rows.map(row => `  ${clean(row.key).padEnd(width)}  ${clean(row.label)}`.trimEnd());
      };
      // Under the flag that takes them, since the value in the first column is what a person copies.
      const lines = [`${count(facets.sets, "set")}, ${count(facets.screens, "screen")}. Each list is what one flag of opengame gui search and opengame gui sets takes. Several values separated by commas match any of them.`,
        "", "--type", ...facets.categories.flatMap(category => [`  ${clean(category.label)}`,
          ...category.types.map(row => `    ${clean(row.type).padEnd(typeWidth)}  ${clean(row.label).padEnd(labelWidth)}  ${row.screens === undefined ? "" : count(row.screens, "screen")}`.trimEnd())]),
        "", "--style", ...pairs(facets.styles.map(row => ({ key: row.style, label: row.label }))),
        "", "--genre", ...pairs(facets.genres.map(row => ({ key: row.genre, label: row.label }))),
        "", "--platform", `  ${facets.platforms.map(clean).join(", ")}`,
        "", "--era", `  ${facets.eras.map(clean).join(", ")}`,
        "", "--view", `  ${facets.views.map(clean).join(", ")}`];
      output.emit({ type: "result", command: "gui", data: { ...facets, message: lines.join("\n") } });
      return;
    }
    if (action === "set") {
      if (args.length > 1) throw new CliError("arguments", "opengame gui set takes one set. To save one of its screens, use opengame gui get <set> <screen>.", undefined, { next: "opengame gui --help" });
      const name = setName(args[0], "set");
      const set = await host.json(`/v1/sets/${name}`, setSchema, noSet(name));
      /* Only the type is padded. A screen's label and name run to sixty characters each in
         real sets, and a column as wide as the longest pushed every address off the screen. */
      const typeWidth = Math.max(...set.screens.map(screen => clean(screen.type).length), 0);
      const lines = [`${[`${clean(set.title) || name} (${name})`, inspired(set.inspired_by)].filter(Boolean).join(", ")}. ${[clean(set.style_label), typeof set.year === "number" ? String(set.year) : "", count(set.screens.length, "screen")].filter(Boolean).join(", ")}.`,
        ...set.screens.map((screen, at) => `${String(at + 1).padStart(2, "0")}  ${clean(screen.type).padEnd(typeWidth)}  ${clean(screen.label) || screen.screen} (${screen.screen})  ${clean(screen.image)}`),
        ...(set.video ? [[["Gameplay clip", clipLength(set.video), clean(set.video.generated_with) ? `generated with ${clean(set.video.generated_with)}` : ""].filter(Boolean).join(", "), clean(set.video.mp4)].filter(Boolean).join("  ")] : []),
        ...(clean(set.screens_generated_with) ? [`UI generated with ${clean(set.screens_generated_with)}.`] : []),
        `Save them all with opengame gui get ${name}, or one with opengame gui get ${name} <screen>, the name in brackets.${set.video ? " Add --video for the clip too, or --video-only for the clip alone." : ""}`];
      output.emit({ type: "result", command: "gui", data: { ...set, next: `opengame gui get ${name}`, message: lines.join("\n") } });
      return;
    }
    await get(host, args, flags, output);
  } finally { await host.close(); }
}
