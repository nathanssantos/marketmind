import type { Kline, MarketType } from '@marketmind/types';
import type { KlineSource } from '@renderer/hooks/klineFeed/LiveKlineSeries';
import type { NativeEvaluatorContext } from '@renderer/lib/indicators/nativeEvaluators';
import { buildChartLiveDataKey, useChartLiveDataStore, type ChartLiveIndicatorEntry } from '@renderer/store/chartLiveDataStore';
import type { IndicatorInstance } from '@renderer/store/indicatorStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import type { IndicatorOutputs } from '@shared/types/indicatorOutputs';
import type { RefObject } from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useLatestRef } from '../useLatestRef';
import { buildBatches, runBatch, type IndicatorBatch } from './indicatorBatches';
import { followInstancesOfPanel } from './instancesOfPanel';

export interface UseGenericChartIndicatorsResult {
  outputsRef: RefObject<Map<string, IndicatorOutputs>>;
}

interface LiveDataTarget {
  symbol: string;
  marketType: MarketType;
  timeframe: string;
}

export interface UseGenericChartIndicatorsProps {
  klines: Kline[];
  externalContext: NativeEvaluatorContext;
  managerRef: RefObject<CanvasManager | null>;
  liveDataTarget: LiveDataTarget | null;
  klineSource?: KlineSource;
  panelId?: string;
}

const TICK_POLL_MS = 150;

const keyOf = ({ symbol, timeframe, marketType }: LiveDataTarget): string => buildChartLiveDataKey(symbol, timeframe, marketType);

const syncLiveData = (
  target: LiveDataTarget,
  instances: IndicatorInstance[],
  outputs: Map<string, IndicatorOutputs>,
  klines: Kline[],
): void => {
  const indicators = new Map<string, ChartLiveIndicatorEntry>();
  for (const { id, visible, userIndicatorId, catalogType } of instances) {
    const ownOutputs = visible ? outputs.get(id) : undefined;
    if (ownOutputs) indicators.set(userIndicatorId, { catalogType, outputs: ownOutputs });
  }
  useChartLiveDataStore.getState().setEntry(keyOf(target), {
    symbol: target.symbol,
    interval: target.timeframe,
    marketType: target.marketType,
    klines,
    indicators,
  });
};

const seriesSignature = (klines: Kline[]): string => `${klines.length}:${klines[0]?.openTime}:${klines.at(-1)?.openTime}`;

const contextSignature = ({ marketEvents, liquidityHeatmap, intervalMinutes }: NativeEvaluatorContext): string => {
  const buckets = liquidityHeatmap?.buckets.length ?? 0;
  const liquidations = liquidityHeatmap?.liquidations.length ?? 0;
  return `e${marketEvents?.length ?? 0}|h${buckets}|l${liquidations}|i${intervalMinutes ?? 0}`;
};

export const useGenericChartIndicators = ({
  klines,
  externalContext,
  managerRef,
  liveDataTarget,
  klineSource,
  panelId,
}: UseGenericChartIndicatorsProps): UseGenericChartIndicatorsResult => {
  perfMonitor.recordComponentRender('useGenericChartIndicators');
  const instancesRef = useRef<IndicatorInstance[]>([]);
  const batchesRef = useRef<IndicatorBatch[]>([]);
  const contextRef = useLatestRef(externalContext);
  const liveTargetRef = useLatestRef(liveDataTarget);
  const latestKlinesRef = useRef(klines);
  const outputsRef = useRef<Map<string, IndicatorOutputs>>(new Map());
  const isComputeQueuedRef = useRef(false);

  useLayoutEffect(() => {
    latestKlinesRef.current = klines;
  }, [klines]);

  const queueCompute = useCallback(() => {
    if (isComputeQueuedRef.current) return;
    isComputeQueuedRef.current = true;

    queueMicrotask(() => {
      isComputeQueuedRef.current = false;
      const latestKlines = latestKlinesRef.current;
      const outputs = outputsRef.current;

      outputs.clear();
      if (latestKlines.length > 0) {
        for (const batch of batchesRef.current) {
          const result = runBatch(latestKlines, batch, contextRef.current);
          for (const id of batch.instanceIds) outputs.set(id, result);
        }
      }

      managerRef.current?.markDirty('klines');
      if (liveTargetRef.current) syncLiveData(liveTargetRef.current, instancesRef.current, outputs, latestKlines);
    });
  }, [managerRef, contextRef, liveTargetRef]);

  useEffect(
    () => followInstancesOfPanel(panelId, (instances) => {
      instancesRef.current = instances;
      batchesRef.current = buildBatches(instances);
      queueCompute();
    }),
    [queueCompute, panelId],
  );

  const klinesSignature = useMemo(() => seriesSignature(klines), [klines]);
  const externalSignature = contextSignature(externalContext);

  useEffect(() => {
    queueCompute();
  }, [klinesSignature, externalSignature, queueCompute]);

  useEffect(() => {
    if (!klineSource) return;
    return klineSource.subscribe(() => {
      latestKlinesRef.current = klineSource.getKlines();
    });
  }, [klineSource]);

  const lastTickKeyRef = useRef('');
  useEffect(() => {
    const computeWhenTheLastKlineMoves = (): void => {
      const last = latestKlinesRef.current.at(-1);
      if (!last || managerRef.current?.isRecentlyPanning()) return;
      const tickKey = `${last.close}:${last.high}:${last.low}:${last.volume}`;
      if (tickKey === lastTickKeyRef.current) return;
      lastTickKeyRef.current = tickKey;
      queueCompute();
    };
    const pollId = setInterval(computeWhenTheLastKlineMoves, TICK_POLL_MS);
    return () => clearInterval(pollId);
  }, [managerRef, queueCompute]);

  const liveDataKey = liveDataTarget && keyOf(liveDataTarget);
  useEffect(() => {
    if (liveDataKey === null) return;
    return () => useChartLiveDataStore.getState().clearEntry(liveDataKey);
  }, [liveDataKey]);

  return useMemo(() => ({ outputsRef }), []);
};
