import type { Achievement, AchievementUnlock, Environment, InitOptions, LeaderboardPage, OpenGameGlobal, Player, Properties, Result, ScoreEntry, SaveInfo, SaveSlot, ScoreMeta, ScoreReceipt, SlotOptions, Stats } from './types';

const failed = (error: string): Result<never> => ({ ok: false, error });
const success = <T>(value: T): Result<T> => ({ ok: true, value });
export type ServiceState = Readonly<{
  status: 'idle' | 'loading' | 'ready' | 'unavailable' | 'disposed';
  environment: Environment | null; player: Player | null; paused: boolean; muted: boolean; fullscreen: boolean;
}>;

/** Owns only its listeners. The SDK's singleton outlives scene changes. */
export class OpenGameServices {
  private sdk: OpenGameGlobal | null = null;
  private initialization: Promise<Result<Environment>> | null = null;
  private disposed = false;
  private readonly subscriptions: (() => void)[] = [];
  private readonly listening: (() => void)[] = [];
  private readonly observers = new Set<(state: ServiceState) => void>();
  private value: ServiceState = { status: 'idle', environment: null, player: null, paused: false, muted: false, fullscreen: false };
  get state(): ServiceState { return Object.freeze({ ...this.value, environment: this.sdk?.env ?? null }); }
  /** The SDK has no environment event; the bootstrap calls this each frame. */
  refreshEnvironment(): void {
    if (this.disposed || !this.sdk || this.sdk.env === this.value.environment) return;
    this.update({ environment: this.sdk.env });
  }
  observe(listener: (state: ServiceState) => void): () => void {
    if (this.disposed) return () => {};
    this.observers.add(listener);
    this.notify(listener);
    return () => { this.observers.delete(listener); };
  }
  private notify(listener: (state: ServiceState) => void): void {
    try { void Promise.resolve(listener(this.state)).catch(() => {}); } catch { /* Keep engine listeners isolated. */ }
  }
  private update(change: Partial<ServiceState>): void {
    this.value = Object.freeze({ ...this.value, ...change });
    for (const listener of this.observers) this.notify(listener);
  }
  failure(error: unknown): Result<never> {
    // Only this facade's own refusals carry a code worth passing on. Anything else the
    // SDK throws is reported as invalid_request, so no raw exception detail reaches game events.
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
    if (code === 'disposed' || code === 'unavailable') return failed(code);
    return failed(this.disposed ? 'disposed' : 'invalid_request');
  }
  private requireSDK(): OpenGameGlobal {
    if (this.disposed) throw { code: 'disposed' };
    if (!this.sdk) throw { code: 'unavailable' };
    return this.sdk;
  }
  init(options?: InitOptions): Promise<Result<Environment>> {
    if (this.disposed) return Promise.resolve(failed('disposed'));
    if (this.initialization) return this.initialization;
    const sdk = (globalThis as typeof globalThis & { OpenGame?: OpenGameGlobal }).OpenGame;
    if (!sdk?.init) {
      this.update({ status: 'unavailable' });
      return Promise.resolve(failed('unavailable'));
    }
    this.sdk = sdk;
    let settle!: (result: Result<Environment>) => void;
    this.initialization = new Promise(resolve => { settle = resolve; });
    const attach = (register: () => () => void): void => {
      if (this.disposed) return;
      const off = register();
      if (this.disposed) off(); else this.subscriptions.push(off);
    };
    void this.call<Environment>(() => {
      // Before any observer runs: the SDK keeps the options of the first call to reach it.
      const started = sdk.init(options);
      this.update({ status: 'loading' });
      attach(() => sdk.player.onChange(player => this.update({ player })));
      attach(() => sdk.onPause(paused => this.update({ paused })));
      attach(() => sdk.audio.onHostMute(muted => this.update({ muted })));
      attach(() => sdk.fullscreen.onChange(fullscreen => this.update({ fullscreen })));
      if (this.disposed) return failed('disposed');
      return started.then(environment => {
        if (this.disposed) return failed('disposed');
        this.update({ status: 'ready', environment: sdk.env });
        return success(environment);
      });
    }).then(result => {
      if (!result.ok && !this.disposed) {
        for (const off of this.subscriptions.splice(0)) off();
        this.update({ status: 'unavailable' });
      }
      settle(result);
    });
    return this.initialization;
  }
  private call<T>(action: () => Result<T> | Promise<Result<T>>): Promise<Result<T>> {
    // Invoke on this stack to preserve activation for links/fullscreen/sign-in.
    if (this.disposed) return Promise.resolve(failed('disposed'));
    try {
      return Promise.resolve(action()).then(result => this.disposed ? failed('disposed') : result, error => this.failure(error));
    } catch (error) { return Promise.resolve(this.failure(error)); }
  }
  ready(): Result {
    if (this.disposed) return failed('disposed');
    if (this.state.status !== 'ready') return failed('unavailable');
    this.requireSDK().ready();
    return success(undefined);
  }
  track(name: string, props?: Properties): Promise<Result> { return this.call(() => this.requireSDK().track(name, props)); }
  signIn(): Promise<Result> { return this.call(() => this.requireSDK().player.requestSignIn()); }
  fullscreen(): Promise<Result> { return this.call(() => this.requireSDK().fullscreen.request()); }
  openLink(url: string): Promise<Result> { return this.call(() => this.requireSDK().openLink(url)); }
  submit(key: string, score: number, meta?: ScoreMeta): Promise<Result<ScoreReceipt>> { return this.call(() => this.requireSDK().leaderboard(key).submit(score, meta)); }
  top(key: string, limit?: number): Promise<Result<LeaderboardPage>> { return this.call(() => this.requireSDK().leaderboard(key).top(limit === undefined ? undefined : { limit })); }
  me(key: string): Promise<Result<ScoreEntry | null>> { return this.call(() => this.requireSDK().leaderboard(key).me()); }
  around(key: string): Promise<Result<LeaderboardPage>> { return this.call(() => this.requireSDK().leaderboard(key).around()); }
  // Ids are declared in opengame.json. An unlock is the game's claim, labelled game_reported.
  unlockAchievement(id: string): Promise<Result<AchievementUnlock>> { return this.call(() => this.requireSDK().achievements.unlock(id)); }
  achievements(): Promise<Result<Achievement[]>> { return this.call(() => this.requireSDK().achievements.list()); }
  /** One slot of the player's progress, or null without an SDK that has saves. It is the SDK's own and
   * outlives this scene, so remove what you add with `onReplace` and `onStatus`. */
  saveSlot<T = unknown>(name: string, options?: SlotOptions<T>): SaveSlot<T> | null { return this.disposed ? null : this.sdk?.saves?.slot(name, options) ?? null; }
  listSaves(): Promise<Result<readonly SaveInfo[]>> { return this.call(() => this.requireSDK().saves?.list() ?? failed('unavailable')); }
  /** The numbers opengame.json declares, or null without an SDK that has them. To show them, use `onStats`. */
  get stats(): Stats | null { return this.disposed ? null : this.sdk?.stats ?? null; }
  /** Calls the listener with the player's stats once they are read, and again whenever one changes: here,
   * on another device or because your server changed it. Call after `init`. Stops with the returned
   * function, or when this owner is disposed. */
  onStats(listener: (stats: Readonly<Record<string, number>>) => void): () => void {
    const off = this.stats?.onChange?.(listener);
    if (!off) return () => {};
    const stop = (): void => { const at = this.listening.indexOf(stop); if (at >= 0) this.listening.splice(at, 1); off(); };
    this.listening.push(stop);
    return stop;
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of [...this.subscriptions.splice(0), ...this.listening.splice(0)]) off();
    this.update({ status: 'disposed' });
    this.observers.clear();
    // Do not call OpenGame.dispose(): other scenes may share this singleton.
  }
}

