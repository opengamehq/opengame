/** Public shape of the injected global. These are types only; no SDK copy is bundled. */
export type Properties = Record<string, string | number | boolean>;
/* What a score may carry: the platform's keys and types, generated in the OpenGame
   repository from its score policy, so a numeric level fails to compile here rather than
   coming back as invalid_meta. Event properties stay Properties, because events take any
   of the three. */
// generated:score-meta
export type ScoreMeta = {
  label?: string;
  mode?: string;
  level?: string;
  character?: string;
  duration_ms?: number;
  accuracy?: number;
  combo?: number;
};
// /generated:score-meta
export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string; reason?: string };
export type Environment = Readonly<{ embedded: boolean; connected: boolean; preview: boolean; sdkVersion: string; capabilities: readonly string[] }>;
export type Player = Readonly<{ id: string | null; handle: string | null; ogNumber: number | null; signedIn: boolean; avatar?: { seed: number; palette: string; look?: string } | null }>;
export type InitOptions = { manifest?: unknown; dev?: { player?: 'guest' | 'signed-in' | 'no-handle' } };
export type ScoreEntry = Readonly<{ name: string | null; score: number; meta: ScoreMeta; createdAt: string; rank: number; isMe: boolean }>;
export type ScoreReceipt = Readonly<{ score: number; state: 'ok' | 'clamped' | 'rejected'; best: boolean; preview: boolean }>;
export type LeaderboardPage = Readonly<{ entries: readonly ScoreEntry[]; order: 'asc' | 'desc'; preview: boolean; source: 'game_reported' }>;
export type AchievementUnlock = Readonly<{ achievementId: string; unlocked: true; firstUnlock: boolean; unlockedAt: string; source: 'game_reported' }>;
export type Achievement = Readonly<{ achievementId: string; title: string; description: string; unlocked: boolean; unlockedAt: string | null; source: 'game_reported' }>;
/** `data` is what was saved, and `version` the number of the save format that wrote it. */
export type LoadedSave<T = unknown> = Readonly<{ data: T; label: string | null; savedAt: string; from: 'cloud' | 'browser'; version: number }>;
export type SaveInfo = Readonly<{ slot: string; label: string | null; savedAt: string; bytes: number; device: string | null; from: 'cloud' | 'browser' }>;
export type SaveStatus = Readonly<{ state: 'saved' | 'saving' | 'waiting' | 'browser' | 'moved' | 'full' | 'failed'; slot: string; label: string | null; at: string | null; reason: string | null }>;
export type SlotOptions<T = unknown> = { version?: number; upgrade?: (data: any, from: number) => T | Promise<T>; merge?: (mine: T, theirs: T) => T | Promise<T> };
export interface SaveSlot<T = unknown> {
  readonly name: string; readonly status: SaveStatus;
  load(): Promise<Result<LoadedSave<T> | null>>;
  save(data: T | Uint8Array | ArrayBuffer, options?: { label?: string }): Result;
  flush(): Promise<Result>; clear(): Result;
  onReplace(listener: (save: LoadedSave<T> | null) => void): () => void;
  onStatus(listener: (status: SaveStatus) => void): () => void;
}
export interface Stats {
  add(key: string, amount: number): Result; max(key: string, value: number): Result;
  min(key: string, value: number): Result; set(key: string, value: number): Result;
  get(): Promise<Result<Readonly<Record<string, number>>>>;
  flush(): Promise<Result<Readonly<{ stats: Readonly<Record<string, number>>; held: readonly string[] }>>>;
  /** Calls the listener once they are read, and again whenever one changes, whoever changed it. */
  onChange(listener: (stats: Readonly<Record<string, number>>) => void): () => void;
}
export interface OpenGameGlobal {
  readonly env: Environment;
  readonly capabilities: readonly string[];
  init(options?: InitOptions): Promise<Environment>;
  ready(): void;
  track(name: string, props?: Properties): Result;
  openLink(url: string): Promise<Result>;
  onPause(listener: (paused: boolean) => void): () => void;
  player: Player & { onChange(listener: (player: Player) => void): () => void; requestSignIn(): Result };
  audio: { onHostMute(listener: (muted: boolean) => void): () => void };
  fullscreen: { request(): Result; onChange(listener: (fullscreen: boolean) => void): () => void };
  leaderboard(key: string): {
    submit(score: number, meta?: ScoreMeta): Promise<Result<ScoreReceipt>>;
    top(options?: { limit?: number }): Promise<Result<LeaderboardPage>>;
    me(): Promise<Result<ScoreEntry | null>>;
    around(): Promise<Result<LeaderboardPage>>;
  };
  achievements: {
    unlock(id: string): Promise<Result<AchievementUnlock>>;
    list(): Promise<Result<Achievement[]>>;
  };
  /** Absent from an SDK older than saves. */
  saves?: { slot<T = unknown>(name: string, options?: SlotOptions<T>): SaveSlot<T>; list(): Promise<Result<readonly SaveInfo[]>> };
  stats?: Stats;
}
