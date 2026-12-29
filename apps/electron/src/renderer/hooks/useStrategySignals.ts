import type { ArmingLevel, StrategySignal } from '@marketmind/trading-core';
import { TIME_MS, type MarketType } from '@marketmind/types';
import { useStrategyStore } from '../store/strategyStore';
import { trpc } from '../utils/trpc';
import { useIsCustomSymbol } from './useIsCustomSymbol';

const SIGNAL_INTERVALS = ['4h', '1d'] as const;
type SignalInterval = (typeof SIGNAL_INTERVALS)[number];

const REFRESH_MS = TIME_MS.MINUTE;
const NO_STRATEGIES: string[] = [];
const NO_SIGNALS: { signals: StrategySignal[]; arming: ArmingLevel[] } = { signals: [], arming: [] };

const toSignalInterval = (timeframe: string): SignalInterval | undefined =>
  SIGNAL_INTERVALS.find((interval) => interval === timeframe);

interface UseStrategySignalsOptions {
  panelId: string | undefined;
  symbol: string | undefined;
  timeframe: string;
  marketType: MarketType | undefined;
  visible: boolean;
}

export const useStrategySignals = ({
  panelId,
  symbol,
  timeframe,
  marketType = 'FUTURES',
  visible,
}: UseStrategySignalsOptions): typeof NO_SIGNALS => {
  const strategyIds = useStrategyStore((s) => (panelId ? s.enabledIdsByPanelId[panelId] : undefined)) ?? NO_STRATEGIES;
  const interval = toSignalInterval(timeframe);
  const isCustomSymbol = useIsCustomSymbol(symbol);
  const enabled = visible && !!symbol && !!interval && !isCustomSymbol && strategyIds.length > 0;

  const { data } = trpc.strategySignals.list.useQuery(
    { symbol: symbol ?? '', interval: interval ?? '4h', marketType, strategyIds },
    { enabled, refetchInterval: REFRESH_MS, staleTime: REFRESH_MS },
  );

  return enabled && data ? data : NO_SIGNALS;
};
