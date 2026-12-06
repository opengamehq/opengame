/* ONE PARSE OF EACH PAGE AND EACH SCRIPT PER CHECK.

   Module paths, the engine findings and the desktop check each need the same few facts
   from every page and every script. Until 5 Dec 2026 each parsed for itself, so a page
   was parsed three times and its inline scripts three times more, and the check's memory
   and time were three times what one reading costs. `remembered` keeps what a reading
   found, keyed by the text it read, for as long as a check is running. The facts are
   small; the trees they came from are gone by the time the reading returns.

   Scoped to a run, not kept for the life of the process: the key is the file's text, and
   the CLI's worker and a test process both outlive one check. Outside a run nothing is
   kept, so a rule called on its own (a unit test) reads afresh. Two checks at once share
   the store, which is safe because a reading depends on nothing but its text. */
let runs = 0;
const stores: Map<string, unknown>[] = [];

export function remembered<T>(read: (text: string) => T): (text: string) => T {
  const store = new Map<string, T>();
  stores.push(store);
  return (text) => {
    if (!runs) return read(text);
    if (!store.has(text)) store.set(text, read(text));
    return store.get(text)!;
  };
}

export async function sharingReadings<T>(work: () => Promise<T>): Promise<T> {
  runs++;
  try { return await work(); }
  finally { if (!--runs) for (const store of stores) store.clear(); }
}
