import { useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import { Context } from './context.js';

const unavailable = () => ({ ok: false, error: 'unavailable' });

export function useOpenGame() {
  const value = useContext(Context);
  if (!value) throw new Error('Wrap the game in OpenGameProvider.');
  return value;
}
export function usePlayer() { return useOpenGame().player; }

/** One slot of the player's progress, or null until the SDK is there. The same name is the same slot
 * however many components ask, so give `options` from outside the component or from one place. */
export function useSaveSlot(name, options) {
  const { client } = useOpenGame();
  // Options are read once for each name: `upgrade` and `merge` written inline are new functions every render.
  return useMemo(() => client?.saves?.slot(name, options) ?? null, [client, name]);
}
const noStats = Object.freeze({ add: unavailable, max: unavailable, min: unavailable, set: unavailable,
  get: () => Promise.resolve(unavailable()), flush: () => Promise.resolve(unavailable()), onChange: () => () => {} });
const none = Object.freeze({});
const nothing = () => {};
/* What each SDK said last, so a component that mounts later starts from it and not from nothing. */
const latest = new WeakMap();

/** The calls that change the player's stats, and `values`, what they are now. The component renders again
 * when one changes: here, on another device or because the game's server changed it. */
export function useStats() {
  const stats = useOpenGame().client?.stats ?? noStats;
  const subscribe = useCallback(tell => stats.onChange?.(values => { latest.set(stats, values); tell(); }) ?? nothing, [stats]);
  const values = useSyncExternalStore(subscribe, () => latest.get(stats) ?? none, () => none);
  return useMemo(() => ({ ...stats, values }), [stats, values]);
}

/** Reads are explicit, so a render or Strict Mode replay cannot submit a score. */
export function useLeaderboard(key) {
  const { client } = useOpenGame();
  return useMemo(() => ({
    submit: (score, meta) => client?.leaderboard(key).submit(score, meta) ?? Promise.resolve(unavailable()),
    top: options => client?.leaderboard(key).top(options) ?? Promise.resolve(unavailable()),
    me: () => client?.leaderboard(key).me() ?? Promise.resolve(unavailable()),
    around: () => client?.leaderboard(key).around() ?? Promise.resolve(unavailable()),
  }), [client, key]);
}
