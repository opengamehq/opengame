import { mkdir, open, rmdir, unlink } from "node:fs/promises";
import { EnvHttpProxyAgent, fetch } from "undici";
import { z } from "zod";
import { readableBytes } from "./bytes";
import { CliError, terminalText, type Output } from "./output";
import { CLI_VERSION } from "./version";

/**
 * What `opengame gui` and `opengame characters` share: reading one of OpenGame's open databases
 * from its own host, and saving its files.
 *
 * ANOTHER HOST, AND NO ACCOUNT. Each is a public API that asks for no key, no cookie and no
 * sign-in, so nothing here reads the saved login or sends a token. That is also why it does not
 * go through `Api` in http.ts: that class is fenced to opengame.io's /api/v1 and adds the
 * creator's token and the usage headers to what it sends. This follows the other read of another
 * host, update-notice.ts: undici's fetch through the proxy settings the rest of the CLI honors,
 * no redirects followed, a deadline on every request, a cap on every body, and the dispatcher
 * closed at the end.
 */
export type Flags = Record<string, string | boolean>;
export interface Database {
  /** As a sentence says it: "Game UI Database". */
  readonly name: string;
  readonly home: string;
  /** The environment variable that names another host. */
  readonly variable: string;
  /** The command that reads it, "opengame gui", and what its refusals' codes begin with. */
  readonly command: string;
  readonly code: string;
}

/* The largest answer is a search at the API's most, 100 screens of about 700 bytes each. */
const ANSWER_BYTES_MAX = 2 * 1024 * 1024;
const ANSWER_TIMEOUT_MS = 20_000;
const MB = 1024 * 1024;
const starts = (body: Buffer, from: number, word: string) => body.length >= 12 && body.toString("latin1", from, from + word.length) === word;
/**
 * Each kind of file by its own first bytes, whatever the header says: a proxy's sign-in page
 * answers 200 too, and saved under a .webp name it would be found much later, as a broken picture.
 * Thirty full-size pictures measured 0.2 to 0.5 MB on Dec 2026, so 20 MB is not a picture; a
 * set's clip, six seconds at 1080p with sound, measured 6.5 MiB; and a character's plain
 * model is about 13 MB, or about 24 with every animation inside.
 */
const KINDS = {
  picture: { accept: "image/webp", bytesMax: 20 * MB, timeoutMs: 60_000, genuine: (body: Buffer) => starts(body, 0, "RIFF") && starts(body, 8, "WEBP") },
  clip: { accept: "video/mp4", bytesMax: 60 * MB, timeoutMs: 300_000, genuine: (body: Buffer) => starts(body, 4, "ftyp") },
  model: { accept: "model/gltf-binary", bytesMax: 60 * MB, timeoutMs: 300_000, genuine: (body: Buffer) => starts(body, 0, "glTF") },
  archive: { accept: "application/zip", bytesMax: 60 * MB, timeoutMs: 300_000, genuine: (body: Buffer) => starts(body, 0, "PK\u0003\u0004") },
  fbx: { accept: "application/octet-stream", bytesMax: 60 * MB, timeoutMs: 300_000, genuine: (body: Buffer) => starts(body, 0, "Kaydara FBX Binary") },
} as const;
/** Files fetched side by side: enough that a set of ten or so is not fetched one by one,
 * and few enough to be a polite client of a host that asks nobody for a key. */
const AT_ONCE = 4;
/** A thing's name, as the hosts' own file paths spell one. */
export const NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The host to read: the database's own unless its variable names another, which this
 * package's tests do. HTTPS, or HTTP on this machine, and an origin with nothing after it. */
function originOf({ home, variable }: Database, env = process.env): string {
  try {
    // Empty is unset, as it is for OPENGAME_API_URL.
    const url = new URL(env[variable] || home);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) throw new Error();
    return url.origin;
  } catch { throw new CliError("api_origin", `${variable} must be an HTTPS origin such as ${home}, or an HTTP localhost origin for development. Correct it, or unset it to use ${home}.`); }
}

/** One line of the host's text, safe to print: no escapes, and no line break a title could use to forge a row. */
export const clean = (value: unknown): string => typeof value === "string" ? terminalText(value).replace(/\s+/g, " ").trim() : "";

type Answer = { status: number; retryAfter: string | null; body: Buffer };
export interface Host { json<T>(path: string, schema: z.ZodType<T>, missing?: (message: string) => CliError): Promise<T>;
  /** One file's whole body, refused unless its own first bytes say it is the kind asked for. */
  file(path: string, what: string, kind: keyof typeof KINDS): Promise<Buffer>;
  /** The refusal for an answer that arrived whole and is not what this CLI was written to read. */
  unreadable(): CliError; origin: string; close(): Promise<void> }

export function openHost(database: Database): Host {
  const { home, name, variable } = database;
  const origin = originOf(database);
  const dispatcher = new EnvHttpProxyAgent();
  const check = origin === home ? "your connection and HTTPS_PROXY" : `your connection, HTTPS_PROXY and ${variable}`;
  const unreadable = () => new CliError("invalid_response", `The ${name} at ${origin} sent an answer this CLI could not read. Update the CLI with opengame upgrade, or try again later.`, undefined, { next: "opengame upgrade" });
  const limited = (retryAfter: string | null) => {
    const seconds = Number(retryAfter);
    return new CliError("rate_limited", `The ${name} has had too many requests from this address in the last minute. Wait a minute, then run the same command again.`,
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
        if (length > bytesMax) throw new CliError("invalid_response", `The ${name} at ${origin} sent more than ${readableBytes(bytesMax)} in one answer, which is not something this CLI reads. Nothing was saved.`);
        chunks.push(Buffer.from(chunk));
      }
      return { status: response.status, retryAfter: response.headers.get("retry-after"), body: Buffer.concat(chunks, length) };
    } catch (error) {
      if (error instanceof CliError) throw error;
      // A transport error can carry a proxy's password; the origin is safe to name, the error is not.
      throw new CliError("network", `Could not reach the ${name} at ${origin}. Check ${check}, then try again.`);
    }
  }
  async function file(path: string, what: string, kind: keyof typeof KINDS): Promise<Buffer> {
    const { accept, bytesMax, genuine, timeoutMs } = KINDS[kind];
    const answer = await read(path, accept, bytesMax, timeoutMs);
    if (answer.status === 429) throw limited(answer.retryAfter);
    if (answer.status < 200 || answer.status > 299) throw new CliError("api_error", `The ${name} did not send ${what} (HTTP ${answer.status}). Try again shortly. Nothing was saved.`);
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
      if (answer.status === 404) throw new CliError("api_unavailable", `The ${name} is not available at ${origin}.${origin === home ? " Update the CLI with opengame upgrade, or try again later." : ` Check ${variable}, or unset it to use ${home}.`}`);
      if (answer.status < 200 || answer.status > 299) throw new CliError("api_error", said || `The ${name} could not answer (HTTP ${answer.status}). Try again shortly.`);
      const parsed = schema.safeParse(data);
      if (!parsed.success) throw unreadable();
      return parsed.data;
    },
    file,
    close: () => dispatcher.close().catch(() => {}),
  };
}

/**
 * Which rows of how many a list printed ("2 of 24 screens", or "41 to 60 of 177 sets" past the
 * first page), and the command for the next page when there is one, so 100 is never read as
 * all there is. `offset` is the host's, which says where it started.
 */
export function pageOf(shown: number, total: number, offset: number | undefined, nouns: readonly [string, string], command: string): { which: string; next: string } {
  const from = (offset ?? 0) + 1, to = (offset ?? 0) + shown;
  const all = count(total, ...nouns);
  return { which: from === 1 ? `${shown} of ${all}` : `${from} to ${to} of ${all}`, next: to < total ? ` Next page: ${command} --offset ${to}.` : "" };
}

/** The command that was run, with --offset left off, for the next page's line. A word with anything but letters, digits and a few marks goes in quotes. */
export function again(command: string, words: string[], flags: Flags, filters: readonly string[]): string {
  /* Single quotes, which a POSIX shell takes literally: nothing in them expands, `$` and `!`
     included, so the next page asks exactly what this one did. A quote inside is closed,
     escaped and reopened. */
  const quote = (value: string) => /^[A-Za-z0-9,._-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
  const parts = [command, ...words.map(clean).filter(Boolean).map(quote)];
  for (const name of filters) if (name !== "offset" && typeof flags[name] === "string") parts.push(`--${name}`, quote(clean(flags[name])));
  return parts.join(" ");
}

export const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`;

/** Why a file or its folder could not be made, in the words of what was wrong with it. */
function fileRefusal(database: Database, path: string, error: unknown, what: string): CliError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "EEXIST" && what !== "folder") return new CliError(`${database.code}_file_exists`, `${path} already exists, and ${database.command} get never writes over a file. Choose another folder with --out, or remove the file first. Nothing was saved.`);
  const [why, fix] = code === "EEXIST" || code === "ENOTDIR" ? ["a file is in the way", "Give --out a folder, or a name nothing has yet."]
    : code === "ENOENT" ? ["its folder does not exist", "Give --out a folder that exists or can be made."]
    : code === "EACCES" || code === "EPERM" || code === "EROFS" ? ["this account may not write there", "Give --out a folder you can write to."]
    : code === "ENOSPC" ? ["the disk is full", "Free some space, or give --out a folder on another disk."]
    : ["it could not be written", "Check the path, then run the command again."];
  return new CliError(`${database.code}_unwritable`, `The ${what} was not written to ${path}: ${why}. ${fix} Nothing was saved.`);
}

/** One file of a `get`: where it goes, what it is called in a refusal, and how to fetch it. */
export interface Wanted { readonly row: { readonly name: string; readonly file: string; bytes: number }; readonly what: keyof typeof KINDS; readonly fetch: () => Promise<Buffer> }

/**
 * Saves every file of a `get` into one folder, or none of them.
 *
 * Every file is claimed with `wx` before the first one is asked for, so a name already
 * taken stops the run before anything is downloaded and a file already there, somebody's,
 * is never written over. Whatever goes wrong after that removes each file this run made, so
 * running it again is not refused by its own half-finished folder (stats --csv, the same rule).
 */
export async function saveAll(database: Database, directory: string, asked: readonly Wanted[], saying: string, output: Output): Promise<number> {
  // Whether this run made the folder, so a run that fails can take its own empty folder away again.
  let madeFolder = false;
  try { madeFolder = (await mkdir(directory, { recursive: true })) !== undefined; }
  catch (error) { throw fileRefusal(database, directory, error, "folder"); }
  const made: { file: string; handle: Awaited<ReturnType<typeof open>> | undefined }[] = [];
  try {
    for (const each of asked) {
      try { made.push({ file: each.row.file, handle: await open(each.row.file, "wx") }); }
      catch (error) { throw fileRefusal(database, each.row.file, error, each.what); }
    }
    output.emit({ type: "progress", stage: "download", message: `Downloading ${saying}` });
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
        } catch (error) { failure ??= error instanceof CliError ? error : fileRefusal(database, each.row.file, error, each.what); }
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
  return asked.reduce((sum, each) => sum + each.row.bytes, 0);
}
