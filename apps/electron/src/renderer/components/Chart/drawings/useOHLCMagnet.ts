import type { Kline } from '@marketmind/types';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { getKlineOpen, getKlineHigh, getKlineLow, getKlineClose } from '@marketmind/types';
import { useCallback } from 'react';

const SNAP_PIXEL_THRESHOLD = 12;
const INDEX_RANGE = 3;

const KLINE_PRICES = {
  open: getKlineOpen,
  high: getKlineHigh,
  low: getKlineLow,
  close: getKlineClose,
};
const OHLC_TYPES = ['open', 'high', 'low', 'close'] as const;

interface OHLCSnapResult {
  snappedIndex: number;
  snappedPrice: number;
  snapped: boolean;
  ohlcType: keyof typeof KLINE_PRICES | null;
  distance: number;
}

interface UseOHLCMagnetProps {
  manager: CanvasManager | null;
  klines: Kline[];
  enabled: boolean;
}

const notSnapped = (snappedIndex: number, snappedPrice: number): OHLCSnapResult => ({
  snappedIndex,
  snappedPrice,
  snapped: false,
  ohlcType: null,
  distance: Infinity,
});

const closestKlinePrice = (manager: CanvasManager, klines: Kline[], centerIndex: number, mouseX: number, mouseY: number): OHLCSnapResult => {
  let closest = notSnapped(centerIndex, manager.yToPrice(mouseY));
  const lastIndex = Math.min(klines.length - 1, centerIndex + INDEX_RANGE);

  for (let index = Math.max(0, centerIndex - INDEX_RANGE); index <= lastIndex; index++) {
    const kline = klines[index];
    if (!kline) continue;
    const dx = mouseX - manager.indexToCenterX(index);

    for (const ohlcType of OHLC_TYPES) {
      const price = KLINE_PRICES[ohlcType](kline);
      const dy = mouseY - manager.priceToY(price);
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance >= SNAP_PIXEL_THRESHOLD || distance >= closest.distance) continue;
      closest = { snappedIndex: index, snappedPrice: price, snapped: true, ohlcType, distance };
    }
  }

  return closest;
};

export const useOHLCMagnet = ({ manager, klines, enabled }: UseOHLCMagnetProps): { snap: (mouseX: number, mouseY: number) => OHLCSnapResult } => {
  const snap = useCallback((mouseX: number, mouseY: number): OHLCSnapResult => {
    const dimensions = manager?.getDimensions();
    if (!manager || !dimensions) return notSnapped(0, 0);

    const { start, end } = manager.getViewport();
    const centerIndex = Math.round(start + (mouseX / dimensions.chartWidth) * (end - start));
    if (!enabled) return notSnapped(centerIndex, manager.yToPrice(mouseY));
    return closestKlinePrice(manager, klines, centerIndex, mouseX, mouseY);
  }, [manager, klines, enabled]);

  return { snap };
};
