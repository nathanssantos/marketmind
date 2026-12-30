import type { Kline, MarketType } from '@marketmind/types';
import type { IndicatorParamValue } from '@marketmind/trading-core';
import { INDICATOR_CATALOG } from '@marketmind/trading-core';
import { getNativeEvaluator, type NativeEvaluatorContext } from '@renderer/lib/indicators/nativeEvaluators';
import type { KlineSource } from '@renderer/hooks/useKlineLiveStream';
import { useIndicatorStore, type IndicatorInstance } from '@renderer/store/indicatorStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { buildChartLiveDataKey, useChartLiveDataStore, type ChartLiveIndicatorEntry } from '@renderer/store/chartLiveDataStore';
import { perfMonitor } from '@renderer/utils/canvas/perfMonitor';
import type { MutableRefObject } from 'react';
import { useCallback, useEffect, useMemo, useRef } from 'react';

export type IndicatorOutputSeries = (number | null)[];
export type IndicatorOutputs = Record<string, IndicatorOutputSeries>;

export interface UseGenericChartIndicatorsResult {
  outputsRef: MutableRefObject<Map<string, IndicatorOutputs>>;
}

export interface LiveDataTarget {
  symbol: string;
  marketType: MarketType;
  timeframe: string;
}

export interface BatchKey {
  scriptId: string;
  paramsHash: string;
  service: 'pine' | 'native';
  catalogType: string;
  params: Record<string, IndicatorParamValue>;
  instanceIds: string[];
}

export const COSMETIC_PARAM_KEYS = new Set(['color', 'lineWidth']);

const TICK_POLL_MS = 150;

export const stableSerialize = (params: Record<string, IndicatorParamValue>): string => {
  const keys = Object.keys(params).filter((k) => !COSMETIC_PARAM_KEYS.has(k)).sort();
  return keys.map((k) => `${k}=${params[k]}`).join('|');
};

export const buildBatches = (instances: IndicatorInstance[]): BatchKey[] => {
  const map = new Map<string, BatchKey>();
  for (const instance of instances) {
    if (!instance.visible) continue;
    const def = INDICATOR_CATALOG[instance.catalogType];
    if (!def) continue;
    const { scriptId, service } = def.evaluator;
    const mergedParams = def.params.reduce<Record<string, IndicatorParamValue>>((acc, p) => {
      acc[p.key] = instance.params[p.key] ?? p.default;
      return acc;
    }, {});
    const paramsHash = stableSerialize(mergedParams);
    const key = `${service}:${scriptId}:${paramsHash}`;
    const existing = map.get(key);
    if (existing) {
      existing.instanceIds.push(instance.id);
    } else {
      map.set(key, {
        scriptId,
        paramsHash,
        service,
        catalogType: instance.catalogType,
        params: mergedParams,
        instanceIds: [instance.id],
      });
    }
  }
  return Array.from(map.values());
};

const runBatch = (klines: Kline[], { scriptId, params }: BatchKey, ctx: NativeEvaluatorContext): IndicatorOutputs => {
  try {
    return getNativeEvaluator(scriptId)?.(klines, params, ctx) ?? {};
  } catch (err) {
    console.error(`[useGenericChartIndicators] batch failed: ${scriptId}`, err);
    return {};
  }
};

const syncLiveData = (
  target: LiveDataTarget,
  instances: IndicatorInstance[],
  outputs: Map<string, IndicatorOutputs>,
  klines: Kline[],
): void => {
  const key = buildChartLiveDataKey(target.symbol, target.timeframe, target.marketType);
  const indicators = new Map<string, ChartLiveIndicatorEntry>();
  for (const inst of instances) {
    if (!inst.visible) continue;
    const out = outputs.get(inst.id);
    if (!out) continue;
    indicators.set(inst.userIndicatorId, { catalogType: inst.catalogType, outputs: out });
  }
  useChartLiveDataStore.getState().setEntry(key, {
    symbol: target.symbol,
    interval: target.timeframe,
    marketType: target.marketType,
    klines,
    indicators,
  });
};

const filterByPanelId = (
  instances: IndicatorInstance[],
  panelId: string | undefined,
): IndicatorInstance[] => {
  if (panelId === undefined) return instances;
  return instances.filter((inst) => inst.panelId === panelId);
};

export const useGenericChartIndicators = (
  klines: Kline[],
  externalCtx: NativeEvaluatorContext = {},
  managerRef?: MutableRefObject<CanvasManager | null>,
  liveDataTarget?: LiveDataTarget | null,
  klineSource?: KlineSource,
  panelId?: string,
): UseGenericChartIndicatorsResult => {
  perfMonitor.recordComponentRender('useGenericChartIndicators');
  const panelIdRef = useRef(panelId);
  panelIdRef.current = panelId;
  const initialInstances = useRef<IndicatorInstance[]>(
    filterByPanelId(useIndicatorStore.getState().instances, panelId),
  );
  const instancesRef = useRef<IndicatorInstance[]>(initialInstances.current);
  const batchesRef = useRef<BatchKey[]>(buildBatches(initialInstances.current));

  const klinesRef = useRef(klines);
  klinesRef.current = klines;
  const ctxRef = useRef<NativeEvaluatorContext>(externalCtx);
  ctxRef.current = externalCtx;
  const managerRefStable = useRef(managerRef);
  managerRefStable.current = managerRef;
  const liveTargetRef = useRef(liveDataTarget ?? null);
  liveTargetRef.current = liveDataTarget ?? null;

  const outputsRef = useRef<Map<string, IndicatorOutputs>>(new Map());
  const pendingRef = useRef(false);

  const runCompute = useCallback(() => {
    if (pendingRef.current) return;
    pendingRef.current = true;

    queueMicrotask(() => {
      pendingRef.current = false;
      const batches = batchesRef.current;
      const currentKlines = klinesRef.current;
      const outputs = outputsRef.current;

      outputs.clear();
      if (currentKlines.length > 0) {
        for (const batch of batches) {
          const result = runBatch(currentKlines, batch, ctxRef.current);
          for (const id of batch.instanceIds) outputs.set(id, result);
        }
      }

      managerRefStable.current?.current?.markDirty('klines');
      if (liveTargetRef.current) syncLiveData(liveTargetRef.current, instancesRef.current, outputs, currentKlines);
    });
  }, []);

  const klinesSignature = useMemo(() => {
    if (klines.length === 0) return 'empty';
    const first = klines[0]!;
    const last = klines[klines.length - 1]!;
    return `${klines.length}:${first.openTime}:${last.openTime}`;
  }, [klines]);

  const ctxSignature = useMemo(() => {
    const events = externalCtx.marketEvents?.length ?? 0;
    const heat = externalCtx.liquidityHeatmap?.buckets.length ?? 0;
    const liq = externalCtx.liquidityHeatmap?.liquidations?.length ?? 0;
    const interval = externalCtx.intervalMinutes ?? 0;
    return `e${events}|h${heat}|l${liq}|i${interval}`;
  }, [externalCtx]);

  useEffect(() => {
    const filtered = filterByPanelId(useIndicatorStore.getState().instances, panelIdRef.current);
    instancesRef.current = filtered;
    batchesRef.current = buildBatches(filtered);
    runCompute();
    const unsubscribe = useIndicatorStore.subscribe((state) => {
      const next = filterByPanelId(state.instances, panelIdRef.current);
      instancesRef.current = next;
      batchesRef.current = buildBatches(next);
      runCompute();
    });
    return unsubscribe;
  }, [runCompute, panelId]);

  useEffect(() => {
    runCompute();
  }, [klinesSignature, ctxSignature, runCompute]);

  useEffect(() => {
    if (!klineSource) return;
    return klineSource.subscribe(() => {
      klinesRef.current = klineSource.klinesRef.current;
    });
  }, [klineSource]);

  const lastTickKeyRef = useRef<string>('');
  useEffect(() => {
    const id = setInterval(() => {
      const arr = klinesRef.current;
      if (arr.length === 0) return;
      const manager = managerRefStable.current?.current;
      if (manager?.isRecentlyPanning?.()) return;
      const last = arr[arr.length - 1]!;
      const key = `${last.close}:${last.high}:${last.low}:${last.volume}`;
      if (key === lastTickKeyRef.current) return;
      lastTickKeyRef.current = key;
      runCompute();
    }, TICK_POLL_MS);
    return () => clearInterval(id);
  }, [runCompute]);

  useEffect(() => {
    const target = liveDataTarget;
    if (!target) return;
    const key = buildChartLiveDataKey(target.symbol, target.timeframe, target.marketType);
    return () => useChartLiveDataStore.getState().clearEntry(key);
  }, [liveDataTarget?.symbol, liveDataTarget?.marketType, liveDataTarget?.timeframe]);

  return useMemo(() => ({ outputsRef }), []);
};
