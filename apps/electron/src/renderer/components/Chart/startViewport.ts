import type { Viewport } from '@marketmind/types';
import { CHART_CONFIG } from '@shared/constants';

const EMPTY_VIEWPORT: Viewport = {
  start: 0,
  end: CHART_CONFIG.INITIAL_KLINES_VISIBLE,
  klineWidth: CHART_CONFIG.DEFAULT_KLINE_WIDTH,
  klineSpacing: CHART_CONFIG.KLINE_SPACING,
  width: 0,
  height: 0,
  priceMin: 0,
  priceMax: 0,
};

const visibleCountOf = (klineCount: number): number => Math.min(CHART_CONFIG.INITIAL_KLINES_VISIBLE, klineCount);

export const endWithFutureSpace = (klineCount: number): number =>
  klineCount + Math.max(CHART_CONFIG.MIN_FUTURE_KLINES, Math.floor(visibleCountOf(klineCount) * CHART_CONFIG.INITIAL_FUTURE_EXTENSION));

export const startViewportOf = (klineCount: number): Viewport => ({
  ...EMPTY_VIEWPORT,
  start: Math.max(0, klineCount - visibleCountOf(klineCount)),
  end: endWithFutureSpace(klineCount),
});

export const isViewportAtEnd = ({ end }: Viewport, klineCount: number): boolean => Math.abs(end - klineCount) < 1;
