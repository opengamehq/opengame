import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { LIMITS } from "@opengame/shared";

/* ONE PARSE OF EACH PAGE AND EACH SCRIPT PER CHECK.

   Module paths, the engine findings and the desktop check each need the same few facts
   from every page and every script. Until 5 Dec 2026 each parsed for itself, so a page
   was parsed three times and its inline scripts three times more, and the check's memory
   and time were three times what one reading costs. `remembered` keeps what a reading
   found for as long as a check is running. The facts are small; the trees they came from
   are gone by the time the reading returns.

   KEYED BY A DIGEST OF THE TEXT, NEVER BY THE TEXT (6 Dec 2026). The first version used
   the text itself as the key of a Map. V8 hashes a string longer than 16,383 characters
   by its length alone, so long files of one length all landed in one bucket and every
   lookup compared text down the chain: 12,000 files of 17,000 characters that differed
   in their last 8 ran past the scan's 120 seconds, where the check before it took 10.
   An uploader chooses both the lengths and the contents, so the key is SHA-256 of the
   text, which nobody can make collide, over its UTF-16 code units, which is the whole
   string (UTF-8 would fold every lone surrogate into one character). It is read in
   slices so that hashing a 500 MB script does not first copy it. That is 58 ms for 64
   million characters, measured on Node 18 and on Node 22.

   Those imports are why the readers are Node's alone, as node-compression.ts already is.
   What a browser bundle takes from this package (engines.ts, native-build.ts) reaches
   neither.

   Scoped to a check, not kept for the life of the process: the CLI's worker and a test
   process both outlive one. Outside a check nothing is kept, so a rule called on its own
   (a unit test) reads afresh. A check is whatever runs inside one `sharingReadings`, found
   through Node's async context and not through a counter, so two checks going at once in
   one process each have their own readings and their own budget. A counter gave the
   second the first one's clock. */
const KEY_SLICE = 1 << 20;

function keyOf(text: string): string {
  const hash = createHash("sha256");
  for (let at = 0; at < text.length; at += KEY_SLICE) hash.update(text.slice(at, at + KEY_SLICE), "utf16le");
  return hash.digest("base64");
}

/* WHAT ONE CHECK MAY SPEND ON PARSING, IN ALL.

   Every bound on one page or one script is a bound on one file, and a bundle holds
   25,000. Ten scripts each just under the node bound took 110 to 119 seconds, measured,
   against the 120 the scan gives the whole check (platform.deploy.preflightTimeoutMs),
   and a check killed there is recorded as an outage of ours and the same bytes are
   tried twice more. So two things are counted across a run instead of within a file.

   `scriptNodes` is the syntax nodes acorn may make over every script of one check
   (script-source.ts counts them, a failed attempt in the module grammar included). It is
   the same number for the same bytes on any machine, so it is what should end a reading.

   `ms` is wall-clock time since the check began, and is the backstop for what no count
   covers: a slow machine, and pages, whose cost is their elements times how deep they
   nest. It is 60% of the scan's own timeout, read from the limits the scan reads, which
   leaves 48 seconds for the rules that read text and have no hook to stop in (the
   largest text-only inputs measured took 23). Once it is spent it stays spent: every
   reading still to come answers at once, so each rule sees one answer for a file.

   What a reader does with the answer is its own: a script is named in a warning and a
   page is refused, each by name (index.ts, module-paths.ts). Outside a run there is no
   clock, and a reading counts from nothing. */
export const RUN_BUDGET = {
  ms: Math.floor(LIMITS.platform.deploy.preflightTimeoutMs * 0.6),
  scriptNodes: 30_000_000,
};

export type Spending = { scriptNodes: number };

type Run = { started: number; outOfTime: boolean; spending: Spending; stores: Map<object, Map<string, unknown>> };
const running = new AsyncLocalStorage<Run>();
let clock = () => performance.now();
let budgetMs = RUN_BUDGET.ms;

export function remembered<T>(read: (text: string) => T): (text: string) => T {
  const reader = {};
  return (text) => {
    const run = running.getStore();
    if (!run) return read(text);
    let store = run.stores.get(reader) as Map<string, T> | undefined;
    if (!store) run.stores.set(reader, store = new Map());
    const key = keyOf(text);
    if (!store.has(key)) store.set(key, read(text));
    return store.get(key)!;
  };
}

/** What this check has spent so far. Outside a check, a count that starts from nothing. */
export const runSpending = (): Spending => running.getStore()?.spending ?? { scriptNodes: 0 };

/** Whether the check has used its time. Asked every few hundred nodes or elements, not
 * on each: the clock costs more than making a node does. */
export function runOutOfTime(): boolean {
  const run = running.getStore();
  if (!run) return false;
  return run.outOfTime ||= clock() - run.started > budgetMs;
}

/** One check. Called inside another (platformPreflight calls preflight), it is the same one. */
export function sharingReadings<T>(work: () => Promise<T>): Promise<T> {
  if (running.getStore()) return work();
  return running.run({ started: clock(), outOfTime: false, spending: { scriptNodes: 0 }, stores: new Map() }, work);
}

/** For tests: a clock to read and a budget in its units, until the returned function is
 * called. A test cannot wait 72 seconds for the real one. */
export function withRunClock(now: () => number, ms: number): () => void {
  clock = now; budgetMs = ms;
  return () => { clock = () => performance.now(); budgetMs = RUN_BUDGET.ms; };
}
