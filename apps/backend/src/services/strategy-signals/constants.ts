import { STRATEGY_SIGNAL_RULES } from '@marketmind/trading-core';
import { TIME_MS, type TimeInterval } from '@marketmind/types';

const CANDLES_PER_YEAR = { '4h': 2_190, '1d': 365 };
const DEFAULT_HISTORY_CANDLES = 2_000;
const HISTORY_CANDLES: Partial<Record<TimeInterval, number>> = {
  '4h': 2 * CANDLES_PER_YEAR['4h'],
  '1d': 5 * CANDLES_PER_YEAR['1d'],
};

export const historyCandlesOf = (interval: TimeInterval): number =>
  (HISTORY_CANDLES[interval] ?? DEFAULT_HISTORY_CANDLES) + STRATEGY_SIGNAL_RULES.WARMUP_CANDLES;

export const STRATEGY_SIGNALS_CONFIG = {
  CACHE_MS: 30 * TIME_MS.SECOND,
  PINE_MAX_HOLD_CANDLES: 30,
  ALERT_CHECK_INTERVAL_MS: TIME_MS.MINUTE,
  ALERT_MARKET_TYPE: 'FUTURES',
  ALERT_SYMBOLS: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
} as const;
