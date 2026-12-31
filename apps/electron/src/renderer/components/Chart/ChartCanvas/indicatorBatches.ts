import type { Kline } from '@marketmind/types';
import { INDICATOR_CATALOG, type IndicatorDefinition, type IndicatorParamValue } from '@marketmind/trading-core';
import { getNativeEvaluator, type NativeEvaluatorContext } from '@renderer/lib/indicators/nativeEvaluators';
import type { IndicatorInstance } from '@renderer/store/indicatorStore';
import type { IndicatorOutputs } from '@shared/types/indicatorOutputs';

export interface IndicatorBatch {
  scriptId: string;
  paramsHash: string;
  service: IndicatorDefinition['evaluator']['service'];
  catalogType: string;
  params: Record<string, IndicatorParamValue>;
  instanceIds: string[];
}

export const COSMETIC_PARAM_KEYS = new Set(['color', 'lineWidth']);

const byCodeUnit = (a: string, b: string): number => {
  if (a === b) return 0;
  return a < b ? -1 : 1;
};

export const stableSerialize = (params: Record<string, IndicatorParamValue>): string =>
  Object.keys(params)
    .filter((key) => !COSMETIC_PARAM_KEYS.has(key))
    .sort(byCodeUnit)
    .map((key) => `${key}=${params[key]}`)
    .join('|');

export const buildBatches = (instances: IndicatorInstance[]): IndicatorBatch[] => {
  const batches = new Map<string, IndicatorBatch>();
  for (const { id, visible, catalogType, params: ownParams } of instances) {
    const definition = visible ? INDICATOR_CATALOG[catalogType] : undefined;
    if (!definition) continue;

    const { scriptId, service } = definition.evaluator;
    const params = Object.fromEntries(definition.params.map((param) => [param.key, ownParams[param.key] ?? param.default]));
    const paramsHash = stableSerialize(params);
    const key = `${service}:${scriptId}:${paramsHash}`;
    const sameBatch = batches.get(key);
    if (sameBatch) sameBatch.instanceIds.push(id);
    else batches.set(key, { scriptId, paramsHash, service, catalogType, params, instanceIds: [id] });
  }
  return [...batches.values()];
};

export const runBatch = (klines: Kline[], { scriptId, params }: IndicatorBatch, context: NativeEvaluatorContext): IndicatorOutputs => {
  try {
    return getNativeEvaluator(scriptId)?.(klines, params, context) ?? {};
  } catch (error) {
    console.error(`[useGenericChartIndicators] batch failed: ${scriptId}`, error);
    return {};
  }
};
