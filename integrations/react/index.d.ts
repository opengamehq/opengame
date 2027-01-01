import type { ReactNode } from 'react';
import type { Capability, Environment, InitOptions, OpenGameClient, Player, Result, Leaderboard } from '@opengamehq/sdk';
import type { OpenGameGlobal } from '@opengamehq/sdk/global';
import type { SaveSlot, SlotOptions, Stats, StatValues } from '@opengamehq/sdk/saves';

export interface OpenGameState {
  client: OpenGameGlobal | null;
  environment: Environment | null;
  player: Player | null;
  paused: boolean;
  muted: boolean;
  fullscreen: boolean;
  status: 'loading' | 'ready' | 'unavailable';
  capabilities: readonly Capability[];
  ready(): void;
  track: OpenGameClient['track'];
  signIn(): Result;
  requestFullscreen(): Result;
  openLink(url: string): Promise<Result>;
}
export function OpenGameProvider(props: { children?: ReactNode; options?: InitOptions }): ReactNode;
export function useOpenGame(): OpenGameState;
export function usePlayer(): Player | null;
export function useLeaderboard(key: string): Pick<Leaderboard, 'submit' | 'top' | 'me' | 'around'>;
export function useSaveSlot<T = unknown>(name: string, options?: SlotOptions<T>): SaveSlot<T> | null;
/** `values` is empty until they are read, and the component renders again whenever one changes. */
export function useStats(): Stats & { readonly values: StatValues };
