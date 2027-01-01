export const FIB_LEVEL_OPTIONS = [
  { value: 'auto', labelKey: 'settings.algorithmicAutoTrading.directionMode.auto' },
  { value: '1', label: '100% (1.0)' },
  { value: '1.272', label: '127.2% (1.272)' },
  { value: '1.382', label: '138.2% (1.382)' },
  { value: '1.618', label: '161.8% (1.618)' },
  { value: '2', label: '200% (2.0)' },
  { value: '2.618', label: '261.8% (2.618)' },
  { value: '3', label: '300% (3.0)' },
  { value: '3.618', label: '361.8% (3.618)' },
  { value: '4.236', label: '423.6% (4.236)' },
];

export const TRADING_MODE_OPTIONS = [
  { value: 'auto', labelKey: 'trading.mode.auto' },
  { value: 'semi_assisted', labelKey: 'trading.mode.semiAssisted' },
];

export const DIRECTION_MODE_OPTIONS = [
  { value: 'auto', labelKey: 'settings.algorithmicAutoTrading.directionMode.auto' },
  { value: 'long_only', labelKey: 'settings.algorithmicAutoTrading.directionMode.longOnly' },
  { value: 'short_only', labelKey: 'settings.algorithmicAutoTrading.directionMode.shortOnly' },
];

export const SWING_RANGE_OPTIONS = [
  { value: 'nearest', labelKey: 'settings.algorithmicAutoTrading.tpMode.swingRange.nearest' },
  { value: 'extended', labelKey: 'settings.algorithmicAutoTrading.tpMode.swingRange.extended' },
];

export const STOP_MODE_OPTIONS = [
  { value: 'fibo_target', labelKey: 'tradingProfiles.optionLabels.fiboTarget' },
  { value: 'nearest_swing', labelKey: 'tradingProfiles.optionLabels.nearestSwing' },
];

export const TP_MODE_OPTIONS = [
  { value: 'default', labelKey: 'tradingProfiles.optionLabels.defaultAtr' },
  { value: 'fibonacci', labelKey: 'backtest.risk.fibonacci' },
];

export const TRAILING_MODE_OPTIONS = [
  { value: 'local', labelKey: 'tradingProfiles.optionLabels.localTrailing' },
  { value: 'binance', label: 'Binance' },
];

export const TRAILING_DISTANCE_MODE_OPTIONS = [
  { value: 'auto', labelKey: 'watcherManager.trailingStop.stopOffsetModeAuto' },
  { value: 'fixed', labelKey: 'watcherManager.trailingStop.stopOffsetModeFixed' },
];

export const ACTIVATION_MODE_OPTIONS = [
  { value: 'auto', labelKey: 'watcherManager.trailingStop.modeAuto' },
  { value: 'manual', labelKey: 'watcherManager.trailingStop.modeManual' },
];

export const ALL_FILTER_KEYS = [
  'useTrendFilter', 'useAdxFilter', 'useDirectionFilter', 'useSuperTrendFilter',
  'useStochasticFilter', 'useStochasticRecoveryFilter', 'useMomentumTimingFilter', 'useStochasticHtfFilter', 'useStochasticRecoveryHtfFilter',
  'useChoppinessFilter', 'choppinessThresholdHigh', 'choppinessThresholdLow', 'useVwapFilter', 'useMarketRegimeFilter', 'useBollingerSqueezeFilter', 'useFvgFilter',
  'useVolumeFilter', 'useObvCheckLong', 'useObvCheckShort', 'volumeFilterObvLookbackLong', 'volumeFilterObvLookbackShort',
  'useBtcCorrelationFilter', 'useFundingFilter', 'useMtfFilter',
  'useConfluenceScoring', 'confluenceMinScore', 'useCooldown', 'cooldownMinutes',
];

export const FIB_ENTRY_KEYS = ['fibonacciTargetLevelLong', 'fibonacciTargetLevelShort', 'fibonacciSwingRange', 'maxFibonacciEntryProgressPercentLong', 'maxFibonacciEntryProgressPercentShort', 'initialStopMode', 'tpCalculationMode'];
export const RR_KEYS = ['minRiskRewardRatioLong', 'minRiskRewardRatioShort'];
export const TRAILING_KEYS = ['trailingStopEnabled', 'trailingStopMode', 'trailingActivationPercentLong', 'trailingActivationPercentShort', 'trailingDistancePercentLong', 'trailingDistancePercentShort', 'trailingDistanceMode', 'trailingStopOffsetPercent', 'trailingActivationModeLong', 'trailingActivationModeShort', 'useAdaptiveTrailing'];
export const RISK_KEYS = ['positionSizePercent', 'maxDrawdownEnabled', 'maxDrawdownPercent', 'dailyLossLimit', 'maxRiskPerStopEnabled', 'maxRiskPerStopPercent'];
export const MODE_KEYS = ['tradingMode', 'directionMode'];

export const SETTINGS_OF_OVERRIDE: Record<string, string[]> = {
  useChoppinessFilter: ['choppinessThresholdHigh', 'choppinessThresholdLow'],
  useObvCheckLong: ['volumeFilterObvLookbackLong'],
  useObvCheckShort: ['volumeFilterObvLookbackShort'],
  useConfluenceScoring: ['confluenceMinScore'],
  useCooldown: ['cooldownMinutes'],
  maxDrawdownEnabled: ['maxDrawdownPercent'],
  maxRiskPerStopEnabled: ['maxRiskPerStopPercent'],
};
