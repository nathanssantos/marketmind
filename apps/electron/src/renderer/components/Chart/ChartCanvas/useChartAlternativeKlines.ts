import type { Kline } from '@marketmind/types';
import { useOrderFlowMetrics, type OrderFlowHistoryEntry } from '@renderer/hooks/useOrderFlowMetrics';
import type { MutableRefObject, RefObject } from 'react';
import { useEffect, useRef } from 'react';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

const mapHistoryToKlineValues = (
  history: OrderFlowHistoryEntry[],
  klines: Kline[],
  selector: (entry: OrderFlowHistoryEntry) => number,
  fallback: number,
): (number | null)[] => {
  if (history.length === 0 || klines.length === 0) return [];
  const values: (number | null)[] = new Array(klines.length).fill(null);
  let histIdx = 0;
  for (let i = 0; i < klines.length && histIdx < history.length; i++) {
    const kline = klines[i];
    if (!kline) continue;
    let lastMatch: number | null = null;
    while (histIdx < history.length && history[histIdx]!.timestamp <= kline.closeTime) {
      if (history[histIdx]!.timestamp >= kline.openTime) lastMatch = selector(history[histIdx]!);
      histIdx++;
    }
    if (lastMatch !== null) values[i] = lastMatch;
  }
  if (values[values.length - 1] === null) values[values.length - 1] = fallback;
  return values;
};

export interface UseChartAlternativeKlinesProps {
  klines: Kline[];
  symbol?: string;
  needsOrderFlowMetrics: boolean;
  managerRef: RefObject<CanvasManager | null>;
}

export interface UseChartAlternativeKlinesResult {
  effectiveKlines: Kline[];
  cvdValuesRef: MutableRefObject<(number | null)[]>;
  imbalanceValuesRef: MutableRefObject<(number | null)[]>;
}

export const useChartAlternativeKlines = ({
  klines,
  symbol,
  needsOrderFlowMetrics,
  managerRef,
}: UseChartAlternativeKlinesProps): UseChartAlternativeKlinesResult => {
  const orderFlowMetrics = useOrderFlowMetrics(needsOrderFlowMetrics ? (symbol ?? null) : null, needsOrderFlowMetrics);

  const cvdValuesRef = useRef<(number | null)[]>([]);
  const imbalanceValuesRef = useRef<(number | null)[]>([]);

  useEffect(() => {
    if (!needsOrderFlowMetrics || klines.length === 0) {
      cvdValuesRef.current = [];
      return;
    }
    cvdValuesRef.current = mapHistoryToKlineValues(orderFlowMetrics.metricsHistory(), klines, (e) => e.cvd, orderFlowMetrics.cvd);
    managerRef.current?.markDirty('overlays');
  }, [needsOrderFlowMetrics, klines, orderFlowMetrics.cvd, orderFlowMetrics.metricsHistory, managerRef]);

  useEffect(() => {
    if (!needsOrderFlowMetrics || klines.length === 0) {
      imbalanceValuesRef.current = [];
      return;
    }
    imbalanceValuesRef.current = mapHistoryToKlineValues(orderFlowMetrics.metricsHistory(), klines, (e) => e.imbalanceRatio, orderFlowMetrics.imbalanceRatio);
    managerRef.current?.markDirty('overlays');
  }, [needsOrderFlowMetrics, klines, orderFlowMetrics.imbalanceRatio, orderFlowMetrics.metricsHistory, managerRef]);

  return {
    effectiveKlines: klines,
    cvdValuesRef,
    imbalanceValuesRef,
  };
};
