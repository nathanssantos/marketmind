import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { usePriceStore } from '@renderer/store/priceStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';
import { endWithFutureSpace, isViewportAtEnd, startViewportOf } from './startViewport';

const SIGNIFICANT_COUNT_CHANGE = 0.5;

interface SeriesEdges {
  count: number;
  firstOpenTime: number;
  lastOpenTime: number;
}

type SeriesChange = 'first-load' | 'older-klines-added' | 'series-replaced' | 'newer-klines-added' | 'same-count';

interface ViewportFollow {
  manager: CanvasManager;
  addedCount: number;
  previous: SeriesEdges;
  current: SeriesEdges;
  wasAtEndRef: RefObject<boolean>;
}

const edgesOf = (klines: Kline[]): SeriesEdges => ({
  count: klines.length,
  firstOpenTime: klines[0]?.openTime ?? 0,
  lastOpenTime: klines.at(-1)?.openTime ?? 0,
});

const changeBetween = (previous: SeriesEdges, current: SeriesEdges): SeriesChange => {
  const hasGrown = current.count > previous.count;
  const startsElsewhere = current.firstOpenTime !== previous.firstOpenTime && current.count > 0 && previous.firstOpenTime > 0;
  const startsEarlier = startsElsewhere && current.firstOpenTime < previous.firstOpenTime;
  if (startsEarlier && current.lastOpenTime === previous.lastOpenTime && hasGrown) return 'older-klines-added';

  const countChange = Math.abs(current.count - previous.count) / Math.max(previous.count, 1);
  if (startsElsewhere || (previous.count > 0 && countChange > SIGNIFICANT_COUNT_CHANGE)) return 'series-replaced';
  return hasGrown ? 'newer-klines-added' : 'same-count';
};

const shiftViewport = (manager: CanvasManager, klineCount: number): void => {
  const viewport = manager.getViewport();
  manager.setViewport({ ...viewport, start: viewport.start + klineCount, end: viewport.end + klineCount });
};

const wasFollowingTheEnd = ({ manager, previous, wasAtEndRef }: ViewportFollow): boolean =>
  wasAtEndRef.current || isViewportAtEnd(manager.getViewport(), previous.count);

const showReplacedSeries = (follow: ViewportFollow): void => {
  const { manager, previous, current, wasAtEndRef } = follow;
  const viewport = manager.getViewport();
  const visibleRange = viewport.end - viewport.start;
  const wasAtEnd = wasFollowingTheEnd(follow);

  if (previous.count > 0 && visibleRange > 0 && !wasAtEnd) {
    const end = current.count - (previous.count - viewport.end);
    const start = end - visibleRange;
    manager.setViewport({ ...viewport, start: Math.max(0, start), end: Math.max(start + 1, end) });
    manager.resetForSymbolChange();
  } else {
    manager.resetToInitialView();
  }
  wasAtEndRef.current = wasAtEnd;
};

const showNewerKlines = (follow: ViewportFollow): void => {
  const { manager, addedCount, previous, current, wasAtEndRef } = follow;
  const viewport = manager.getViewport();
  if (wasFollowingTheEnd(follow)) {
    manager.setViewport({ ...viewport, start: viewport.start + addedCount, end: endWithFutureSpace(current.count) });
    wasAtEndRef.current = true;
  } else if (viewport.end >= previous.count) {
    shiftViewport(manager, addedCount);
  }
};

const followSeriesChange: Record<SeriesChange, (follow: ViewportFollow) => void> = {
  'first-load': ({ manager, current, wasAtEndRef }) => {
    manager.setViewport(startViewportOf(current.count));
    manager.resetVerticalZoom();
    wasAtEndRef.current = true;
  },
  'older-klines-added': ({ manager, addedCount }) => shiftViewport(manager, addedCount),
  'series-replaced': showReplacedSeries,
  'newer-klines-added': showNewerKlines,
  'same-count': ({ manager, current, wasAtEndRef }) => {
    wasAtEndRef.current = isViewportAtEnd(manager.getViewport(), current.count);
  },
};

interface UseViewportFollowsKlinesProps {
  managerRef: RefObject<CanvasManager | null>;
  klines: Kline[];
  symbol?: string;
}

export const useViewportFollowsKlines = ({ managerRef, klines, symbol }: UseViewportFollowsKlinesProps): RefObject<boolean> => {
  const wasAtEndRef = useRef(true);
  const previousEdgesRef = useRef<SeriesEdges | null>(null);
  const isWaitingForKlinesRef = useRef(klines.length === 0);

  useEffect(() => {
    const manager = managerRef.current;
    if (!manager) return;

    const current = edgesOf(klines);
    const previous = previousEdgesRef.current ?? current;
    const isFirstLoad = isWaitingForKlinesRef.current && current.count > 0;
    if (isFirstLoad) isWaitingForKlinesRef.current = false;
    manager.setKlines(klines);

    followSeriesChange[isFirstLoad ? 'first-load' : changeBetween(previous, current)]({
      manager,
      addedCount: current.count - previous.count,
      previous,
      current,
      wasAtEndRef,
    });

    const lastKline = klines.at(-1);
    const closePrice = lastKline ? getKlineClose(lastKline) : 0;
    if (symbol && closePrice > 0) usePriceStore.getState().updatePrice(symbol, closePrice, 'chart');

    previousEdgesRef.current = current;
  }, [managerRef, klines, symbol]);

  return wasAtEndRef;
};
