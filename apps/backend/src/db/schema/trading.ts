import type { EntryOrderType, MarketType, PositionSide } from '@marketmind/types';
import { TRAILING_STOP_USER_DEFAULTS } from '@marketmind/types';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar
} from 'drizzle-orm/pg-core';
import { users } from './auth';
import { wallets } from './wallets';
import { orders } from './orders';
import type { IncomeType } from '../../constants/income-types';

export const autoTradingConfig = pgTable('auto_trading_config', {
  id: varchar({ length: 255 }).primaryKey(),
  userId: varchar('user_id', { length: 255 })
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  walletId: varchar('wallet_id', { length: 255 })
    .notNull()
    .references(() => wallets.id, { onDelete: 'cascade' }),
  isEnabled: boolean('is_enabled').default(false).notNull(),
  maxConcurrentPositions: integer('max_concurrent_positions').default(5).notNull(),
  maxPositionSize: numeric('max_position_size', { precision: 10, scale: 2 }).default('15').notNull(),
  dailyLossLimit: numeric('daily_loss_limit', { precision: 10, scale: 2 }).default('5').notNull(),
  enabledSetupTypes: text('enabled_setup_types').notNull(),
  positionSizing: varchar('position_sizing', { length: 20 }).default('percentage'),
  leverage: integer().default(1),
  marginType: varchar('margin_type', { length: 10 }).$type<'ISOLATED' | 'CROSSED'>().default('CROSSED'),
  positionMode: varchar('position_mode', { length: 10 }).$type<'ONE_WAY' | 'HEDGE'>().default('ONE_WAY'),
  useLimitOrders: boolean('use_limit_orders').default(false).notNull(),
  useStochasticFilter: boolean('use_stochastic_filter').default(false).notNull(),
  useStochasticRecoveryFilter: boolean('use_stochastic_recovery_filter').default(false).notNull(),
  useStochasticHtfFilter: boolean('use_stochastic_htf_filter').default(false).notNull(),
  useStochasticRecoveryHtfFilter: boolean('use_stochastic_recovery_htf_filter').default(false).notNull(),
  useMomentumTimingFilter: boolean('use_momentum_timing_filter').default(false).notNull(),
  useAdxFilter: boolean('use_adx_filter').default(false).notNull(),
  useTrendFilter: boolean('use_trend_filter').default(false).notNull(),
  useMtfFilter: boolean('use_mtf_filter').default(false).notNull(),
  useBtcCorrelationFilter: boolean('use_btc_correlation_filter').default(false).notNull(),
  useMarketRegimeFilter: boolean('use_market_regime_filter').default(false).notNull(),
  useDirectionFilter: boolean('use_direction_filter').default(false).notNull(),
  directionMode: varchar('direction_mode', { length: 15 }).$type<'auto' | 'long_only' | 'short_only'>().default('auto').notNull(),
  enableLongInBearMarket: boolean('enable_long_in_bear_market').default(false).notNull(),
  enableShortInBullMarket: boolean('enable_short_in_bull_market').default(false).notNull(),
  useVolumeFilter: boolean('use_volume_filter').default(false).notNull(),
  volumeFilterObvLookbackLong: integer('volume_filter_obv_lookback_long').default(7),
  volumeFilterObvLookbackShort: integer('volume_filter_obv_lookback_short').default(5),
  useObvCheckLong: boolean('use_obv_check_long').default(false),
  useObvCheckShort: boolean('use_obv_check_short').default(true),
  useFundingFilter: boolean('use_funding_filter').default(false).notNull(),
  useConfluenceScoring: boolean('use_confluence_scoring').default(false).notNull(),
  confluenceMinScore: integer('confluence_min_score').default(60).notNull(),
  useChoppinessFilter: boolean('use_choppiness_filter').default(false).notNull(),
  choppinessThresholdHigh: numeric('choppiness_threshold_high', { precision: 5, scale: 2 }).default('61.80'),
  choppinessThresholdLow: numeric('choppiness_threshold_low', { precision: 5, scale: 2 }).default('38.20'),
  choppinessPeriod: integer('choppiness_period').default(14),
  useSessionFilter: boolean('use_session_filter').default(false).notNull(),
  sessionStartUtc: integer('session_start_utc').default(13),
  sessionEndUtc: integer('session_end_utc').default(16),
  useBollingerSqueezeFilter: boolean('use_bollinger_squeeze_filter').default(false).notNull(),
  bollingerSqueezeThreshold: numeric('bollinger_squeeze_threshold', { precision: 5, scale: 3 }).default('0.100'),
  bollingerSqueezePeriod: integer('bollinger_squeeze_period').default(20),
  bollingerSqueezeStdDev: numeric('bollinger_squeeze_std_dev', { precision: 4, scale: 2 }).default('2.00'),
  useVwapFilter: boolean('use_vwap_filter').default(false).notNull(),
  useSuperTrendFilter: boolean('use_super_trend_filter').default(false).notNull(),
  superTrendPeriod: integer('super_trend_period').default(10),
  superTrendMultiplier: numeric('super_trend_multiplier', { precision: 4, scale: 2 }).default('3.00'),
  maxDrawdownEnabled: boolean('max_drawdown_enabled').default(false),
  maxDrawdownPercent: numeric('max_drawdown_percent', { precision: 5, scale: 2 }).default('15'),
  maxRiskPerStopEnabled: boolean('max_risk_per_stop_enabled').default(false),
  maxRiskPerStopPercent: numeric('max_risk_per_stop_percent', { precision: 5, scale: 2 }).default('2'),
  marginTopUpEnabled: boolean('margin_top_up_enabled').default(false),
  marginTopUpThreshold: numeric('margin_top_up_threshold', { precision: 5, scale: 2 }).default('30'),
  marginTopUpPercent: numeric('margin_top_up_percent', { precision: 5, scale: 2 }).default('10'),
  marginTopUpMaxCount: integer('margin_top_up_max_count').default(3),
  positionSizePercent: numeric('position_size_percent', { precision: 5, scale: 2 }).default('10.00').notNull(),
  manualPositionSizePercent: numeric('manual_position_size_percent', { precision: 5, scale: 2 }).default('2.50').notNull(),
  maxGlobalExposurePercent: numeric('max_global_exposure_percent', { precision: 5, scale: 2 }).default('100.00').notNull(),
  minRiskRewardRatioLong: numeric('min_risk_reward_ratio_long', { precision: 4, scale: 2 }).default('1.00'),
  minRiskRewardRatioShort: numeric('min_risk_reward_ratio_short', { precision: 4, scale: 2 }).default('1.00'),
  maxFibonacciEntryProgressPercentLong: numeric('max_fibonacci_entry_progress_percent_long', { precision: 5, scale: 1 }).default('127.2').notNull(),
  maxFibonacciEntryProgressPercentShort: numeric('max_fibonacci_entry_progress_percent_short', { precision: 5, scale: 1 }).default('127.2').notNull(),
  tpCalculationMode: varchar('tp_calculation_mode', { length: 20 }).$type<'default' | 'fibonacci'>().default('default').notNull(),
  fibonacciTargetLevel: varchar('fibonacci_target_level', { length: 10 }).$type<'auto' | '1' | '1.272' | '1.382' | '1.618' | '2' | '2.618' | '3' | '3.618' | '4.236'>().default('1.272').notNull(),
  fibonacciTargetLevelLong: varchar('fibonacci_target_level_long', { length: 10 }).$type<'auto' | '1' | '1.272' | '1.382' | '1.618' | '2' | '2.618' | '3' | '3.618' | '4.236'>().default('1.272').notNull(),
  fibonacciTargetLevelShort: varchar('fibonacci_target_level_short', { length: 10 }).$type<'auto' | '1' | '1.272' | '1.382' | '1.618' | '2' | '2.618' | '3' | '3.618' | '4.236'>().default('1.272').notNull(),
  fibonacciSwingRange: varchar('fibonacci_swing_range', { length: 10 }).$type<'extended' | 'nearest'>().default('nearest').notNull(),
  initialStopMode: varchar('initial_stop_mode', { length: 20 }).$type<'fibo_target' | 'nearest_swing'>().default('fibo_target').notNull(),
  useDynamicSymbolSelection: boolean('use_dynamic_symbol_selection').default(false).notNull(),
  dynamicSymbolRotationInterval: varchar('dynamic_symbol_rotation_interval', { length: 10 }).$type<'1h' | '4h' | '1d'>().default('4h').notNull(),
  dynamicSymbolExcluded: text('dynamic_symbol_excluded'),
  enableAutoRotation: boolean('enable_auto_rotation').default(true).notNull(),
  trailingStopMode: varchar('trailing_stop_mode', { length: 10 }).$type<'local' | 'binance'>().default('local'),
  trailingStopEnabled: boolean('trailing_stop_enabled').default(true).notNull(),
  trailingActivationPercentLong: numeric('trailing_activation_percent_long', { precision: 5, scale: 4 }).default('0.9').notNull(),
  trailingActivationPercentShort: numeric('trailing_activation_percent_short', { precision: 5, scale: 4 }).default(String(TRAILING_STOP_USER_DEFAULTS.trailingActivationPercentShort)).notNull(),
  trailingDistancePercentLong: numeric('trailing_distance_percent_long', { precision: 5, scale: 4 }).default('0.6').notNull(),
  trailingDistancePercentShort: numeric('trailing_distance_percent_short', { precision: 5, scale: 4 }).default('0.15').notNull(),
  useAdaptiveTrailing: boolean('use_adaptive_trailing').default(true).notNull(),
  useProfitLockDistance: boolean('use_profit_lock_distance').default(true).notNull(),
  trailingDistanceMode: varchar('trailing_distance_mode', { length: 10 })
    .$type<'auto' | 'fixed'>().default('fixed').notNull(),
  trailingStopOffsetPercent: numeric('trailing_stop_offset_percent', { precision: 5, scale: 4 }).default('0.002').notNull(),
  trailingActivationModeLong: varchar('trailing_activation_mode_long', { length: 10 })
    .$type<'auto' | 'manual'>().default('auto').notNull(),
  trailingActivationModeShort: varchar('trailing_activation_mode_short', { length: 10 })
    .$type<'auto' | 'manual'>().default('auto').notNull(),
  pyramidingEnabled: boolean('pyramiding_enabled').default(false).notNull(),
  pyramidingMode: varchar('pyramiding_mode', { length: 20 }).$type<'static' | 'dynamic' | 'fibonacci'>().default('static').notNull(),
  maxPyramidEntries: integer('max_pyramid_entries').default(5).notNull(),
  pyramidProfitThreshold: numeric('pyramid_profit_threshold', { precision: 5, scale: 4 }).default('0.01').notNull(),
  pyramidScaleFactor: numeric('pyramid_scale_factor', { precision: 4, scale: 2 }).default('0.80').notNull(),
  pyramidMinDistance: numeric('pyramid_min_distance', { precision: 5, scale: 4 }).default('0.005').notNull(),
  pyramidUseAtr: boolean('pyramid_use_atr').default(true).notNull(),
  pyramidUseAdx: boolean('pyramid_use_adx').default(true).notNull(),
  pyramidUseRsi: boolean('pyramid_use_rsi').default(false).notNull(),
  pyramidAdxThreshold: integer('pyramid_adx_threshold').default(25).notNull(),
  pyramidRsiLowerBound: integer('pyramid_rsi_lower_bound').default(40).notNull(),
  pyramidRsiUpperBound: integer('pyramid_rsi_upper_bound').default(60).notNull(),
  pyramidFiboLevels: text('pyramid_fibo_levels').default('["1", "1.272", "1.618"]'),
  leverageAwarePyramid: boolean('leverage_aware_pyramid').default(true).notNull(),
  opportunityCostEnabled: boolean('opportunity_cost_enabled').default(false).notNull(),
  maxHoldingPeriodBars: integer('max_holding_period_bars').default(20).notNull(),
  stalePriceThresholdPercent: numeric('stale_price_threshold_percent', { precision: 5, scale: 2 }).default('0.5').notNull(),
  staleTradeAction: varchar('stale_trade_action', { length: 20 }).$type<'ALERT_ONLY' | 'TIGHTEN_STOP' | 'AUTO_CLOSE'>().default('TIGHTEN_STOP').notNull(),
  timeBasedStopTighteningEnabled: boolean('time_based_stop_tightening_enabled').default(true).notNull(),
  timeTightenAfterBars: integer('time_tighten_after_bars').default(10).notNull(),
  timeTightenPercentPerBar: numeric('time_tighten_percent_per_bar', { precision: 5, scale: 2 }).default('5').notNull(),
  tradingMode: varchar('trading_mode', { length: 20 }).$type<'auto' | 'semi_assisted'>().default('auto').notNull(),
  sessionScanEnabled: boolean('session_scan_enabled').default(false).notNull(),
  sessionScanMarkets: text('session_scan_markets').default('[]').notNull(),
  autoCancelOrphans: boolean('auto_cancel_orphans').default(false).notNull(),
  trailingStopIndicatorInterval: varchar('trailing_stop_indicator_interval', { length: 10 }),
  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('auto_trading_config_user_id_idx').on(table.userId),
  walletIdIdx: index('auto_trading_config_wallet_id_idx').on(table.walletId),
}));

export const tradingProfiles = pgTable('trading_profiles', {
  id: varchar({ length: 255 }).primaryKey(),
  userId: varchar('user_id', { length: 255 })
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: varchar({ length: 100 }).notNull(),
  description: text(),
  enabledSetupTypes: text('enabled_setup_types').notNull(),
  maxPositionSize: numeric('max_position_size', { precision: 10, scale: 2 }),
  maxConcurrentPositions: integer('max_concurrent_positions'),
  isDefault: boolean('is_default').default(false).notNull(),
  tradingMode: varchar('trading_mode', { length: 20 }).$type<'auto' | 'semi_assisted'>(),
  directionMode: varchar('direction_mode', { length: 15 }).$type<'auto' | 'long_only' | 'short_only'>(),
  positionSizePercent: numeric('position_size_percent', { precision: 5, scale: 2 }),
  useTrendFilter: boolean('use_trend_filter'),
  useAdxFilter: boolean('use_adx_filter'),
  useChoppinessFilter: boolean('use_choppiness_filter'),
  useVwapFilter: boolean('use_vwap_filter'),
  useStochasticFilter: boolean('use_stochastic_filter'),
  useStochasticRecoveryFilter: boolean('use_stochastic_recovery_filter'),
  useMomentumTimingFilter: boolean('use_momentum_timing_filter'),
  useBtcCorrelationFilter: boolean('use_btc_correlation_filter'),
  useVolumeFilter: boolean('use_volume_filter'),
  useDirectionFilter: boolean('use_direction_filter'),
  useSuperTrendFilter: boolean('use_super_trend_filter'),
  useMarketRegimeFilter: boolean('use_market_regime_filter'),
  useBollingerSqueezeFilter: boolean('use_bollinger_squeeze_filter'),
  useMtfFilter: boolean('use_mtf_filter'),
  useStochasticHtfFilter: boolean('use_stochastic_htf_filter'),
  useStochasticRecoveryHtfFilter: boolean('use_stochastic_recovery_htf_filter'),
  useFundingFilter: boolean('use_funding_filter'),
  useFvgFilter: boolean('use_fvg_filter'),
  useConfluenceScoring: boolean('use_confluence_scoring'),
  confluenceMinScore: integer('confluence_min_score'),
  useCooldown: boolean('use_cooldown'),
  cooldownMinutes: integer('cooldown_minutes'),
  fibonacciTargetLevelLong: varchar('fibonacci_target_level_long', { length: 10 }),
  fibonacciTargetLevelShort: varchar('fibonacci_target_level_short', { length: 10 }),
  fibonacciSwingRange: varchar('fibonacci_swing_range', { length: 10 }),
  maxFibonacciEntryProgressPercentLong: numeric('max_fibonacci_entry_progress_percent_long', { precision: 5, scale: 1 }),
  maxFibonacciEntryProgressPercentShort: numeric('max_fibonacci_entry_progress_percent_short', { precision: 5, scale: 1 }),
  initialStopMode: varchar('initial_stop_mode', { length: 20 }),
  tpCalculationMode: varchar('tp_calculation_mode', { length: 20 }),
  minRiskRewardRatioLong: numeric('min_risk_reward_ratio_long', { precision: 4, scale: 2 }),
  minRiskRewardRatioShort: numeric('min_risk_reward_ratio_short', { precision: 4, scale: 2 }),
  trailingStopEnabled: boolean('trailing_stop_enabled'),
  trailingStopMode: varchar('trailing_stop_mode', { length: 10 }),
  trailingActivationPercentLong: numeric('trailing_activation_percent_long', { precision: 5, scale: 4 }),
  trailingActivationPercentShort: numeric('trailing_activation_percent_short', { precision: 5, scale: 4 }),
  trailingDistancePercentLong: numeric('trailing_distance_percent_long', { precision: 5, scale: 4 }),
  trailingDistancePercentShort: numeric('trailing_distance_percent_short', { precision: 5, scale: 4 }),
  trailingDistanceMode: varchar('trailing_distance_mode', { length: 10 }),
  trailingStopOffsetPercent: numeric('trailing_stop_offset_percent', { precision: 5, scale: 4 }),
  trailingActivationModeLong: varchar('trailing_activation_mode_long', { length: 10 }),
  trailingActivationModeShort: varchar('trailing_activation_mode_short', { length: 10 }),
  useAdaptiveTrailing: boolean('use_adaptive_trailing'),
  maxDrawdownEnabled: boolean('max_drawdown_enabled'),
  maxDrawdownPercent: numeric('max_drawdown_percent', { precision: 5, scale: 2 }),
  dailyLossLimit: numeric('daily_loss_limit', { precision: 10, scale: 2 }),
  maxRiskPerStopEnabled: boolean('max_risk_per_stop_enabled'),
  maxRiskPerStopPercent: numeric('max_risk_per_stop_percent', { precision: 5, scale: 2 }),
  choppinessThresholdHigh: numeric('choppiness_threshold_high', { precision: 5, scale: 2 }),
  choppinessThresholdLow: numeric('choppiness_threshold_low', { precision: 5, scale: 2 }),
  volumeFilterObvLookbackLong: integer('volume_filter_obv_lookback_long'),
  volumeFilterObvLookbackShort: integer('volume_filter_obv_lookback_short'),
  useObvCheckLong: boolean('use_obv_check_long'),
  useObvCheckShort: boolean('use_obv_check_short'),
  confluenceConditions: text('confluence_conditions').default('[]').notNull(),
  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('trading_profiles_user_id_idx').on(table.userId),
}));

export const tradeExecutions = pgTable('trade_executions', {
  id: varchar({ length: 255 }).primaryKey(),
  userId: varchar('user_id', { length: 255 })
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  walletId: varchar('wallet_id', { length: 255 })
    .notNull()
    .references(() => wallets.id, { onDelete: 'cascade' }),
  setupId: varchar('setup_id', { length: 255 }),
  setupType: varchar('setup_type', { length: 100 }),
  profileId: varchar('profile_id', { length: 255 }).references(() => tradingProfiles.id, { onDelete: 'set null' }),
  symbol: varchar({ length: 20 }).notNull(),
  side: varchar({ length: 10 }).$type<PositionSide>().notNull(),
  entryOrderId: varchar('entry_order_id', { length: 40 }).references(() => orders.orderId),
  stopLossOrderId: varchar('stop_loss_order_id', { length: 40 }),
  takeProfitOrderId: varchar('take_profit_order_id', { length: 40 }),
  orderListId: varchar('order_list_id', { length: 40 }),
  exitOrderId: varchar('exit_order_id', { length: 40 }).references(() => orders.orderId),
  entryPrice: numeric('entry_price', { precision: 20, scale: 8 }).notNull(),
  exitPrice: numeric('exit_price', { precision: 20, scale: 8 }),
  quantity: numeric({ precision: 20, scale: 8 }).notNull(),
  stopLoss: numeric('stop_loss', { precision: 20, scale: 8 }),
  takeProfit: numeric('take_profit', { precision: 20, scale: 8 }),
  pnl: numeric({ precision: 20, scale: 8 }),
  pnlPercent: numeric('pnl_percent', { precision: 10, scale: 2 }),
  fees: numeric({ precision: 20, scale: 8 }).default('0'),
  exitSource: varchar('exit_source', { length: 50 }),
  exitReason: varchar('exit_reason', { length: 50 }),
  openedAt: timestamp('opened_at', { mode: 'date' }).notNull(),
  closedAt: timestamp('closed_at', { mode: 'date' }),
  status: varchar({ length: 20 }).default('open'),
  entryOrderType: varchar('entry_order_type', { length: 20 }).$type<EntryOrderType>().default('MARKET'),
  limitEntryPrice: numeric('limit_entry_price', { precision: 20, scale: 8 }),
  expiresAt: timestamp('expires_at', { mode: 'date' }),
  marketType: varchar('market_type', { length: 10 }).$type<MarketType>().default('FUTURES'),
  leverage: integer().default(1),
  liquidationPrice: numeric('liquidation_price', { precision: 20, scale: 8 }),
  accumulatedFunding: numeric('accumulated_funding', { precision: 20, scale: 8 }).default('0'),
  positionSide: varchar('position_side', { length: 10 }).$type<PositionSide | 'BOTH'>().default('BOTH'),
  marginTopUpCount: integer('margin_top_up_count').default(0),
  triggerKlineIndex: integer('trigger_kline_index'),
  triggerKlineOpenTime: bigint('trigger_kline_open_time', { mode: 'number' }),
  triggerCandleData: text('trigger_candle_data'),
  triggerIndicatorValues: text('trigger_indicator_values'),
  fibonacciProjection: text('fibonacci_projection'),
  entryFee: numeric('entry_fee', { precision: 20, scale: 8 }),
  exitFee: numeric('exit_fee', { precision: 20, scale: 8 }),
  // Binance's `bep` (break-even price) from ACCOUNT_UPDATE.P[].bep. Snapshots
  // post-entry-fees break-even so the chart's BE line matches what the user
  // sees in Binance's own UI. Computed locally as a fallback when not set.
  breakevenPrice: numeric('breakeven_price', { precision: 20, scale: 8 }),
  commissionAsset: varchar('commission_asset', { length: 20 }),
  trailingStopAlgoId: varchar('trailing_stop_algo_id', { length: 40 }),
  trailingStopMode: varchar('trailing_stop_mode', { length: 10 }).$type<'local' | 'binance'>(),
  stopLossAlgoId: varchar('stop_loss_algo_id', { length: 40 }),
  takeProfitAlgoId: varchar('take_profit_algo_id', { length: 40 }),
  stopLossIsAlgo: boolean('stop_loss_is_algo').default(false),
  takeProfitIsAlgo: boolean('take_profit_is_algo').default(false),
  entryInterval: varchar('entry_interval', { length: 10 }),
  barsInTrade: integer('bars_in_trade').default(0),
  lastPriceMovementBar: integer('last_price_movement_bar').default(0),
  highestPriceSinceEntry: numeric('highest_price_since_entry', { precision: 20, scale: 8 }),
  lowestPriceSinceEntry: numeric('lowest_price_since_entry', { precision: 20, scale: 8 }),
  trailingActivatedAt: timestamp('trailing_activated_at', { mode: 'date' }),
  highestPriceSinceTrailingActivation: numeric('highest_price_since_trailing_activation', { precision: 20, scale: 8 }),
  lowestPriceSinceTrailingActivation: numeric('lowest_price_since_trailing_activation', { precision: 20, scale: 8 }),
  opportunityCostAlertSentAt: timestamp('opportunity_cost_alert_sent_at', { mode: 'date' }),
  originalStopLoss: numeric('original_stop_loss', { precision: 20, scale: 8 }),
  partialClosePnl: numeric('partial_close_pnl', { precision: 20, scale: 8 }).default('0'),
  entryCount: integer('entry_count'),
  firstEntryQuantity: numeric('first_entry_quantity', { precision: 20, scale: 8 }),
  lastEntryPrice: numeric('last_entry_price', { precision: 20, scale: 8 }),
  usedFibonacciLevels: text('used_fibonacci_levels'),
  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('trade_executions_user_id_idx').on(table.userId),
  walletIdIdx: index('trade_executions_wallet_id_idx').on(table.walletId),
  statusIdx: index('trade_executions_status_idx').on(table.status),
  openedAtIdx: index('trade_executions_opened_at_idx').on(table.openedAt),
  setupTypeIdx: index('trade_executions_setup_type_idx').on(table.setupType),
  marketTypeIdx: index('trade_executions_market_type_idx').on(table.marketType),
  walletStatusIdx: index('trade_executions_wallet_status_idx').on(table.walletId, table.status),
  walletClosedIdx: index('trade_executions_wallet_closed_idx').on(table.walletId, table.status, table.closedAt),
  closedByWalletIdx: index('trade_executions_wallet_closed_at_idx')
    .on(table.walletId, table.closedAt.desc())
    .where(sql`${table.status} = 'closed'`),
}));

export const incomeEvents = pgTable('income_events', {
  id: serial('id').primaryKey(),
  walletId: varchar('wallet_id', { length: 255 })
    .notNull()
    .references(() => wallets.id, { onDelete: 'cascade' }),
  userId: varchar('user_id', { length: 255 })
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  binanceTranId: bigint('binance_tran_id', { mode: 'number' }).notNull(),
  incomeType: varchar('income_type', { length: 30 }).$type<IncomeType>().notNull(),
  amount: numeric({ precision: 20, scale: 8 }).notNull(),
  asset: varchar({ length: 10 }).notNull(),
  symbol: varchar({ length: 20 }),
  executionId: varchar('execution_id', { length: 255 }),
  info: varchar({ length: 120 }),
  tradeId: varchar('trade_id', { length: 120 }),
  source: varchar({ length: 10 })
    .$type<'binance' | 'paper' | 'manual'>()
    .default('binance')
    .notNull(),
  incomeTime: timestamp('income_time', { withTimezone: true, mode: 'date' }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).defaultNow().notNull(),
}, (table) => ({
  // Binance emits multiple income events with the same tranId for a
  // single trade — typically one REALIZED_PNL plus one COMMISSION
  // (and optionally a FUNDING_FEE / INSURANCE_CLEAR). The dedup key
  // must include incomeType, otherwise we keep only the first event
  // we see for that tranId and silently drop the others. Calendar
  // and analytics widgets then under-count fees by ~50% on active
  // wallets (incident 2026-05-09: today's COMMISSION sum was -$213.72
  // in DB vs -$451.14 on Binance because 215 commission rows had
  // already been inserted as REALIZED_PNL with the same tranId).
  walletTranTypeUnique: uniqueIndex('income_events_wallet_tran_type_idx')
    .on(table.walletId, table.binanceTranId, table.incomeType),
  walletTimeIdx: index('income_events_wallet_time_idx').on(table.walletId, table.incomeTime),
  walletTypeTimeIdx: index('income_events_wallet_type_time_idx').on(table.walletId, table.incomeType, table.incomeTime),
  executionIdx: index('income_events_execution_idx').on(table.executionId),
}));

export const tradeCooldowns = pgTable('trade_cooldowns', {
  id: serial('id').primaryKey(),
  strategyId: varchar('strategy_id', { length: 100 }).notNull(),
  symbol: varchar({ length: 20 }).notNull(),
  interval: varchar({ length: 10 }).notNull(),
  lastExecutionId: varchar('last_execution_id', { length: 50 }).notNull(),
  lastExecutionAt: timestamp('last_execution_at', { mode: 'date' }).notNull(),
  cooldownUntil: timestamp('cooldown_until', { mode: 'date' }).notNull(),
  cooldownMinutes: integer('cooldown_minutes').notNull(),
  walletId: varchar('wallet_id', { length: 50 }).notNull(),
  reason: varchar({ length: 100 }),
  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
}, (table) => ({
  uniqueCooldown: unique().on(table.strategyId, table.symbol, table.interval, table.walletId),
  lookupIdx: index('trade_cooldowns_lookup_idx').on(table.strategyId, table.symbol, table.interval, table.walletId),
  expiryIdx: index('trade_cooldowns_expiry_idx').on(table.cooldownUntil),
  walletIdx: index('trade_cooldowns_wallet_idx').on(table.walletId),
}));

export const strategyPerformance = pgTable('strategy_performance', {
  id: serial('id').primaryKey(),
  strategyId: varchar('strategy_id', { length: 100 }).notNull(),
  symbol: varchar({ length: 20 }).notNull(),
  interval: varchar({ length: 10 }).notNull(),
  totalTrades: integer('total_trades').default(0).notNull(),
  winningTrades: integer('winning_trades').default(0).notNull(),
  losingTrades: integer('losing_trades').default(0).notNull(),
  breakevenTrades: integer('breakeven_trades').default(0).notNull(),
  winRate: numeric('win_rate', { precision: 5, scale: 2 }).default('0').notNull(),
  totalPnl: numeric('total_pnl', { precision: 20, scale: 8 }).default('0').notNull(),
  totalPnlPercent: numeric('total_pnl_percent', { precision: 10, scale: 4 }).default('0').notNull(),
  avgWin: numeric('avg_win', { precision: 10, scale: 4 }).default('0').notNull(),
  avgLoss: numeric('avg_loss', { precision: 10, scale: 4 }).default('0').notNull(),
  avgRr: numeric('avg_rr', { precision: 10, scale: 4 }).default('0').notNull(),
  maxDrawdown: numeric('max_drawdown', { precision: 10, scale: 4 }).default('0').notNull(),
  maxConsecutiveLosses: integer('max_consecutive_losses').default(0).notNull(),
  currentConsecutiveLosses: integer('current_consecutive_losses').default(0).notNull(),
  avgSlippagePercent: numeric('avg_slippage_percent', { precision: 10, scale: 4 }).default('0').notNull(),
  avgExecutionTimeMs: integer('avg_execution_time_ms').default(0).notNull(),
  lastTradeAt: timestamp('last_trade_at', { mode: 'date' }),
  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (table) => ({
  uniqueStrategy: unique().on(table.strategyId, table.symbol, table.interval),
  lookupIdx: index('strategy_performance_lookup_idx').on(table.strategyId, table.symbol, table.interval),
  updatedIdx: index('strategy_performance_updated_idx').on(table.updatedAt.desc()),
  winRateIdx: index('strategy_performance_win_rate_idx').on(table.winRate.desc()),
}));

export const scalpingConfig = pgTable('scalping_config', {
  id: varchar({ length: 255 }).primaryKey(),
  userId: varchar('user_id', { length: 255 })
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  walletId: varchar('wallet_id', { length: 255 })
    .notNull()
    .references(() => wallets.id, { onDelete: 'cascade' }),
  isEnabled: boolean('is_enabled').default(false).notNull(),
  symbols: text().default('[]').notNull(),
  enabledStrategies: text('enabled_strategies').default('["imbalance"]').notNull(),
  executionMode: varchar('execution_mode', { length: 20 })
    .default('MARKET')
    .$type<'POST_ONLY' | 'IOC' | 'MARKET'>(),
  positionSizePercent: numeric('position_size_percent', { precision: 5, scale: 2 }).default('2.00'),
  maxConcurrentPositions: integer('max_concurrent_positions').default(2),
  maxDailyTrades: integer('max_daily_trades').default(50),
  maxDailyLossPercent: numeric('max_daily_loss_percent', { precision: 5, scale: 2 }).default('2.00'),
  leverage: integer().default(3),
  marginType: varchar('margin_type', { length: 10 }).default('CROSSED').$type<'CROSSED' | 'ISOLATED'>(),
  imbalanceThreshold: numeric('imbalance_threshold', { precision: 5, scale: 3 }).default('0.150'),
  cvdDivergenceBars: integer('cvd_divergence_bars').default(5),
  vwapDeviationSigma: numeric('vwap_deviation_sigma', { precision: 4, scale: 2 }).default('0.50'),
  largeTradeMult: numeric('large_trade_mult', { precision: 4, scale: 1 }).default('2.0'),
  absorptionThreshold: numeric('absorption_threshold', { precision: 4, scale: 1 }).default('1.5'),
  maxSpreadPercent: numeric('max_spread_percent', { precision: 5, scale: 4 }).default('0.1500'),
  microTrailingTicks: integer('micro_trailing_ticks').default(8),
  ticksPerBar: integer('ticks_per_bar').default(233),
  volumePerBar: numeric('volume_per_bar', { precision: 20, scale: 8 }).default('1000'),
  depthLevels: integer('depth_levels').default(20),
  circuitBreakerEnabled: boolean('circuit_breaker_enabled').default(true).notNull(),
  circuitBreakerLossPercent: numeric('circuit_breaker_loss_percent', { precision: 5, scale: 2 }).default('2.00'),
  circuitBreakerMaxTrades: integer('circuit_breaker_max_trades').default(50),
  signalInterval: varchar('signal_interval', { length: 5 }).default('3m'),
  directionMode: varchar('direction_mode', { length: 15 }).$type<'auto' | 'long_only' | 'short_only'>().default('auto').notNull(),
  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (table) => ({
  userIdx: index('scalping_config_user_idx').on(table.userId),
  walletIdx: uniqueIndex('scalping_config_wallet_idx').on(table.walletId),
}));

export const symbolTrailingStopOverrides = pgTable('symbol_trailing_stop_overrides', {
  id: serial('id').primaryKey(),
  walletId: varchar('wallet_id', { length: 255 })
    .notNull()
    .references(() => wallets.id, { onDelete: 'cascade' }),
  symbol: varchar({ length: 20 }).notNull(),
  useIndividualConfig: boolean('use_individual_config').default(false).notNull(),
  trailingStopEnabled: boolean('trailing_stop_enabled'),
  trailingActivationPercentLong: numeric('trailing_activation_percent_long', { precision: 5, scale: 4 }),
  trailingActivationPercentShort: numeric('trailing_activation_percent_short', { precision: 5, scale: 4 }),
  trailingDistancePercentLong: numeric('trailing_distance_percent_long', { precision: 5, scale: 4 }),
  trailingDistancePercentShort: numeric('trailing_distance_percent_short', { precision: 5, scale: 4 }),
  useAdaptiveTrailing: boolean('use_adaptive_trailing'),
  useProfitLockDistance: boolean('use_profit_lock_distance'),
  trailingDistanceMode: varchar('trailing_distance_mode', { length: 10 })
    .$type<'auto' | 'fixed'>(),
  trailingStopOffsetPercent: numeric('trailing_stop_offset_percent', { precision: 5, scale: 4 }),
  trailingActivationModeLong: varchar('trailing_activation_mode_long', { length: 10 })
    .$type<'auto' | 'manual'>(),
  trailingActivationModeShort: varchar('trailing_activation_mode_short', { length: 10 })
    .$type<'auto' | 'manual'>(),
  trailingActivationPriceLong: numeric('trailing_activation_price_long', { precision: 20, scale: 8 }),
  trailingActivationPriceShort: numeric('trailing_activation_price_short', { precision: 20, scale: 8 }),
  trailingActivationSetAtLong: timestamp('trailing_activation_set_at_long', { mode: 'date' }),
  trailingActivationSetAtShort: timestamp('trailing_activation_set_at_short', { mode: 'date' }),
  manualTrailingActivatedLong: boolean('manual_trailing_activated_long').default(false),
  manualTrailingActivatedShort: boolean('manual_trailing_activated_short').default(false),
  indicatorInterval: varchar('indicator_interval', { length: 10 }),
  createdAt: timestamp('created_at', { mode: 'date' }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { mode: 'date' }).defaultNow().notNull(),
}, (table) => ({
  walletSymbolIdx: uniqueIndex('symbol_ts_override_wallet_symbol_idx').on(table.walletId, table.symbol),
}));

export type AutoTradingConfig = typeof autoTradingConfig.$inferSelect;
export type NewAutoTradingConfig = typeof autoTradingConfig.$inferInsert;

export type TradingProfileRow = typeof tradingProfiles.$inferSelect;
export type NewTradingProfileRow = typeof tradingProfiles.$inferInsert;

export type TradeExecution = typeof tradeExecutions.$inferSelect;
export type NewTradeExecution = typeof tradeExecutions.$inferInsert;

export type IncomeEvent = typeof incomeEvents.$inferSelect;
export type NewIncomeEvent = typeof incomeEvents.$inferInsert;

export type TradeCooldown = typeof tradeCooldowns.$inferSelect;
export type NewTradeCooldown = typeof tradeCooldowns.$inferInsert;

export type StrategyPerformance = typeof strategyPerformance.$inferSelect;
export type NewStrategyPerformance = typeof strategyPerformance.$inferInsert;

export type ScalpingConfig = typeof scalpingConfig.$inferSelect;
export type NewScalpingConfig = typeof scalpingConfig.$inferInsert;

export type SymbolTrailingStopOverride = typeof symbolTrailingStopOverrides.$inferSelect;
export type NewSymbolTrailingStopOverride = typeof symbolTrailingStopOverrides.$inferInsert;

/**
 * Rolling history of confluence L/S scores keyed by (user, profile,
 * symbol, interval, marketType, recordedAt). Each call to
 * `evaluateConfluence` writes a row; backfill scripts can populate
 * historical rows by simulating the evaluator at past kline closes.
 *
 * Used to seed the confluence score chart on mount so the user sees
 * trend across days, not just the live polling window.
 */
export const confluenceScoreHistory = pgTable('confluence_score_history', {
  id: serial('id').primaryKey(),
  userId: varchar('user_id', { length: 255 })
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  profileId: varchar('profile_id', { length: 255 })
    .notNull()
    .references(() => tradingProfiles.id, { onDelete: 'cascade' }),
  symbol: varchar({ length: 32 }).notNull(),
  interval: varchar({ length: 10 }).notNull(),
  marketType: varchar('market_type', { length: 10 }).$type<MarketType>().default('FUTURES').notNull(),
  scoreLong: numeric('score_long', { precision: 5, scale: 2 }).notNull(),
  scoreShort: numeric('score_short', { precision: 5, scale: 2 }).notNull(),
  recordedAt: timestamp('recorded_at', { mode: 'date' }).defaultNow().notNull(),
  source: varchar({ length: 20 }).default('live').notNull(),
}, (table) => ({
  scopeRecordedAtIdx: index('confluence_score_history_scope_idx').on(
    table.profileId, table.symbol, table.interval, table.marketType, table.recordedAt,
  ),
  uniqRow: uniqueIndex('confluence_score_history_unique_idx').on(
    table.profileId, table.symbol, table.interval, table.marketType, table.recordedAt,
  ),
}));

export type ConfluenceScoreHistoryRow = typeof confluenceScoreHistory.$inferSelect;
export type NewConfluenceScoreHistoryRow = typeof confluenceScoreHistory.$inferInsert;
