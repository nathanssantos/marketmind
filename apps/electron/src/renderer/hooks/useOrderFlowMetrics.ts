import { useMemo } from 'react';
import { useLiveStream } from './useLiveStream';
import { useSymbolStreamSubscription } from './socket';

export interface OrderFlowMetrics {
  cvd: number;
  imbalanceRatio: number;
  microprice: number;
  spreadPercent: number;
  absorptionScore: number;
  exhaustionScore: number;
}

export const useOrderFlowMetrics = (symbol: string | null): OrderFlowMetrics => {
  useSymbolStreamSubscription('orderFlowMetrics', symbol ?? undefined);
  const metrics = useLiveStream('orderFlowMetrics:update', { enabled: !!symbol });

  return useMemo(() => ({
    cvd: metrics?.cvd ?? 0,
    imbalanceRatio: metrics?.imbalanceRatio ?? 0,
    microprice: metrics?.microprice ?? 0,
    spreadPercent: metrics?.spreadPercent ?? 0,
    absorptionScore: metrics?.absorptionScore ?? 0,
    exhaustionScore: metrics?.exhaustionScore ?? 0,
  }), [metrics]);
};
