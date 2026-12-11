import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lock } from "proper-lockfile";
import { LIMITS } from "@opengame/shared";
import { configDirectory } from "./credentials";
import { replaceFile } from "./files";

/**
 * What `opengame updates list` and `show` last showed of each entry: its revision, so a later
 * `edit` or `delete` can send "the entry as I read it" and the server refuses the change when
 * the entry has changed since (`update_changed_since_read`). Without this, an edit read the
 * entry again in its own first request and sent that, which protected nothing: words an agent
 * wrote against a `show` from ten minutes before still went over newer ones saved on the page.
 *
 * Kept beside the CLI's other files, by API origin and entry id, never in the project folder:
 * the entry is the account's, not the checkout's, and an agent may name a game with --game from
 * anywhere. A read it cannot keep, or a file it cannot read, only means the edit falls back to
 * the read it makes itself, as before. Old reads are dropped so the file stays small.
 *
 * Every change to the file holds its lock from the read to the write, as the credentials do.
 * Two commands that each loaded the file and saved it whole dropped each other's reads, and an
 * entry whose read was dropped could then be edited over words nobody saw (Greptile on
 * opengamehq/opengame#137). A change that cannot take the lock is not made: a read not kept is
 * the weaker check above, and a read not forgotten only makes the next edit refuse and show the
 * words, which is the safe way round.
 */

type Reads = Record<string, { revision: string; at: number }>;

const KEEP = 2000;
const STALE_MS = 90 * 24 * 60 * 60 * 1000;
const file = (directory?: string) => join(configDirectory(directory), "update-reads.json");
const key = (origin: string, updateId: string) => `${origin} ${updateId}`;

async function load(directory?: string): Promise<Reads> {
  try {
    const value = JSON.parse(await readFile(file(directory), "utf8")) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const reads: Reads = {};
    for (const [name, row] of Object.entries(value as Record<string, unknown>)) {
      const { revision, at } = (row ?? {}) as { revision?: unknown; at?: unknown };
      if (typeof revision === "string" && typeof at === "number" && Number.isFinite(at)) reads[name] = { revision, at };
    }
    return reads;
  } catch { return {}; }
}

/** The revision this machine last showed of one entry, or undefined. */
export async function lastRead(origin: string, updateId: string, directory?: string): Promise<string | undefined> {
  return (await load(directory))[key(origin, updateId)]?.revision;
}

/** Drop what this machine read of one entry, so the next change makes its own read. */
export async function forgetRead(origin: string, updateId: string, directory?: string): Promise<void> {
  try {
    await locked(directory, async () => {
      const reads = await load(directory), gone = key(origin, updateId);
      if (!Object.hasOwn(reads, gone)) return;
      await save(Object.fromEntries(Object.entries(reads).filter(([name]) => name !== gone)), directory);
    });
  } catch { /* nothing kept means nothing to forget */ }
}

/** Remember what was just shown. Never throws: a read it cannot keep is only a weaker check. */
export async function rememberReads(origin: string, entries: readonly { id: string; revision: string }[], now = Date.now(), directory?: string): Promise<void> {
  try {
    await locked(directory, async () => {
      const reads = await load(directory);
      for (const entry of entries) reads[key(origin, entry.id)] = { revision: entry.revision, at: now };
      const kept = Object.entries(reads).filter(([, row]) => now - row.at < STALE_MS).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP);
      await save(Object.fromEntries(kept), directory);
    });
  } catch { /* the next edit makes its own read */ }
}

/** Runs `change` holding the file's lock; throws when the lock could not be taken. */
async function locked(directory: string | undefined, change: () => Promise<void>): Promise<void> {
  await mkdir(configDirectory(directory), { recursive: true, mode: 0o700 });
  const release = await lock(file(directory), { realpath: false, stale: LIMITS.platform.credentials.lockStaleMs,
    retries: { retries: 40, minTimeout: 25, maxTimeout: 250 }, onCompromised: () => {} });
  try { await change(); } finally { await release(); }
}

async function save(reads: Reads, directory?: string): Promise<void> {
  await mkdir(configDirectory(directory), { recursive: true, mode: 0o700 });
  const target = file(directory), temporary = `${target}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(reads) + "\n", { mode: 0o600 });
    await replaceFile(temporary, target);
  } catch (error) { await rm(temporary, { force: true }).catch(() => {}); throw error; }
}
