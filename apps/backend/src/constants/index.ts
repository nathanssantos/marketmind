import {
  TIME_MS,
  INTERVAL_MS,
  INTERVAL_MINUTES,
  TRADING_DEFAULTS,
  TRAILING_STOP_CONFIG,
  BACKTEST_ENGINE_CONFIG,
  POSITION_SIZING_CONFIG,
  EXIT_CALCULATOR_CONFIG,
  VOLATILITY_CONFIG,
  PIVOT_DETECTION_CONFIG,
  DETECTOR_CONFIG as SHARED_DETECTOR_CONFIG,
  WEBSOCKET_CONFIG as SHARED_WEBSOCKET_CONFIG,
  QUERY_LIMITS as SHARED_QUERY_LIMITS,
  RISK_MANAGER_CONFIG,
  FLOAT_COMPARISON as SHARED_FLOAT_COMPARISON,
  CONTEXT_AGGREGATOR_CONFIG,
  KLINE_CONFIG,
  STABLECOINS as SHARED_STABLECOINS,
  TRADE_STATUS as SHARED_TRADE_STATUS,
  ACTIVE_TRADE_STATUSES as SHARED_ACTIVE_TRADE_STATUSES,
  ORDER_TYPE as SHARED_ORDER_TYPE,
  MARKET_TYPE as SHARED_MARKET_TYPE,
  ORDER_SIDE as SHARED_ORDER_SIDE,
  POSITION_SIDE as SHARED_POSITION_SIDE,
  EXIT_REASON as SHARED_EXIT_REASON,
  PROTECTION_CONFIG as SHARED_PROTECTION_CONFIG,
  RISK_ALERT_TYPES as SHARED_RISK_ALERT_TYPES,
  RISK_ALERT_LEVELS as SHARED_RISK_ALERT_LEVELS,
} from '@marketmind/types';

export { TIME_MS, INTERVAL_MS, INTERVAL_MINUTES };

export const CHART_INITIAL_KLINES = KLINE_CONFIG.CHART_INITIAL_LOAD;
export const CHART_PAGE_SIZE = KLINE_CONFIG.CHART_PAGE_SIZE;
export const AUTO_TRADING_KLINES = KLINE_CONFIG.AUTO_TRADING_LOOKBACK;
export const BACKFILL_TARGET_KLINES = KLINE_CONFIG.BACKFILL_TARGET;
export const MAINTENANCE_KLINES = KLINE_CONFIG.MAINTENANCE_LOOKBACK;
export const REQUIRED_KLINES = KLINE_CONFIG.CHART_INITIAL_LOAD;

export const UNIT_MS: Record<string, number> = {
  m: TIME_MS.MINUTE,
  h: TIME_MS.HOUR,
  d: TIME_MS.DAY,
  w: TIME_MS.WEEK,
} as const;

export const TRADING_CONFIG = {
  MIN_RISK_REWARD_RATIO: TRADING_DEFAULTS.MIN_RISK_REWARD_RATIO,
  SESSION_DURATION_MS: TRADING_DEFAULTS.SESSION_DURATION_MS,
  DEFAULT_SLIPPAGE_PERCENT: TRADING_DEFAULTS.SLIPPAGE_PERCENT,
  DEFAULT_COMMISSION_PERCENT: TRADING_DEFAULTS.SLIPPAGE_PERCENT,
} as const;

export const WEBSOCKET_CONFIG = SHARED_WEBSOCKET_CONFIG;
export const DETECTOR_CONFIG = SHARED_DETECTOR_CONFIG;
export const STABLECOINS = SHARED_STABLECOINS;
export const FLOAT_COMPARISON = SHARED_FLOAT_COMPARISON;
export const POSITION_SIZING = POSITION_SIZING_CONFIG;
export const EXIT_CALCULATOR = EXIT_CALCULATOR_CONFIG;
export const BACKTEST_ENGINE = BACKTEST_ENGINE_CONFIG;
export const TRAILING_STOP = TRAILING_STOP_CONFIG;
export const VOLATILITY = VOLATILITY_CONFIG;
export const PIVOT_DETECTION = PIVOT_DETECTION_CONFIG;
export const CONTEXT_AGGREGATOR = CONTEXT_AGGREGATOR_CONFIG;
export const RISK_MANAGER = RISK_MANAGER_CONFIG;
export const QUERY_LIMITS = SHARED_QUERY_LIMITS;

export const BACKTEST_DEFAULTS = {
  POSITION_SIZE_PERCENT: TRADING_DEFAULTS.POSITION_SIZE_PERCENT,
  MIN_RISK_REWARD_RATIO: TRADING_DEFAULTS.MIN_RISK_REWARD_RATIO,
  MIN_RISK_REWARD_RATIO_LONG: 1.0,
  MIN_RISK_REWARD_RATIO_SHORT: 1.0,
} as const;

export const DEFAULT_ENABLED_SETUPS = [
  '7day-momentum-crypto',
  'breakout-retest',
  'bull-trap',
  'cumulative-rsi-r3',
  'divergence-rsi-macd',
  'golden-cross-sma',
  'hull-ma-trend',
  'liquidity-sweep',
  'macd-divergence',
  'momentum-breakout-2025',
  'nr7-breakout',
  'pin-inside-combo',
  'triple-ema-confluence',
] as const;

export const SESSION_DURATION_DAYS = 30;

export const TRADE_STATUS = SHARED_TRADE_STATUS;
export const ACTIVE_TRADE_STATUSES = SHARED_ACTIVE_TRADE_STATUSES;
export const ORDER_TYPE = SHARED_ORDER_TYPE;
export const MARKET_TYPE = SHARED_MARKET_TYPE;
export const ORDER_SIDE = SHARED_ORDER_SIDE;
export const POSITION_SIDE = SHARED_POSITION_SIDE;
export const EXIT_REASON = SHARED_EXIT_REASON;
export const PROTECTION_CONFIG = SHARED_PROTECTION_CONFIG;
export const RISK_ALERT_TYPES = SHARED_RISK_ALERT_TYPES;
export const RISK_ALERT_LEVELS = SHARED_RISK_ALERT_LEVELS;

export const ABSOLUTE_MINIMUM_KLINES = KLINE_CONFIG.ABSOLUTE_MINIMUM;
export const COOLDOWN_GAP_CHECK = KLINE_CONFIG.COOLDOWN_GAP_CHECK_MS;
export const COOLDOWN_CORRUPTION_CHECK = KLINE_CONFIG.COOLDOWN_CORRUPTION_CHECK_MS;
export const CORRUPTION_CHECK_KLINES = KLINE_CONFIG.CORRUPTION_CHECK_COUNT;
export const API_VALIDATION_RECENT_COUNT = KLINE_CONFIG.API_VALIDATION_RECENT_COUNT;

export { ADX_FILTER } from '../utils/filters';

export {
  INDICATOR_CACHE,
  ALTCOIN_SEASON,
  ORDER_BOOK,
  ADX_TREND,
  INDICATOR_HISTORY,
  ROTATION_FILTERS,
  BTC_KLINE_QUERY,
} from './indicators';

export {
  COINMETRICS_BASE_URL,
  ON_CHAIN_CACHE_TTL,
  ON_CHAIN_HISTORY_DAYS,
  MINING_COST_MODEL,
} from './on-chain';

export {
  AUTO_TRADING,
  AUTO_TRADING_TIMING,
  AUTO_TRADING_CACHE,
  AUTO_TRADING_ROTATION,
  AUTO_TRADING_BATCH,
  AUTO_TRADING_API,
  AUTO_TRADING_KELLY,
  AUTO_TRADING_VOLATILITY,
  AUTO_TRADING_LIQUIDATION,
  AUTO_TRADING_ORDER,
  AUTO_TRADING_RETRY,
  PROTECTION_ORDER_RETRY,
} from './auto-trading';

export type FloatComparisonConstants = typeof FLOAT_COMPARISON;
export type PositionSizingConstants = typeof POSITION_SIZING;
export type ExitCalculatorConstants = typeof EXIT_CALCULATOR;
export type BacktestEngineConstants = typeof BACKTEST_ENGINE;
export type TrailingStopConstants = typeof TRAILING_STOP;
export type BacktestDefaultsConstants = typeof BACKTEST_DEFAULTS;
export type VolatilityConstants = typeof VOLATILITY;
export type PivotDetectionConstants = typeof PIVOT_DETECTION;
export type ContextAggregatorConstants = typeof CONTEXT_AGGREGATOR;
export type RiskManagerConstants = typeof RISK_MANAGER;
export type QueryLimitsConstants = typeof QUERY_LIMITS;
export type TradeStatusConstants = typeof TRADE_STATUS;
export type TradeStatus = (typeof TRADE_STATUS)[keyof typeof TRADE_STATUS];
export type OrderType = (typeof ORDER_TYPE)[keyof typeof ORDER_TYPE];
export type MarketType = (typeof MARKET_TYPE)[keyof typeof MARKET_TYPE];
export type OrderSide = (typeof ORDER_SIDE)[keyof typeof ORDER_SIDE];
export type PositionSide = (typeof POSITION_SIDE)[keyof typeof POSITION_SIDE];
export type ExitReason = (typeof EXIT_REASON)[keyof typeof EXIT_REASON];
export type DetectorConfigConstants = typeof DETECTOR_CONFIG;
export type TradingConfigConstants = typeof TRADING_CONFIG;
export type WebsocketConfigConstants = typeof WEBSOCKET_CONFIG;
export type TimeMsConstants = typeof TIME_MS;
export type IntervalMsConstants = typeof INTERVAL_MS;
export type UnitMsConstants = typeof UNIT_MS;

export const HELD_CANDLES_REPAIR_MIN_INTERVAL_MS = 30 * TIME_MS.MINUTE;

export const KLINE_FILL_MAX_WAIT_MS = 5 * TIME_MS.SECOND;

export const STARTUP_CONFIG = {
  KLINE_MAINTENANCE_DELAY_MS: 30 * TIME_MS.SECOND,
  ORDER_SYNC_DELAY_MS: 60 * TIME_MS.SECOND,
  INCOME_SYNC_DELAY_MS: 120 * TIME_MS.SECOND,
  AUDIT_DELAY_MS: 90 * TIME_MS.SECOND,
  DATABASE_READY_ATTEMPTS: 15,
  DATABASE_READY_RETRY_MS: 2 * TIME_MS.SECOND,
  FUNDING_RATE_INTERVAL_MS: 5 * TIME_MS.MINUTE,
  /**
   * How often the PositionSyncService reconciles each live wallet's
   * open positions against Binance. This is the ONLY mechanism that
   * catches positions that closed on the exchange but whose
   * `position:closed` user-stream event was missed (Binance does not
   * replay missed events on reconnect).
   *
   * v1.6 Track F.2 — was 5 minutes. User reported ~1 min UI lag on
   * SL closes; the global 5-min reconciliation amplified any
   * upstream miss into multi-minute UI staleness. 30s caps that
   * backstop at sub-minute, with acceptable Binance REST cost
   * (getPositions = weight 5; per-wallet rate limit easily handles
   * 2 calls/min).
   */
  POSITION_SYNC_INTERVAL_MS: 30 * TIME_MS.SECOND,
  /**
   * Cadence for the periodic Binance-alignment audit (positions, pending,
   * protection, fees, balance reconciliation against the exchange). The
   * one-shot AUDIT_DELAY_MS audit catches drift at boot; this interval
   * catches drift that accumulates during long-running sessions. A full
   * weekly sweep with `--fees-cap=1000 --fees-days=90 --fees-rate-ms=150`
   * takes ~6 minutes on a typical wallet; weekly was chosen so it
   * doesn't compete with the live trading engine for /fapi capacity.
   * Override at boot via `AUDIT_PERIODIC_INTERVAL_MS` env if needed.
   */
  AUDIT_PERIODIC_INTERVAL_MS: 7 * TIME_MS.DAY,
} as const;

export type StartupConfigConstants = typeof STARTUP_CONFIG;

export {
  SCALPING_DEFAULTS,
  SCALPING_STREAM,
  SCALPING_ENGINE,
  SCALPING_EXECUTION,
} from './scalping';

export { FUNDING, SESSION_SCANNER } from './timing';
export { LIQUIDITY_HEATMAP } from './heatmap';
export { ALGO_ORDER_DEFAULTS } from './algo-orders';
