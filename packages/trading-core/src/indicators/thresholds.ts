import type { IndicatorDefinition, IndicatorParamValue } from './types';

export const THRESHOLD_PARAM_KEYS = {
  oversold: '_thresholdOversold',
  overbought: '_thresholdOverbought',
} as const;

export interface OscillatorThresholds {
  oversold?: number;
  overbought?: number;
}

const readNumeric = (value: IndicatorParamValue | undefined): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = parseFloat(value);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
};

export const getEffectiveOscillatorThresholds = (
  definition: IndicatorDefinition,
  params: Record<string, IndicatorParamValue> | undefined,
): OscillatorThresholds => {
  const catalogOversold = typeof definition.defaultThresholds?.oversold === 'number'
    ? (definition.defaultThresholds.oversold)
    : undefined;
  const catalogOverbought = typeof definition.defaultThresholds?.overbought === 'number'
    ? (definition.defaultThresholds.overbought)
    : undefined;

  const userOversold = readNumeric(params?.[THRESHOLD_PARAM_KEYS.oversold]);
  const userOverbought = readNumeric(params?.[THRESHOLD_PARAM_KEYS.overbought]);

  return {
    oversold: userOversold ?? catalogOversold,
    overbought: userOverbought ?? catalogOverbought,
  };
};
