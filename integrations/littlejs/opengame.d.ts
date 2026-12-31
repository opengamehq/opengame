import type { Environment, InitOptions, Player, Result, Leaderboard, OpenGameClient } from '@opengamehq/sdk';
import type { SaveSlot, Saves, SlotOptions, Stats, StatValues } from '@opengamehq/sdk/saves';
export interface OpenGamePlugin {
  readonly state: {
    status: 'idle' | 'loading' | 'ready' | 'unavailable' | 'disposed';
    readonly environment: Environment | null; player: Player | null;
    paused: boolean; muted: boolean; fullscreen: boolean;
  };
  init(options?: InitOptions): Promise<Result<Environment>>;
  afterRender(): void;
  leaderboard(key: string): Leaderboard;
  achievements(): OpenGameClient['achievements'];
  save<T = unknown>(name: string, options?: SlotOptions<T>): SaveSlot<T>;
  saves(): Saves;
  stats(): Stats;
  track: OpenGameClient['track'];
  signIn(): Result;
  requestFullscreen(): Result;
  openLink(url: string): Promise<Result>;
  dispose(): void;
}
export function createOpenGamePlugin(options?: { onPause?(paused: boolean): void; onMute?(muted: boolean): void;
  /** The player's stats once they are read, and again whenever one changes, whoever changed it. */
  onStats?(stats: StatValues): void }): OpenGamePlugin;
