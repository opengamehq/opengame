/**
 * The copy of a save that stays in this browser (docs/cloud-saves.md; src/saves.ts is the only caller).
 *
 * ONE KEY FOR EACH PAGE, SLOT AND PLAYER. Two tabs of one game are two writers, and with one shared
 * key the idle tab's autosave would replace what the other had not sent yet. A page writes only its
 * own copy, so no lock is needed, and `load()` reads them all and takes the newest.
 *
 * TWO PLACES, BECAUSE NEITHER DOES BOTH JOBS. localStorage is written before `setItem` returns, so
 * a save made as the tab closes is kept, but it holds about 5 MB for the whole game, the game's own
 * keys included. IndexedDB holds as much as anybody saves and answers later, and a page that closes
 * first may take the write with it. So a save small enough to be sent as the page closes goes to
 * localStorage, a larger one goes to IndexedDB, and while the page is closing localStorage takes up to
 * `inlineBytesMax`. A reader takes both together, and `n`, which only rises within a page, says which
 * of one writer's two is the newer, so nothing has to keep the places in step.
 */
declare const __SAVES_CONFIG__: { keepaliveBytesMax: number; inlineBytesMax: number; timeoutMs: number };

export type Body = string | Uint8Array;
export type Kind = 'json' | 'bytes' | 'empty';
export interface Copy {
  player: string; slot: string; writer: string;
  /** Rises with each save this writer made. */
  n: number;
  /** The rev this was made from, and the SHA-256 of that rev's bytes when we know it. */
  base: number | null; baseSha: string | null;
  /** The other line of play this save took in, until the cloud has accepted it. */
  merges: number | null;
  /** The id the next upload from `base` uses. It changes only when an upload is answered. */
  id: string;
  /** The uploads this one follows whose answers had not come, the last sent first. Whichever of them the cloud has, this
   *  was made from; when it has none, this was made from `base` as they were. */
  after?: readonly string[];
  /** The cloud does not have these bytes yet. */
  pending: boolean;
  format: number; kind: Kind; label: string | null; at: number;
  /** Another save took this one's place, and it is here on its way to the history. Never loaded or merged. */
  aside?: true;
}
/** A copy as it was found: its key, and its body when that came with it. */
export interface Found extends Copy { key: string; body?: Body }

const LOCAL = 'og:saves:1:', DB = 'opengame-saves', HEADS = 'heads', BODIES = 'bodies';
const latin = (bytes: Uint8Array) => {
  let text = '';
  // In pieces, because a call takes a bounded number of arguments.
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return text;
};
const done = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
  transaction.oncomplete = () => resolve();
  transaction.onabort = transaction.onerror = () => reject(transaction.error);
  /* Committed now rather than once the browser sees no more requests are coming, which it cannot
     see for a page that has gone. */
  try { transaction.commit?.(); } catch { /* it commits by itself */ }
});
const result = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

export class SaveStore {
  private opened: Promise<IDBDatabase> | null = null;
  /** `scope` keeps two games apart when they share an origin, as they do on a developer's machine. */
  constructor(private readonly win: () => Window | undefined, private readonly scope: () => string) {}

  key(copy: Pick<Copy, 'player' | 'slot' | 'writer'>) { return `${this.prefix(copy.player, copy.slot)}${copy.writer}`; }
  private prefix(player: string, slot?: string) { return `${this.scope()}${encodeURIComponent(player)}/${slot === undefined ? '' : `${slot}/`}`; }
  /** Reading the property throws where storage is blocked. */
  private local(): Storage | null { try { return this.win()?.localStorage ?? null; } catch { return null; } }
  private db(): Promise<IDBDatabase> {
    return this.opened ??= new Promise((resolve, reject) => {
      const request = (this.win()?.indexedDB ?? indexedDB).open(DB, 1);
      request.onupgradeneeded = () => { for (const name of [HEADS, BODIES]) request.result.createObjectStore(name); };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        // Another tab may delete or upgrade it, and the next write then opens it again.
        request.result.onversionchange = () => { request.result.close(); this.opened = null; };
        request.result.onclose = () => { this.opened = null; };
        resolve(request.result);
      };
      // Some Safari versions never answer an open. A game must not wait for ever to start.
      setTimeout(() => reject(new Error('storage_timeout')), __SAVES_CONFIG__.timeoutMs);
    });
  }

  private parse(key: string, raw: string | null): Found | null {
    try {
      const end = raw!.indexOf('\n'), head = JSON.parse(raw!.slice(0, end)) as Copy, text = raw!.slice(end + 1);
      return { ...head, key, body: head.kind === 'bytes' ? Uint8Array.from(text, letter => letter.charCodeAt(0)) : text };
    } catch { return null; }
  }
  /** Every copy these players have here, of one slot or of all. */
  async list(players: readonly string[], slot?: string): Promise<Found[]> {
    const found = new Map<string, Found>(), local = this.local();
    const add = (copy: Found | null) => { if (copy && !(found.get(copy.key)?.n! >= copy.n)) found.set(copy.key, copy); };
    for (const player of players) {
      const prefix = this.prefix(player, slot);
      try {
        for (let i = 0; i < local!.length; i++) {
          const name = local!.key(i)!;
          if (name.startsWith(LOCAL + prefix)) add(this.parse(name.slice(LOCAL.length), local!.getItem(name)));
        }
      } catch { /* blocked: what IndexedDB has is all there is */ }
      try {
        const heads = (await this.db()).transaction(HEADS).objectStore(HEADS);
        for (const head of await result(heads.getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`))) as Copy[]) add({ ...head, key: this.key(head) });
      } catch { /* blocked or absent */ }
    }
    return [...found.values()];
  }
  async body(copy: Found): Promise<Body | null> {
    if (copy.body !== undefined) return copy.body;
    if (copy.kind === 'empty') return '';
    try { return await result((await this.db()).transaction(BODIES).objectStore(BODIES).get(copy.key)) as Body ?? null; } catch { return null; }
  }

  /** Resolves to whether this browser has it. Written before this returns when it is small, or when
   *  the page is `closing` and it fits. */
  write(copy: Copy, body: Body, closing: boolean): Promise<boolean> {
    const key = this.key(copy), size = body.length;
    if (size <= (closing ? __SAVES_CONFIG__.inlineBytesMax : __SAVES_CONFIG__.keepaliveBytesMax)) {
      try {
        this.local()!.setItem(LOCAL + key, `${JSON.stringify(copy)}\n${typeof body === 'string' ? body : latin(body)}`);
        if (this.opened) void this.drop(key);
        return Promise.resolve(true);
      } catch { /* full or blocked: IndexedDB may have room */ }
    }
    return (async () => {
      try {
        const transaction = (await this.db()).transaction([HEADS, BODIES], 'readwrite');
        transaction.objectStore(HEADS).put(copy, key);
        transaction.objectStore(BODIES).put(body, key);
        await done(transaction);
        const older = this.parse(key, this.local()?.getItem(LOCAL + key) ?? null);
        if (older && older.n <= copy.n) this.local()!.removeItem(LOCAL + key);
        return true;
      } catch { return false; }
    })();
  }
  /** What is known about a copy changed and its body did not. */
  async mark(copy: Copy): Promise<void> {
    const key = this.key(copy);
    try {
      const local = this.local(), raw = local?.getItem(LOCAL + key), held = raw ? this.parse(key, raw) : null;
      if (held?.n === copy.n) return local!.setItem(LOCAL + key, JSON.stringify(copy) + raw!.slice(raw!.indexOf('\n')));
    } catch { /* fall through */ }
    try {
      const transaction = (await this.db()).transaction(HEADS, 'readwrite'), heads = transaction.objectStore(HEADS);
      // Only over the same save: a newer one may have been written since this was asked for.
      const held = heads.get(key);
      held.onsuccess = () => { if ((held.result as Copy | undefined)?.n === copy.n) heads.put(copy, key); };
      await new Promise(resolve => { transaction.oncomplete = transaction.onabort = resolve; });
    } catch { /* it is only sent again, under the same id */ }
  }
  async remove(key: string): Promise<void> {
    try { this.local()?.removeItem(LOCAL + key); } catch { /* blocked */ }
    await this.drop(key);
  }
  private async drop(key: string): Promise<void> {
    try {
      const transaction = (await this.db()).transaction([HEADS, BODIES], 'readwrite');
      transaction.objectStore(HEADS).delete(key); transaction.objectStore(BODIES).delete(key);
      await done(transaction);
    } catch { /* nothing there */ }
  }
}
