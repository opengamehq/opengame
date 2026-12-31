/**
 * `?og-dev-saves=`: OpenGame's side of a save, pretended, so a developer can meet each state on
 * their own machine and see what their game does about it. The rules are the real ones, cut down to
 * one slot's head and fork, and the SDK in front of them is the one players get. Kept in memory:
 * loading the page again begins again from this browser's copy.
 *
 * - `offline`: nobody answers.
 * - `full`: the player has no room left.
 * - `moved`: another page has begun playing, from the second save on.
 * - `conflict`: another device saved in between, from the second save on, once for each slot.
 */
import { decodeSave, encodeSave } from '@opengame/shared/saves';
import type { Reply } from './saves-link.js';

declare const __SAVES_CONFIG__: { headerBytesMax: number; guestBytesMax: number };
export type DevMode = 'offline' | 'conflict' | 'moved' | 'full';
type Row = { meta: Record<string, unknown> & { rev: number }; bytes: Uint8Array };

export function devServer(mode: DevMode): (path: string, body?: Uint8Array) => Promise<Reply> {
  const slots = new Map<string, { head: Row; fork: Row | null; met: boolean }>();
  let rev = 0;
  const reply = (status: number, bytes: Uint8Array): Reply => ({ status, retryMs: null, bytes });
  const say = (status: number, value: unknown) => reply(status, new TextEncoder().encode(JSON.stringify(value)));
  const row = (slot: string, header: Record<string, unknown>, bytes: Uint8Array, why: string | null, device = 'This browser'): Row => ({ bytes, meta: { slot, rev: ++rev, parent: header.base ?? null,
    format: header.format, label: header.label ?? null, kind: header.kind, bytes: bytes.length, build: 'dev', device, at: new Date().toISOString(), why, here: device === 'This browser' } });
  return async (path, body) => {
    const [, slot, action] = /^\/v1\/saves\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [], held = slots.get(slot!);
    if (mode === 'offline') return reply(0, new Uint8Array());
    if (!slot) return say(200, { slots: [...slots.values()].map(each => each.head.meta), bytes: 0, bytesMax: __SAVES_CONFIG__.guestBytesMax, signedIn: false });
    if (action === 'load') return reply(200, encodeSave({ save: held?.head.meta ?? null, fork: held?.fork?.meta ?? null, erasedAt: null }, held?.head.bytes));
    if (action === 'fork') return held?.fork ? reply(200, encodeSave({ save: held.fork.meta }, held.fork.bytes)) : say(404, { error: 'not_found' });
    const read = decodeSave(body!, __SAVES_CONFIG__)!, { header, bytes } = read;
    if (mode === 'full') return say(413, { error: 'quota', bytes: __SAVES_CONFIG__.guestBytesMax + bytes.length, bytesMax: __SAVES_CONFIG__.guestBytesMax });
    const ok = (saved: Row) => say(200, { ok: true, save: saved.meta, duplicate: false, unchanged: false });
    if (!held) { const head = row(slot, header, bytes, null); slots.set(slot, { head, fork: null, met: false }); return ok(head); }
    if (mode === 'moved' && !header.takeover) return say(409, { error: 'moved', reason: 'playing', head: held.head.meta });
    if (mode === 'conflict' && !held.met) {
      held.met = true;
      held.head = row(slot, { ...held.head.meta, base: held.head.meta.rev, label: 'Played on another device' }, held.head.bytes, null, 'Another device');
    }
    if (header.base === held.head.meta.rev) { held.head = row(slot, header, bytes, null); if (header.merges || !header.joins) held.fork = null; return ok(held.head); }
    // A game with no merge() goes on from the save that is here.
    if (!header.joins) return say(409, { error: 'conflict', head: held.head.meta, fork: null });
    const extends_ = held.fork !== null && header.base === held.fork.meta.rev;
    held.fork = row(slot, header, bytes, 'fork');
    return extends_ ? ok(held.fork) : say(409, { error: 'conflict', head: held.head.meta, fork: held.fork.meta });
  };
}
