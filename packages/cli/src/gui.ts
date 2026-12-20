import { mkdir, open, rmdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { EnvHttpProxyAgent, fetch } from "undici";
import { z } from "zod";
import { readableBytes } from "./bytes";
import { CliError, terminalText, type Output } from "./output";
import { CLI_VERSION } from "./version";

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
 * never sends the token to the database's host (`library` below). That is also why it does not go through `Api` in http.ts: that class is
 * fenced to opengame.io's /api/v1 and adds the creator's token and the usage headers to
 * what it sends. This follows the other read of another host, update-notice.ts: undici's
 * fetch through the proxy settings the rest of the CLI honours, no redirects followed, a
 * deadline on every request, a cap on every body, and the dispatcher closed at the end.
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

type Flags = Record<string, string | boolean>;

const DEFAULT_HOST = "https://gui.opengame.io";
const ACTIONS = ["search", "sets", "set", "types", "videos", "get", "library"] as const;
/** The flags search, sets and videos hand to the API as they are; each is a query parameter of the same name. */
const FILTERS = ["type", "category", "style", "genre", "platform", "era", "view", "limit", "offset"] as const;
const SIZES = ["1920", "960", "480"] as const;
type Size = typeof SIZES[number];
/* The largest answer is a search at the API's most, 100 screens of about 700 bytes each.
   Thirty full-size pictures measured 0.2 to 0.5 MB on 15 Dec 2026, so 20 MB is not a picture. */
const ANSWER_BYTES_MAX = 2 * 1024 * 1024;
const PICTURE_BYTES_MAX = 20 * 1024 * 1024;
/* A set's clip in its largest file, six seconds at 1080p with sound, measured 6.5 MiB on
   15 Dec 2026. The deadline is longer than a picture's because the file is twenty times one. */
const CLIP_BYTES_MAX = 60 * 1024 * 1024;
const ANSWER_TIMEOUT_MS = 20_000;
const PICTURE_TIMEOUT_MS = 60_000;
const CLIP_TIMEOUT_MS = 300_000;
/** The clip's file for each --size, by the field of the API's answer that names it. The
 * picture widths choose it so that one flag sizes everything a run saves: the whole
 * 1920x1080 film with sound, the 720p one, or the small silent preview. */
const CLIPS = { "1920": { field: "mp4", lines: "1080", suffix: "" }, "960": { field: "mp4_720", lines: "720", suffix: "-720p" },
  "480": { field: "preview", lines: "480", suffix: "-480p" } } as const;
/** Where every refusal about a missing clip sends its reader. */
const FIND_CLIPS = "opengame gui sets --has-video";
/** Pictures fetched side by side: enough that a set of ten or so is not fetched one by one,
 * and few enough to be a polite client of a host that asks nobody for a key. */
const AT_ONCE = 4;
/** A set's or a screen's name, as the host's own picture paths spell one. */
const NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The host to read: gui.opengame.io unless OPENGAME_GUI_URL names another, which this
 * package's tests do. HTTPS, or HTTP on this machine, and an origin with nothing after it. */
function guiOrigin(env = process.env): string {
  try {
    // Empty is unset, as it is for OPENGAME_API_URL.
    const url = new URL(env.OPENGAME_GUI_URL || DEFAULT_HOST);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) throw new Error();
    return url.origin;
  } catch { throw new CliError("api_origin", `OPENGAME_GUI_URL must be an HTTPS origin such as ${DEFAULT_HOST}, or an HTTP localhost origin for development. Correct it, or unset it to use ${DEFAULT_HOST}.`); }
}

/** One line of the host's text, safe to print: no escapes, and no line break a title could use to forge a row. */
const clean = (value: unknown): string => typeof value === "string" ? terminalText(value).replace(/\s+/g, " ").trim() : "";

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

type Answer = { status: number; retryAfter: string | null; body: Buffer };
interface Host { json<T>(path: string, schema: z.ZodType<T>, missing?: (message: string) => CliError): Promise<T>;
  picture(path: string, what: string): Promise<Buffer>; clip(path: string, what: string): Promise<Buffer>;
  /** The refusal for an answer that arrived whole and is not what this CLI was written to read. */
  unreadable(): CliError; origin: string; close(): Promise<void> }

function openHost(): Host {
  const origin = guiOrigin();
  const dispatcher = new EnvHttpProxyAgent();
  const check = origin === DEFAULT_HOST ? "your connection and HTTPS_PROXY" : "your connection, HTTPS_PROXY and OPENGAME_GUI_URL";
  const unreadable = () => new CliError("invalid_response", `The Game UI Database at ${origin} sent an answer this CLI could not read. Update the CLI with opengame upgrade, or try again later.`, undefined, { next: "opengame upgrade" });
  const limited = (retryAfter: string | null) => {
    const seconds = Number(retryAfter);
    return new CliError("rate_limited", "The Game UI Database has had too many requests from this address in the last minute. Wait a minute, then run the same command again.",
      undefined, { retryAfterSeconds: Number.isInteger(seconds) && seconds > 0 && seconds <= 3600 ? seconds : 60 });
  };
  async function read(path: string, accept: string, bytesMax: number, timeoutMs: number): Promise<Answer> {
    try {
      const response = await fetch(`${origin}${path}`, { dispatcher, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
        headers: { accept, "user-agent": `opengame-cli/${CLI_VERSION}` } });
      const chunks: Buffer[] = [];
      let length = 0;
      if (response.body) for await (const chunk of response.body) {
        length += chunk.length;
        // Leaving the loop cancels the rest of the body, so an endless one costs its cap and no more.
        if (length > bytesMax) throw new CliError("invalid_response", `The Game UI Database at ${origin} sent more than ${readableBytes(bytesMax)} in one answer, which is not something this CLI reads. Nothing was saved.`);
        chunks.push(Buffer.from(chunk));
      }
      return { status: response.status, retryAfter: response.headers.get("retry-after"), body: Buffer.concat(chunks, length) };
    } catch (error) {
      if (error instanceof CliError) throw error;
      // A transport error can carry a proxy's password; the origin is safe to name, the error is not.
      throw new CliError("network", `Could not reach the Game UI Database at ${origin}. Check ${check}, then try again.`);
    }
  }
  /** A file to save: the whole body of a 2xx answer, once its own first bytes say it is the kind asked for. */
  async function file(path: string, what: string, accept: string, bytesMax: number, timeoutMs: number, genuine: (body: Buffer) => boolean): Promise<Buffer> {
    const answer = await read(path, accept, bytesMax, timeoutMs);
    if (answer.status === 429) throw limited(answer.retryAfter);
    if (answer.status < 200 || answer.status > 299) throw new CliError("api_error", `The Game UI Database did not send ${what} (HTTP ${answer.status}). Try again shortly. Nothing was saved.`);
    if (!genuine(answer.body)) throw unreadable();
    return answer.body;
  }
  return {
    origin, unreadable,
    async json(path, schema, missing) {
      const answer = await read(path, "application/json", ANSWER_BYTES_MAX, ANSWER_TIMEOUT_MS);
      if (answer.status === 429) throw limited(answer.retryAfter);
      let data: unknown;
      try { data = JSON.parse(answer.body.toString("utf8")); } catch { data = undefined; }
      const said = clean((data as { message?: unknown } | undefined)?.message).slice(0, 400);
      if (answer.status === 404 && missing) throw missing(said);
      if (answer.status === 404) throw new CliError("api_unavailable", `The Game UI Database is not available at ${origin}.${origin === DEFAULT_HOST ? " Update the CLI with opengame upgrade, or try again later." : ` Check OPENGAME_GUI_URL, or unset it to use ${DEFAULT_HOST}.`}`);
      if (answer.status < 200 || answer.status > 299) throw new CliError("api_error", said || `The Game UI Database could not answer (HTTP ${answer.status}). Try again shortly.`);
      const parsed = schema.safeParse(data);
      if (!parsed.success) throw unreadable();
      return parsed.data;
    },
    /* A WebP by its own first bytes, whatever the header says: a proxy's sign-in page answers
       200 too, and saved under a .webp name it would be found much later, as a broken picture. */
    picture: (path, what) => file(path, what, "image/webp", PICTURE_BYTES_MAX, PICTURE_TIMEOUT_MS,
      body => body.length >= 12 && body.toString("latin1", 0, 4) === "RIFF" && body.toString("latin1", 8, 12) === "WEBP"),
    /* The same for a clip. An MP4 opens with a box whose name, in bytes 4 to 7, is "ftyp". */
    clip: (path, what) => file(path, what, "video/mp4", CLIP_BYTES_MAX, CLIP_TIMEOUT_MS,
      body => body.length >= 12 && body.toString("latin1", 4, 8) === "ftyp"),
    close: () => dispatcher.close().catch(() => {}),
  };
}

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

/**
 * Which rows of how many a list printed ("2 of 24 screens", or "41 to 60 of 177 sets" past the
 * first page), and the command for the next page when there is one, so 100 is never read as
 * all there is. `offset` is the host's, which says where it started.
 */
function pageOf(shown: number, total: number, offset: number | undefined, nouns: readonly [string, string], command: string): { which: string; next: string } {
  const from = (offset ?? 0) + 1, to = (offset ?? 0) + shown;
  const all = count(total, ...nouns);
  return { which: from === 1 ? `${shown} of ${all}` : `${from} to ${to} of ${all}`, next: to < total ? ` Next page: ${command} --offset ${to}.` : "" };
}

/** The command that was run, with --offset left off, for the next page's line. A word with anything but letters, digits and a few marks goes in quotes. */
function again(action: string, words: string[], flags: Flags): string {
  /* Single quotes, which a POSIX shell takes literally: nothing in them expands, `$` and `!`
     included, so the next page asks exactly what this one did. A quote inside is closed,
     escaped and reopened. */
  const quote = (value: string) => /^[A-Za-z0-9,._-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
  const parts = ["opengame gui", action, ...words.map(clean).filter(Boolean).map(quote)];
  for (const name of FILTERS) if (name !== "offset" && typeof flags[name] === "string") parts.push(`--${name}`, quote(clean(flags[name])));
  if (flags["has-video"] === true && action !== "videos") parts.push("--has-video");
  return parts.join(" ");
}

const inspired = (value: unknown) => clean(value) ? `inspired by ${clean(value)}` : "";
const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`;
/** How long a clip runs, as the host says it, or nothing when it does not say. */
const clipLength = (video: { seconds?: number | undefined }) => typeof video.seconds === "number" ? count(video.seconds, "second") : "";

/** The set named on the command line, lower-cased, or the refusal that says how to find one. */
function setName(raw: string | undefined, action: "set" | "get"): string {
  const name = raw?.toLowerCase() ?? "";
  if (!NAME.test(name)) throw new CliError("arguments", `Name the set by its slug, as in opengame gui ${action} mossmarket-seasons. Find one with opengame gui sets <words>.`, undefined, { next: "opengame gui sets" });
  return name;
}

const noSet = (name: string) => () => new CliError("gui_not_found", `The Game UI Database has no set named ${name}. Find one with opengame gui sets <words>.`, undefined, { next: "opengame gui sets" });

/** Why a picture's file, a clip's or their folder could not be made, in the words of what was wrong with it. */
function fileRefusal(path: string, error: unknown, what: "folder" | "picture" | "clip" = "picture"): CliError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EEXIST" && what !== "folder") return new CliError("gui_file_exists", `${path} already exists, and opengame gui get never writes over a file. Choose another folder with --out, or remove the file first. Nothing was saved.`);
  const [why, fix] = code === "EEXIST" || code === "ENOTDIR" ? ["a file is in the way", "Give --out a folder, or a name nothing has yet."]
    : code === "ENOENT" ? ["its folder does not exist", "Give --out a folder that exists or can be made."]
    : code === "EACCES" || code === "EPERM" || code === "EROFS" ? ["this account may not write there", "Give --out a folder you can write to."]
    : code === "ENOSPC" ? ["the disk is full", "Free some space, or give --out a folder on another disk."]
    : ["it could not be written", "Check the path, then run the command again."];
  return new CliError("gui_unwritable", `The ${what} was not written to ${path}: ${why}. ${fix} Nothing was saved.`);
}

/**
 * `get`: one screen or every screen of a set, as `NN-<screen>.webp` in one folder, NN being
 * the screen's place in the set so the files sort the way the set reads. With --video the
 * set's gameplay clip is saved beside them as `<set>-gameplay.mp4`, and with --video-only
 * the clip alone.
 *
 * Every file is claimed with `wx` before the first one is asked for, so a name already
 * taken stops the run before anything is downloaded and a file already there, somebody's,
 * is never written over. Whatever goes wrong after that removes each file this run made, so
 * running it again is not refused by its own half-finished folder (stats --csv, the same rule).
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
      what: "picture" as const, fetch: () => host.picture(`${sized}?via=cli`, `${name}/${screen.screen}`) };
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
      what: "clip" as const, fetch: () => host.clip(`${path}?via=cli`, `the gameplay clip of ${name}`) };
  };
  const clips = withClip && set.video ? [clipOf(set.video)] : [];
  const clip = clips[0]?.row;
  const asked = [...pictures, ...clips];
  // Whether this run made the folder, so a run that fails can take its own empty folder away again.
  let madeFolder = false;
  try { madeFolder = (await mkdir(directory, { recursive: true })) !== undefined; }
  catch (error) { throw fileRefusal(directory, error, "folder"); }
  const made: { file: string; handle: Awaited<ReturnType<typeof open>> | undefined }[] = [];
  try {
    for (const each of asked) {
      try { made.push({ file: each.row.file, handle: await open(each.row.file, "wx") }); }
      catch (error) { throw fileRefusal(each.row.file, error, each.what); }
    }
    const saving = [files.length ? count(files.length, "screen") : "", clip ? "the gameplay clip" : ""].filter(Boolean).join(" and ");
    output.emit({ type: "progress", stage: "download", message: `Downloading ${saving} of ${title}` });
    /* A few at a time. The first failure stops the others from starting another file, and
       the ones already asked for are let finish, so nothing is still writing when the files go. */
    let next = 0;
    let failure: unknown;
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, asked.length) }, async () => {
      while (failure === undefined && next < asked.length) {
        const at = next++;
        const each = asked[at]!, claim = made[at]!;
        try {
          const body = await each.fetch();
          await claim.handle!.writeFile(body);
          await claim.handle!.close();
          claim.handle = undefined;
          each.row.bytes = body.length;
        } catch (error) { failure ??= error instanceof CliError ? error : fileRefusal(each.row.file, error, each.what); }
      }
    }));
    if (failure !== undefined) throw failure;
  } catch (error) {
    for (const claim of made) {
      await claim.handle?.close().catch(() => undefined);
      await unlink(claim.file).catch(() => undefined);
    }
    // Refused by the system when anything is in it, so it only ever removes an empty folder.
    if (madeFolder) await rmdir(directory).catch(() => undefined);
    throw error;
  }
  const bytes = asked.reduce((sum, each) => sum + each.row.bytes, 0);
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
  const host = openHost();
  try {
    if (action === "search") {
      const found = await host.json(`/v1/search${query(args, flags)}`, searchSchema);
      const rows = found.results.map(row => {
        // "video" is about the set the screen is in: it has a clip. In the brackets, so the address stays last.
        const about = [clean(row.type), inspired(row.inspired_by), row.video ? "video" : ""].filter(Boolean).join(", ");
        return `${clean(row.title) || row.set}: ${clean(row.label) || row.screen}${about ? ` (${about})` : ""}  ${clean(row.image)}`;
      });
      const at = pageOf(found.results.length, found.total_screens, found.offset, ["screen", "screens"], again("search", args, flags));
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
      const at = pageOf(found.results.length, found.total_sets, found.offset, ["set", "sets"], again("sets", args, flags));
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
      const at = pageOf(found.results.length, found.total_sets, found.offset, ["set with a gameplay clip", "sets with a gameplay clip"], again("videos", args, flags));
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
