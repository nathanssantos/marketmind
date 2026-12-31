import { TIME_MS } from './intervals';

export const TRADING_DEFAULTS = {
  DEFAULT_TIMEFRAME: '12h' as const,
  MIN_RISK_REWARD_RATIO: 0.75,
  POSITION_SIZE_PERCENT: 10,
  MAX_POSITION_SIZE_PERCENT: 10,
  DAILY_LOSS_LIMIT_PERCENT: 5,
  COOLDOWN_MINUTES: 15,
  INITIAL_CAPITAL: 10000,
  MIN_TRADE_VALUE_USD: 1,
} as const;

export const CAPITAL_RULES = {
  SAFETY_MARGIN: 1.1,
  MIN_NOTIONAL_FUTURES: 5,
  MIN_NOTIONAL_SPOT: 10,
} as const;

export const TRAILING_STOP_CONFIG = {
  PEAK_PROFIT_FLOOR: 0.4,
  PEAK_PROFIT_FLOOR_LONG: 0.4,
  PEAK_PROFIT_FLOOR_SHORT: 0.3,
  ATR_MULTIPLIER: 0.002,
  TP_PROGRESS_THRESHOLD_LONG: 0.90,
  TP_PROGRESS_THRESHOLD_SHORT: 0.90,
} as const;

export type TrailingDistanceMode = 'auto' | 'fixed';

export interface TrailingStopUserConfig {
  trailingActivationPercentLong: number;
  trailingActivationPercentShort: number;
  trailingDistancePercentLong: number;
  trailingDistancePercentShort: number;
  trailingDistanceMode: TrailingDistanceMode;
  trailingStopOffsetPercent: number;
  useAdaptiveTrailing: boolean;
}

export const TRAILING_STOP_USER_DEFAULTS: TrailingStopUserConfig = {
  trailingActivationPercentLong: TRAILING_STOP_CONFIG.TP_PROGRESS_THRESHOLD_LONG,
  trailingActivationPercentShort: TRAILING_STOP_CONFIG.TP_PROGRESS_THRESHOLD_SHORT,
  trailingDistancePercentLong: 0.6,
  trailingDistancePercentShort: 0.15,
  trailingDistanceMode: 'fixed',
  trailingStopOffsetPercent: 0.002,
  useAdaptiveTrailing: true,
};

export const OPPORTUNITY_COST_CONFIG = {
  DEFAULT_STALE_THRESHOLD_PERCENT: 0.5,
  MAX_LOCK_PERCENT: 80,
  ALERT_COOLDOWN_MS: 3600000,
} as const;

export const BACKTEST_ENGINE_CONFIG = {
  EMA200_WARMUP_BARS: 250,
} as const;

export const WEBSOCKET_CONFIG = {
  RECONNECT_DELAY_MS: 5 * TIME_MS.SECOND,
  FETCH_TIMEOUT_MS: 15 * TIME_MS.SECOND,
} as const;

export const AUTO_TRADING_CONFIG = {
  TARGET_COUNT: {
    MIN: 1,
    MAX: 200,
    DEFAULT: 10,
  },
  LEVERAGE: {
    MIN: 1,
    MAX: 125,
    DEFAULT: 1,
  },
  CONCURRENT_POSITIONS: {
    MIN: 1,
    MAX: 20,
    DEFAULT: 3,
  },
  PYRAMID_ENTRIES: {
    MIN: 1,
    MAX: 10,
    DEFAULT: 5,
  },
  HOLDING_PERIOD_BARS: {
    MIN: 5,
    MAX: 100,
    DEFAULT: 20,
  },
  TIGHTEN_AFTER_BARS: {
    MIN: 1,
    MAX: 50,
    DEFAULT: 10,
  },
  ADX_THRESHOLD: {
    MIN: 10,
    MAX: 50,
    DEFAULT: 25,
  },
  RSI_BOUNDS: {
    LOWER: { MIN: 20, MAX: 50, DEFAULT: 30 },
    UPPER: { MIN: 50, MAX: 80, DEFAULT: 70 },
  },
  SYMBOL_FETCH_MULTIPLIER: 2,
} as const;

export const ORDER_FLOW_DEFAULTS = {
  LARGE_TRADE_MULTIPLIER: 3.5,
  ABSORPTION_VOLUME_THRESHOLD: 2.5,
  DEPTH_LEVELS: 20,
  BOOK_SNAPSHOT_INTERVAL_MS: 60_000,
  METRICS_EMIT_INTERVAL_MS: 200,
} as const;

export const KLINE_CONFIG = {
  ABSOLUTE_MINIMUM: 2_000,
  CHART_INITIAL_LOAD: 10_000,
  BACKFILL_TARGET: 20_000,
  MAINTENANCE_LOOKBACK: 10_000,
  COOLDOWN_GAP_CHECK_MS: 2 * TIME_MS.HOUR,
  COOLDOWN_CORRUPTION_CHECK_MS: 2 * TIME_MS.HOUR,
  CORRUPTION_CHECK_COUNT: 1000,
  API_VALIDATION_RECENT_COUNT: 1000,
} as const;

const TRADE_STATUS = {
  OPEN: 'open',
  PENDING: 'pending',
} as const;

export const ACTIVE_TRADE_STATUSES = [TRADE_STATUS.OPEN, TRADE_STATUS.PENDING] as const;

export const EXIT_REASON = {
  SL_CREATION_FAILED: 'SL_CREATION_FAILED',
} as const;

export const PROTECTION_CONFIG = {
  UNPROTECTED_ALERT_COOLDOWN_MS: 5 * TIME_MS.MINUTE,
} as const;

export const RISK_ALERT_TYPES = {
  LIQUIDATION_RISK: 'LIQUIDATION_RISK',
  DAILY_LOSS_LIMIT: 'DAILY_LOSS_LIMIT',
  MAX_DRAWDOWN: 'MAX_DRAWDOWN',
  POSITION_CLOSED: 'POSITION_CLOSED',
  UNKNOWN_POSITION: 'UNKNOWN_POSITION',
  ORDER_REJECTED: 'ORDER_REJECTED',
  ORPHAN_ORDERS: 'ORPHAN_ORDERS',
  ORDER_MISMATCH: 'ORDER_MISMATCH',
  UNPROTECTED_POSITION: 'UNPROTECTED_POSITION',
  TRAILING_ACTIVATED: 'TRAILING_ACTIVATED',
  ENTRY_PROTECTION_FAILED: 'ENTRY_PROTECTION_FAILED',
} as const;

export const RISK_ALERT_LEVELS = {
  INFO: 'info',
  WARNING: 'warning',
  DANGER: 'danger',
  CRITICAL: 'critical',
} as const;

export type RiskAlertType = (typeof RISK_ALERT_TYPES)[keyof typeof RISK_ALERT_TYPES];
export type RiskAlertLevel = (typeof RISK_ALERT_LEVELS)[keyof typeof RISK_ALERT_LEVELS];
