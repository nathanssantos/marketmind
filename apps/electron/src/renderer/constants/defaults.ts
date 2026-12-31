import { INTERVAL_MS, TRAILING_STOP_USER_DEFAULTS } from '@marketmind/types';
import { CHART_CONFIG } from '@shared/constants/chartConfig';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';

export const INTERVAL_MS_MAP = INTERVAL_MS;

export const DEFAULT_TIMEFRAME = '1h' as const;

export const WALLET_TRAILING_DEFAULTS = {
  activationLong: TRAILING_STOP_USER_DEFAULTS.trailingActivationPercentLong,
  activationShort: TRAILING_STOP_USER_DEFAULTS.trailingActivationPercentShort,
  distanceLong: TRAILING_STOP_USER_DEFAULTS.trailingDistancePercentLong,
  distanceShort: TRAILING_STOP_USER_DEFAULTS.trailingDistancePercentShort,
  stopOffset: TRAILING_STOP_USER_DEFAULTS.trailingStopOffsetPercent,
} as const;

export const TRAILING_PERCENT_RANGES = {
  activation: { min: 50, max: 200 },
  distance: { min: 10, max: 80 },
  stopOffset: { min: 0, max: 10 },
} as const;

export const CHART_INITIAL_LOAD = 10_000;
export const CHART_PAGE_SIZE = 5_000;

export const DEFAULT_CHART_APPEARANCE: ChartAppearanceConfig = {
  rightMargin: CHART_CONFIG.CHART_RIGHT_MARGIN,
  volumeHeightRatio: CHART_CONFIG.VOLUME_HEIGHT_RATIO,
  klineSpacing: CHART_CONFIG.KLINE_SPACING,
  klineWickWidth: CHART_CONFIG.KLINE_WICK_WIDTH,
  gridLineWidth: CHART_CONFIG.GRID_LINE_WIDTH,
  currentPriceLineWidth: CHART_CONFIG.CURRENT_PRICE_LINE_WIDTH,
  currentPriceLineStyle: CHART_CONFIG.CURRENT_PRICE_LINE_STYLE,
  paddingTop: CHART_CONFIG.CANVAS_PADDING_TOP,
  paddingBottom: CHART_CONFIG.CANVAS_PADDING_BOTTOM,
  paddingLeft: CHART_CONFIG.CANVAS_PADDING_LEFT,
  paddingRight: CHART_CONFIG.CANVAS_PADDING_RIGHT,
};

export const DEFAULT_AUTO_UPDATE_SETTINGS = {
  autoCheckUpdates: true,
  autoDownloadUpdates: true,
  updateCheckInterval: 24,
} as const;

export const MIN_UPDATE_INTERVAL_MS = 100;
export const KLINE_WATCHDOG_TICK_MS = 1_000;
export const KLINE_ROLLOVER_GRACE_MS = 2_000;
export const KLINE_ROLLOVER_MAX_SYNTHETIC_BARS = 5;
export const KLINE_STREAM_SILENCE_MIN_MS = 45_000;
export const KLINE_STREAM_SILENCE_MAX_MS = 5 * 60_000;

export const ZOOM_DEFAULT = 100;
export const ZOOM_MIN = 70;
export const ZOOM_MAX = 150;
export const ZOOM_STEP = 10;
