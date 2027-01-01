import type { MarketType } from '@marketmind/types';
import type { RouterOutputs } from '@renderer/services/trpc';

export type WatcherConfig = Partial<RouterOutputs['autoTrading']['getConfig']>;

export interface ActiveWatcher {
  watcherId: string;
  symbol: string;
  interval: string;
  profileId?: string;
  profileName?: string;
  marketType?: MarketType;
}

