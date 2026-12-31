export const UNAVAILABLE_OPACITY = 0.45;
export const DISABLED_OPACITY = 0.6;

export const QUICK_START_COUNT = 20;
export const COUNT_DEBOUNCE_MS = 500;
export const SAVE_DEBOUNCE_MS = 300;
export const MAX_LEVERAGE = 125;

export const MARKET_CONDITIONS_STALE_MS = 60_000;

export const WALLET_RISK_DEFAULTS = {
  manualPositionSizePercent: 2.5,
  maxGlobalExposurePercent: 100,
  maxDrawdownPercent: 15,
  maxRiskPerStopPercent: 2,
  fibonacciTargetLevelLong: '3.618',
  fibonacciTargetLevelShort: '1.272',
} as const;
