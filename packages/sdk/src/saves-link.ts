/**
 * What saves and stats both need of the page they are in (src/saves.ts, src/stats.ts): who is
 * playing, the request that carries their session, and the moment the page is about to go.
 */
import { og, type OpenGameClient, type Result } from './index.js';
import { onPageGameDomain } from './game-domain.js';
import { devServer, type DevMode } from './saves-dev.js';
import { folder } from './stat-key.js';

declare const __SAVES_CONFIG__: { apiOrigin: string; timeoutMs: number; keepaliveBytesMax: number; uploadEveryMs: number; uploadPlayingMs: number };

export const fail = (error: string, reason?: string): { ok: false; error: string; reason?: string } => ({ ok: false, error, ...(reason ? { reason } : {}) });
/** A copy of `value` as a plain object, or empty, so a field read from it is only ever unknown. */
export const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
/** 128 random bits. getRandomValues also exists on plain HTTP, where randomUUID may not. */
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

/** Slowest upload waited for, in bytes a millisecond: 16 MB on a poor phone connection takes minutes
 *  and is still arriving. The id makes a second try after giving up harmless. */
const SLOWEST = 32;
/** The longest a doubling delay grows. Long enough to leave a struggling service alone. */
const DELAY_MAX = 300_000;

/** No key and no pointer for this long, and the next is somebody coming back. */
const IDLE_MS = 60_000;
/** A return is worth a question this long after the last one, or after the page began. */
const RETURNS_MS = 15_000;

/** Who is playing, as of now. */
export interface Who {
  /** The per-game player id, or null while OpenGame has not named one. */
  id: string | null;
  /** The key their copies in this browser are written under, and all those they may read. */
  key: string; keys: readonly string[];
  /** The id this browser had as a guest, when their token says this account claimed it. */
  guest: string | null;
  cloud: boolean; local: boolean; token: string | null; disposed: boolean;
}
/** `status` 0 is a request nobody answered. */
export type Reply = { status: number; retryMs: number | null; bytes: Uint8Array };
export type Send = { bytes: Uint8Array<ArrayBuffer>; type: string };

/** The claims of our own token. Not checked: og-api does that, and this decides only which copies in
 *  this browser the page may read, all of which its own script can read anyway. */
function claims(token: string | null): Record<string, unknown> {
  try { return record(JSON.parse(atob(token!.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')))); } catch { return {}; }
}

export class Link {
  readonly client: OpenGameClient = og;
  /** The page is going, or hidden and may never come back: whatever is unsent is sent now. */
  leaving = false;
  private backAt = -Infinity;
  /** Whether something made here at `at` is from the first moments after they came back: the game carrying
   *  on from where it was left, and not something they did instead of what they did elsewhere. */
  justBack(at: number) { return at >= this.backAt && at - this.backAt < RETURNS_MS; }
  /** The last key or pointer in this page. */
  private touchedAt = -Infinity;
  /** Whether somebody is at this page now, and not only looking at it. */
  touching() {
    return Date.now() - this.touchedAt < RETURNS_MS || this.pad();
  }
  private pad(): boolean {
    /* A pad has no events: it is read at the moment somebody asks. Only one laid out the standard way, whose first
       four axes are its sticks, since others rest with an axis or a button at one end. */
    try { return [...this.win?.navigator.getGamepads?.() ?? []].some(pad => pad?.mapping === 'standard' && (pad.buttons.some(button => button.pressed) || pad.axes.slice(0, 4).some(axis => Math.abs(axis) > 0.5))); } catch { return false; }
  }
  /**
   * When something may go again, the last having gone at `sent`. While somebody plays, what they do waits and
   * goes together: this browser has it already, and they are not on another device to miss it. The moment
   * they stop for a little, it goes, and once: a game that goes on changing by itself is not somebody playing.
   * Hiding the page, leaving it and `flush()` wait for none of this.
   */
  due(sent: number): number {
    const { uploadEveryMs: soon, uploadPlayingMs: spaced } = __SAVES_CONFIG__;
    if (sent < this.turnedAt) return sent;
    if (this.pad()) this.touchedAt = Date.now();
    return sent < this.touchedAt + soon ? Math.min(sent + spaced, Math.max(sent, this.touchedAt) + soon) : sent + spaced;
  }
  /** When they last turned from the game to something else on the page. */
  private turnedAt = -Infinity;
  private started = false;
  private heldOpen = 0;
  private read: { token: string | null; claims: Record<string, unknown> } = { token: null, claims: {} };
  private readonly said = new Set<string>();
  private dev: ReturnType<typeof devServer> | null | undefined;
  constructor(private readonly on: { person(): void; leave(): void; back(): void; returned(played: boolean): void }) {}

  /* A core from before saves has no `grant`, and is an older OpenGame page: saves stay in the browser. */
  private grant() { return this.client.grant?.() ?? { win: typeof window === 'undefined' ? undefined : window, local: false, token: null, generation: 0, held: false, disposed: false, manifest: async () => fail('unavailable') as Result<unknown> }; }
  get win() { return this.grant().win ?? (typeof window === 'undefined' ? undefined : window); }
  manifest() { return this.grant().manifest(); }
  /** The game is up and nobody has pressed Play: it boots under its poster, on every page that shows one. */
  waiting() { return this.grant().held === true; }
  /** Two games on one localhost are two games. Hosted, each has an origin of its own. */
  scope() { try { return this.grant().local ? `${folder(this.win!.location.href)}:` : ''; } catch { return ''; } }

  who(): Who {
    const { local, token, disposed } = this.grant(), { id, signedIn } = this.client.player, offered = this.client.capabilities.includes('saves');
    if (this.read.token !== token) this.read = { token, claims: claims(token) };
    const { aid, gst } = this.read.claims;
    const guest = local ? (signedIn ? 'dev-guest' : null) : aid === id && typeof gst === 'string' ? gst : null;
    /* A guest where cloud saves are not offered may be given a new id each visit (an embed is), so
       their copies are kept under '', this browser's guest. '?' is a page nobody has named a player
       on, whose copies nobody named may read. */
    const key = id === null ? '?' : signedIn || offered ? id : '';
    return { id, key, keys: id === null ? ['?'] : signedIn ? (guest ? [id, guest, ''] : [id]) : [id, ''], guest,
      cloud: !disposed && id !== null && (local ? this.pretend() !== null : offered && token !== null), local, token, disposed };
  }
  /** Whether what `owner` was playing is `who`'s to go on with: the same person, somebody this page
   *  had not been told the name of yet, or the guest this account was. */
  same(owner: string | null, who: Who) { return owner === null || owner === who.id || owner === who.guest; }

  /** Listeners wait for the first use: the injected SDK is in games that save nothing. */
  async ready(): Promise<void> {
    if (!this.started) {
      this.started = true;
      const win = this.win;
      const leave = () => { if (!this.leaving) { this.leaving = true; this.on.leave(); } };
      /* Back from another tab, another window or another device. Asked about once however many of the
         browser's events say it, and not by somebody only looking at the time. A page nobody left has
         no event of its own: the first movement after a while is somebody who may have been on their phone. */
      let away = Date.now(), touched = away;
      const returned = () => { const now = Date.now(); if (win?.document.visibilityState === 'hidden' || now - away < RETURNS_MS) return; away = this.backAt = now; this.on.returned(false); };
      const here = () => { const now = Date.now(), idle = now - touched; touched = this.touchedAt = now; if (idle >= IDLE_MS) returned(); };
      for (const event of ['pointermove', 'pointerdown', 'keydown']) win?.addEventListener(event, here, { capture: true, passive: true });
      // What is unsent goes up saying that this page is the one playing, so it hears of the return first.
      const back = () => { returned(); if (this.leaving) { this.leaving = false; this.on.back(); } };
      win?.addEventListener('focus', returned);
      win?.addEventListener('pagehide', leave); win?.addEventListener('pageshow', back);
      /* Whoever stops the game, closes the tab or follows a link takes the pointer out of it first, or the focus.
         What is waiting goes then, with the page still whole. Sent as its frame is taken away, Chrome now and then
         loses it (one in ten or so, traced 31 Dec 2026): it stays in this browser, and their phone has not got it. */
      const turned = () => { const now = Date.now(); if (now - this.turnedAt < __SAVES_CONFIG__.uploadEveryMs) return; this.turnedAt = now; this.on.leave(); };
      win?.addEventListener('blur', turned);
      win?.addEventListener('mouseout', event => { if (!event.relatedTarget) turned(); });
      win?.addEventListener('online', () => this.on.back());
      win?.document.addEventListener('visibilitychange', () => (win.document.visibilityState === 'hidden' ? leave() : back()));
      this.client.onParentMessage?.(data => {
        // The client reads the message after its listeners, so who is playing is asked once it has.
        if (data.type === 'session') void Promise.resolve().then(() => this.on.person());
        else if (data.type === 'play') void Promise.resolve().then(() => { away = Date.now(); this.on.returned(true); });
        // The page has rested the game. It may be about to close it.
        else if (data.type === 'activity' && data.active === false) this.on.leave();
      });
      // The local mock changes player with no message.
      this.client.player.onChange(() => this.on.person());
      await this.client.init();
      this.introduce();
      this.on.person();
    }
    await this.client.init();
  }

  /** Once, on a developer's own machine and nowhere a player looks. */
  tell(key: string, message: string) {
    if (!this.grant().local || this.said.has(key)) return;
    this.said.add(key);
    globalThis.console?.warn?.(`OpenGame: ${message}`);
  }
  private introduce() {
    if (!this.grant().local || this.pretend() || /jsdom|happy-?dom/i.test(this.win?.navigator?.userAgent ?? '')) return;
    globalThis.console?.info?.('OpenGame saves: kept in this browser. Add ?og-dev-saves=offline, conflict, moved or full to the address to try each.');
  }
  private pretend() {
    if (this.dev === undefined) {
      let mode: string | null = null;
      try { mode = new URL(this.win!.location.href).searchParams.get('og-dev-saves'); } catch { /* an opaque page has none */ }
      this.dev = mode && ['offline', 'conflict', 'moved', 'full'].includes(mode) ? devServer(mode as DevMode) : null;
    }
    return this.dev;
  }

  /** Whether a request with this much in it is one the browser finishes for a page that has gone. */
  outlives(size: number) { return size + this.heldOpen <= __SAVES_CONFIG__.keepaliveBytesMax; }
  async call(who: Who, method: 'GET' | 'POST', path: string, send?: Send): Promise<Reply> {
    const nobody: Reply = { status: 0, retryMs: null, bytes: new Uint8Array() };
    if (this.pretend() && who.local) return this.pretend()!(path, send?.bytes);
    if (this.win?.navigator?.onLine === false) return nobody;
    const size = send?.bytes.byteLength ?? 0, keepalive = size > 0 && this.outlives(size);
    const controller = new AbortController(), giveUp = (ms: number) => setTimeout(() => controller.abort(), ms);
    let timer = giveUp(2 * __SAVES_CONFIG__.timeoutMs + size / SLOWEST);
    if (keepalive) this.heldOpen += size;
    try {
      const response = await fetch(new URL(path, onPageGameDomain(__SAVES_CONFIG__.apiOrigin)), {
        /* No `cache: 'no-store'`. The answers say that themselves, and with it Chrome asks leave before every
           request (a preflight) although it was given a day's: twice the requests, and one more wait before each. */
        method, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal, keepalive,
        headers: { Authorization: `Bearer ${who.token}`, ...(send ? { 'Content-Type': send.type } : {}) }, ...(send ? { body: send.bytes } : {}) });
      clearTimeout(timer);
      timer = giveUp(2 * __SAVES_CONFIG__.timeoutMs + Number(response.headers.get('content-length') ?? 0) / SLOWEST);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const seconds = Number(response.headers.get('retry-after') ?? record(json(bytes)).retryAfter);
      return { status: response.status, retryMs: seconds > 0 ? seconds * 1000 : null, bytes };
    } catch { return nobody; }
    finally { clearTimeout(timer); if (keepalive) this.heldOpen -= size; }
  }
}

export const json = (bytes: Uint8Array): unknown => { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; } };

/** Whether asking again could go better: no connection, too many at once, or our fault. */
export const unanswered = (status: number) => status === 0 || status === 429 || status >= 500;

/** When to try again after `failures` in a row: as long as we were asked to wait, or a delay that
 *  doubles. Up to half as long again on top, so a thousand players do not come back together. */
export function delay(failures: number, retryMs: number | null): number {
  return (retryMs ?? Math.min(__SAVES_CONFIG__.uploadEveryMs * 2 ** failures, DELAY_MAX)) * (1 + Math.random() / 2);
}
