import { STRATEGY_SIGNAL_RULES } from '@marketmind/trading-core';
import { TIME_MS } from '@marketmind/types';

export const SIGNAL_INTERVALS = ['4h', '1d'] as const;
export type SignalInterval = (typeof SIGNAL_INTERVALS)[number];

const CANDLES_PER_YEAR: Record<SignalInterval, number> = { '4h': 2_190, '1d': 365 };
const HISTORY_YEARS: Record<SignalInterval, number> = { '4h': 2, '1d': 5 };

export const historyCandlesOf = (interval: SignalInterval): number =>
  HISTORY_YEARS[interval] * CANDLES_PER_YEAR[interval] + STRATEGY_SIGNAL_RULES.WARMUP_CANDLES;

export const STRATEGY_SIGNALS_CONFIG = {
  CACHE_MS: 30 * TIME_MS.SECOND,
  PINE_MAX_HOLD_CANDLES: 30,
  ALERT_CHECK_INTERVAL_MS: TIME_MS.MINUTE,
  ALERT_MARKET_TYPE: 'FUTURES',
  ALERT_SYMBOLS: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
} as const;
