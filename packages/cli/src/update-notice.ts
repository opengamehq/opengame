import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { configDirectory } from "./credentials";
import { flagSet } from "./env";
import { replaceFile } from "./files";
import { agentMode } from "./output";
import { CLI_PACKAGE } from "./registry-release";
import { CLI_VERSION, olderThan } from "./version";

/**
 * "A newer CLI is out" after `opengame deploy` and `opengame --version`, for a person at a
 * terminal. On 9 Dec 2026 0.13.16 fixed uploads that stalled on a quiet connection, and the
 * creators who needed it were on 0.13.15 and earlier with nothing telling them a fix existed.
 *
 * WHERE THE VERSION COMES FROM. npm's dist-tags for the package, the same registry `opengame
 * upgrade` installs from, rather than a field in the server's answer: the server's package
 * name is an environment variable the team sets by hand (cli-package.ts) and can lag npm,
 * `--version` asks the server nothing, and npm's `latest` is by definition what
 * a global npm install of the package would install.
 *
 * WHAT IT COSTS. At most one request a day: the answer is kept in the CLI's config folder
 * (update-check.json) for CHECK_EVERY_MS, and a failed ask is kept too, so a machine with no
 * network tries once a day and not on every command. The request starts when the command
 * does and has CHECK_TIMEOUT_MS, so a deploy, which takes longer than that, never waits on
 * it; only a command that is over sooner (`--version`, a deploy refused at once) can wait,
 * once a day, for at most that long. Any failure is silence: no network, a proxy that
 * refuses, an unwritable folder, an answer that does not parse.
 *
 * WHO SEES IT. A person at a terminal only. JSON output, a pipe, CI, an agent shell
 * (agentMode), NO_UPDATE_NOTIFIER and OPENGAME_UPDATE_NOTICE=0 neither ask npm nor print.
 * The line goes to stderr after everything else, so it is never part of a result.
 */
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
/* A cold request to the registry, DNS and TLS included, took 0.6 s from a Mac on home broadband
   and 1.2 to 1.8 s from a fleet host behind a slow exit node on 9 Dec 2026. */
export const CHECK_TIMEOUT_MS = 3000;
const DIST_TAGS = "https://registry.npmjs.org/-/package/@opengamehq%2fcli/dist-tags";
const ANSWER_BYTES_MAX = 16 * 1024;
const RELEASE = /^\d+\.\d+\.\d+$/;

type Cache = { checkedAt: number; latest: string | null };
type Fetcher = (signal: AbortSignal) => Promise<unknown>;

export type UpdateCheckOptions = { env?: NodeJS.ProcessEnv; tty?: boolean; json?: boolean; directory?: string; now?: number;
  fetchLatest?: Fetcher; timeoutMs?: number };

/** Whether this run may ask npm and print the line at all. */
export function updateNoticeWanted({ env = process.env, tty = process.stdout.isTTY === true && process.stderr.isTTY === true, json = false }: UpdateCheckOptions = {}): boolean {
  if (json || !tty || agentMode(env, tty)) return false;
  if (flagSet(env.CI) || env.NO_UPDATE_NOTIFIER !== undefined) return false;
  return env.OPENGAME_UPDATE_NOTICE !== "0";
}

const cacheFile = (directory?: string) => join(configDirectory(directory), "update-check.json");

async function readCache(directory?: string): Promise<Cache | null> {
  try {
    const value = JSON.parse(await readFile(cacheFile(directory), "utf8")) as Partial<Cache>;
    if (typeof value.checkedAt !== "number" || !Number.isFinite(value.checkedAt)) return null;
    return { checkedAt: value.checkedAt, latest: typeof value.latest === "string" && RELEASE.test(value.latest) ? value.latest : null };
  } catch { return null; }
}

async function writeCache(cache: Cache, directory?: string): Promise<void> {
  try {
    await mkdir(configDirectory(directory), { recursive: true, mode: 0o700 });
    const file = cacheFile(directory), temporary = `${file}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(cache) + "\n", { mode: 0o600 });
      await replaceFile(temporary, file);
    } catch (error) { await rm(temporary, { force: true }).catch(() => {}); throw error; }
  } catch { /* a folder it cannot write only means asking again next time */ }
}

/** npm's dist-tags answer, read through the same proxy settings as the CLI's API requests. */
async function fetchDistTags(signal: AbortSignal): Promise<unknown> {
  const { EnvHttpProxyAgent, fetch } = await import("undici");
  const dispatcher = new EnvHttpProxyAgent();
  try {
    const response = await fetch(DIST_TAGS, { dispatcher, redirect: "error", signal, headers: { accept: "application/json" } });
    if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > ANSWER_BYTES_MAX) return null;
      chunks.push(Buffer.from(chunk));
    }
    return JSON.parse(Buffer.concat(chunks, length).toString("utf8"));
  } finally { await dispatcher.close().catch(() => {}); }
}

/**
 * npm's latest version, from the day's saved answer or one request. Null when it is not
 * known. Never throws and never runs past the timeout.
 */
export async function latestCliVersion({ directory, now = Date.now(), fetchLatest = fetchDistTags, timeoutMs = CHECK_TIMEOUT_MS }: UpdateCheckOptions = {}): Promise<string | null> {
  const cache = await readCache(directory);
  // A saved time in the future (a clock set back) counts as stale, so it cannot silence the check.
  if (cache && cache.checkedAt <= now && now - cache.checkedAt < CHECK_EVERY_MS) return cache.latest;
  let latest: string | null = null;
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const answer = await Promise.race([fetchLatest(controller.signal),
      new Promise<null>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null); }, timeoutMs); })]);
    const tag = (answer as { latest?: unknown } | null)?.latest;
    if (typeof tag === "string" && RELEASE.test(tag)) latest = tag;
  } catch { latest = null; }
  finally { clearTimeout(timer); }
  await writeCache({ checkedAt: now, latest: latest ?? cache?.latest ?? null }, directory);
  return latest ?? cache?.latest ?? null;
}

/** The one line, or null when this CLI is the latest or newer. */
export function updateNoticeLine(latest: string | null, current = CLI_VERSION): string | null {
  if (!latest || !RELEASE.test(latest) || !olderThan(current, latest)) return null;
  return `OpenGame CLI ${latest} is out (this is ${current}). Update with: npm i -g ${CLI_PACKAGE}`;
}

/** Starts the check for this run; null when this run should not ask (updateNoticeWanted). */
export function startUpdateCheck(options: UpdateCheckOptions = {}): Promise<string | null> | null {
  if (!updateNoticeWanted(options)) return null;
  return latestCliVersion(options).catch(() => null);
}

/** Prints the line to stderr if the check found a newer version. Never throws. */
export async function printUpdateNotice(check: Promise<string | null> | null, write = (line: string) => process.stderr.write(line + "\n")): Promise<void> {
  if (!check) return;
  try {
    const line = updateNoticeLine(await check);
    if (line) write(line);
  } catch { /* the notice is optional */ }
}
