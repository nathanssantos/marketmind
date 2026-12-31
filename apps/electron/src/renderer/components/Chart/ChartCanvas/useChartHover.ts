import type { Kline } from '@marketmind/types';
import type { KlineSource } from '@renderer/hooks/klineFeed/LiveKlineSeries';
import { makeChartKey, useChartHoverStore } from '@renderer/store/chartHoverStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import { useCallback, useEffect, useRef } from 'react';

interface UseChartHoverProps {
  symbol?: string;
  timeframe: string;
  klines: Kline[];
  klineSource?: KlineSource;
  isPanning: boolean;
  managerRef: RefObject<CanvasManager | null>;
}

interface UseChartHoverResult {
  hoveredKlineIndexRef: RefObject<number | undefined>;
  setHoveredKline: (kline: Kline | null, klineIndex?: number) => void;
}

export const useChartHover = ({ symbol, timeframe, klines, klineSource, isPanning, managerRef }: UseChartHoverProps): UseChartHoverResult => {
  const hoveredKlineIndexRef = useRef<number | undefined>(undefined);
  const chartKey = makeChartKey(symbol, timeframe);
  const shareHoveredKline = useChartHoverStore((s) => s.setHoveredKline);
  const shareCurrentKline = useChartHoverStore((s) => s.setCurrentKline);
  const clearChartHover = useChartHoverStore((s) => s.clearChart);

  const setHoveredKline = useCallback((kline: Kline | null, klineIndex?: number): void => {
    const nextIndex = kline ? klineIndex : undefined;
    if (hoveredKlineIndexRef.current !== nextIndex) {
      hoveredKlineIndexRef.current = nextIndex;
      managerRef.current?.markDirty('overlays');
    }
    shareHoveredKline(chartKey, kline);
  }, [chartKey, shareHoveredKline, managerRef]);

  useEffect(() => () => clearChartHover(chartKey), [chartKey, clearChartHover]);

  useEffect(() => {
    shareCurrentKline(chartKey, klines.at(-1) ?? null);
  }, [klines, chartKey, shareCurrentKline]);

  useEffect(() => {
    if (!klineSource) return;
    return klineSource.subscribe(() => shareCurrentKline(chartKey, klineSource.getKlines().at(-1) ?? null));
  }, [klineSource, chartKey, shareCurrentKline]);

  useEffect(() => {
    if (isPanning) setHoveredKline(null);
  }, [isPanning, setHoveredKline]);

  return { hoveredKlineIndexRef, setHoveredKline };
};
