import type { TimeInterval, MarketType } from '@marketmind/types';

export interface GapInfo {
  symbol: string;
  interval: TimeInterval;
  marketType: MarketType;
  gapStart: Date;
  gapEnd: Date;
  missingCandles: number;
}

export interface ActivePair {
  symbol: string;
  interval: TimeInterval;
  marketType: MarketType;
}

export interface KlineMaintenanceStartOptions {
  skipStartupSync?: boolean;
  delayMs?: number;
  gapsOnly?: boolean;
}
