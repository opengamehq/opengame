import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { configDirectory } from "./credentials";
import { replaceFile } from "./files";
import type { CliEvent } from "@opengame/protocol";
import type { Output } from "./output";
import { CLI_PACKAGE } from "./registry-release";
import { CLI_VERSION, olderThan } from "./version";

/**
 * "A newer CLI is out" after `opengame deploy`, `publish`, `status`, `submit` and `--version`.
 * On 9 Dec 2026 0.13.16 fixed uploads that stalled on a quiet connection, and the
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
 * WHO SEES IT. Everybody who has not turned it off with NO_UPDATE_NOTIFIER or
 * OPENGAME_UPDATE_NOTICE=0. A person, a pipe and an agent reading text get one line on stderr
 * after everything else. JSON gets a `cli_update_available` notice with the two versions and
 * the install command: inside the one object's `notices` when the answer arrived before the
 * result (a deploy always does), and otherwise as one JSON line on stderr after it; --jsonl
 * gets it as an event before the result, or on stderr the same way when it arrives later, so
 * the result or the error stays the last event on stdout. Until 11 Dec 2026
 * agents, CI and JSON were never told, and the creators still on a CLI that misreported a
 * publish were driving it through agents.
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

export type UpdateCheckOptions = { env?: NodeJS.ProcessEnv; directory?: string; now?: number;
  fetchLatest?: Fetcher; timeoutMs?: number };

/** Whether this run may ask npm at all: unless it was turned off, by this CLI's switch or the
 * one most CLIs read. */
export function updateCheckWanted({ env = process.env }: UpdateCheckOptions = {}): boolean {
  return env.NO_UPDATE_NOTIFIER === undefined && env.OPENGAME_UPDATE_NOTICE !== "0";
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

/** The notice an agent or a JSON reader gets: the line, the two versions and the command that
 * installs the newer one, or null when this CLI is the latest. */
export function updateNoticeEvent(latest: string | null, current = CLI_VERSION): Extract<CliEvent, { type: "notice" }> | null {
  const message = updateNoticeLine(latest, current);
  return message && latest ? { type: "notice", code: "cli_update_available", message, current, latest, command: `npm i -g ${CLI_PACKAGE}` } : null;
}

/** Starts the check for this run; null when this run should not ask (updateCheckWanted). */
export function startUpdateCheck(options: UpdateCheckOptions = {}): Promise<string | null> | null {
  if (!updateCheckWanted(options)) return null;
  return latestCliVersion(options).catch(() => null);
}

/**
 * Hands the answer to the run's output as it arrives, so the one JSON object a command prints
 * can carry it (Output.holdNotice). Never throws.
 */
export function offerUpdateNotice(check: Promise<string | null> | null, output: Pick<Output, "holdNotice">): void {
  void check?.then(latest => { const event = updateNoticeEvent(latest); if (event) output.holdNotice(event); }, () => {});
}

/**
 * Said at the end of the run, once: to JSON as a late notice when the result went out without
 * it, and to everyone else as the line on stderr. Never throws.
 */
export async function finishUpdateNotice(check: Promise<string | null> | null, output: Pick<Output, "json" | "noticeHeld">,
  write = (line: string) => process.stderr.write(line + "\n")): Promise<void> {
  if (!check) return;
  try {
    const event = updateNoticeEvent(await check);
    if (!event) return;
    if (!output.json) { write(event.message); return; }
    /* Never stdout once the command has answered, under --jsonl too: the last event there is
       the result or the error, which scripts read as the outcome (Greptile on
       opengamehq/opengame#136). So a late answer is one JSON line on stderr in both modes. */
    if (!output.noticeHeld(event.code)) write(JSON.stringify(event));
  } catch { /* the notice is optional */ }
}
