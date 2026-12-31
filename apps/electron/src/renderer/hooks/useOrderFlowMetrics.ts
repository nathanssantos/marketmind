import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useLiveStream } from './useLiveStream';
import { useSymbolStreamSubscription } from './socket';

const MAX_HISTORY = 2000;

export interface OrderFlowHistoryEntry {
  cvd: number;
  imbalanceRatio: number;
  timestamp: number;
}

export interface OrderFlowMetrics {
  cvd: number;
  imbalanceRatio: number;
  microprice: number;
  spreadPercent: number;
  absorptionScore: number;
  exhaustionScore: number;
  metricsHistory: () => OrderFlowHistoryEntry[];
}

export const useOrderFlowMetrics = (symbol: string | null, enabled = true): OrderFlowMetrics => {
  const historyRef = useRef<OrderFlowHistoryEntry[]>([]);

  useEffect(() => {
    historyRef.current = [];
  }, [symbol]);

  useSymbolStreamSubscription('orderFlowMetrics', enabled && symbol ? symbol : undefined);

  const recordHistory = useCallback((data: { cvd: number; imbalanceRatio: number }) => {
    const history = historyRef.current;
    history.push({
      cvd: data.cvd,
      imbalanceRatio: data.imbalanceRatio,
      timestamp: Date.now(),
    });
    if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);
  }, []);

  const metrics = useLiveStream('orderFlowMetrics:update', {
    enabled: enabled && !!symbol,
    onRawTick: recordHistory,
  });

  const getHistory = useCallback(() => historyRef.current, []);

  return useMemo(() => ({
    cvd: metrics?.cvd ?? 0,
    imbalanceRatio: metrics?.imbalanceRatio ?? 0,
    microprice: metrics?.microprice ?? 0,
    spreadPercent: metrics?.spreadPercent ?? 0,
    absorptionScore: metrics?.absorptionScore ?? 0,
    exhaustionScore: metrics?.exhaustionScore ?? 0,
    metricsHistory: getHistory,
  }), [metrics, getHistory]);
};
