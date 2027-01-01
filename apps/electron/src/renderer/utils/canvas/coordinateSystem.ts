import { CHART_CONFIG } from '@shared/constants';
import type { Kline, Viewport } from '@marketmind/types';
import { getKlineHigh, getKlineLow, getKlineVolume } from '@marketmind/types';

export interface Bounds {
  minPrice: number;
  maxPrice: number;
  minVolume: number;
  maxVolume: number;
}

export interface Dimensions {
  width: number;
  height: number;
  chartHeight: number;
  chartWidth: number;
}

const zeroWhenNeverSet = (extreme: number): number => (Number.isFinite(extreme) ? extreme : 0);

export const calculateBounds = (klines: Kline[], viewport: Viewport): Bounds => {
  const visibleStart = Math.floor(viewport.start);
  const visibleEnd = Math.min(Math.ceil(viewport.end), klines.length);

  if (visibleStart >= visibleEnd) {
    return {
      minPrice: 0,
      maxPrice: 0,
      minVolume: 0,
      maxVolume: 0,
    };
  }

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let minVolume = Infinity;
  let maxVolume = -Infinity;

  for (let i = visibleStart; i < visibleEnd; i++) {
    const kline = klines[i];
    if (!kline) continue;

    const high = getKlineHigh(kline);
    const low = getKlineLow(kline);
    const volume = getKlineVolume(kline);

    if (high > maxPrice) maxPrice = high;
    if (low < minPrice) minPrice = low;
    if (volume > maxVolume) maxVolume = volume;
    if (volume < minVolume) minVolume = volume;
  }

  const lowestPrice = zeroWhenNeverSet(minPrice);
  const highestPrice = zeroWhenNeverSet(maxPrice);
  const padding = (highestPrice - lowestPrice) * CHART_CONFIG.PRICE_RANGE_PADDING;

  return {
    minPrice: lowestPrice - padding,
    maxPrice: highestPrice + padding,
    minVolume: zeroWhenNeverSet(minVolume),
    maxVolume: zeroWhenNeverSet(maxVolume),
  };
};

export interface PriceScale {
  bounds: Bounds;
  dimensions: Dimensions;
  paddingTop: number;
  paddingBottom: number;
  flipped?: boolean;
}

export const priceToY = (price: number, { bounds, dimensions, paddingTop, paddingBottom, flipped = false }: PriceScale): number => {
  const { minPrice, maxPrice } = bounds;
  const { chartHeight } = dimensions;
  const priceRange = maxPrice - minPrice;

  if (priceRange === 0) return chartHeight / 2;

  const availableHeight = chartHeight - paddingTop - paddingBottom;
  const ratio = (price - minPrice) / priceRange;
  return flipped
    ? paddingTop + ratio * availableHeight
    : chartHeight - paddingBottom - ratio * availableHeight;
};

export const yToPrice = (y: number, { bounds, dimensions, paddingTop, paddingBottom, flipped = false }: PriceScale): number => {
  const { minPrice, maxPrice } = bounds;
  const { chartHeight } = dimensions;
  const priceRange = maxPrice - minPrice;

  if (priceRange === 0) return minPrice;

  const availableHeight = chartHeight - paddingTop - paddingBottom;
  const ratio = flipped
    ? (y - paddingTop) / availableHeight
    : (chartHeight - paddingBottom - y) / availableHeight;
  return minPrice + ratio * priceRange;
};

export interface ClampViewportOptions {
  minKlinesVisible?: number;
  futureExtension?: number;
}

export const clampViewport = (
  viewport: Viewport,
  klineCount: number,
  options: ClampViewportOptions = {},
): Viewport => {
  const {
    minKlinesVisible = CHART_CONFIG.MIN_VISIBLE_KLINES,
    futureExtension = CHART_CONFIG.FUTURE_VIEWPORT_EXTENSION,
  } = options;

  let { start, end } = viewport;
  const visibleCount = end - start;

  if (visibleCount < minKlinesVisible) {
    const center = (start + end) / 2;
    start = center - minKlinesVisible / 2;
    end = center + minKlinesVisible / 2;
  }

  const maxFuture = futureExtension === 0
    ? 0
    : Math.max(CHART_CONFIG.MIN_FUTURE_KLINES, Math.floor(visibleCount * futureExtension));
  const maxEnd = klineCount + maxFuture;

  if (start < 0) {
    end -= start;
    start = 0;
  }

  if (end > maxEnd) {
    start -= end - maxEnd;
    end = maxEnd;
  }

  if (start < 0) {
    start = 0;
  }

  return {
    ...viewport,
    start: Math.max(0, start),
    end: Math.min(maxEnd, end),
  };
};
