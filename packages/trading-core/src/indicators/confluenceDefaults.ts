import type { ConditionOp, ConditionSide, ConditionThreshold, ConditionTier } from './types';

export interface ConfluenceTemplateEntry {
  seedLabel: string;
  timeframe: string;
  op: ConditionOp;
  threshold?: ConditionThreshold;
  tier: ConditionTier;
  side: ConditionSide;
  weight: number;
  enabled: boolean;
  order: number;
}

const TF_WEIGHTS = {
  '1m': 0,
  '5m': 0.5,
  '15m': 1.0,
  '1h': 1.5,
  '4h': 2.0,
  '1d': 2.5,
  '1w': 3.0,
  '1M': 3.5,
} as const;
const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M'] as const;

interface IndicatorSpec {
  seedLabel: string;
  base: number;
  oversold?: number;
  overbought?: number;
}
const INDICATORS: IndicatorSpec[] = [
  { seedLabel: 'RSI 2', base: 2.0, oversold: 7, overbought: 93 },
  { seedLabel: 'Stoch 14', base: 1.0 },
];

const TREND_FILTER_TIMEFRAMES = ['15m', '1h', '4h', '1d', '1w', '1M'] as const;
const TREND_FILTERS: { seedLabel: string; base: number }[] = [
  { seedLabel: 'EMA 21', base: 2.0 },
];

const buildTemplate = (): ConfluenceTemplateEntry[] => {
  const out: ConfluenceTemplateEntry[] = [];
  let order = 0;
  for (const ind of INDICATORS) {
    for (const tf of TIMEFRAMES) {
      const weight = ind.base + TF_WEIGHTS[tf];
      out.push({
        seedLabel: ind.seedLabel, timeframe: tf, op: 'oversold',
        threshold: ind.oversold,
        tier: 'preferred', side: 'LONG', weight, enabled: false, order: order++,
      });
      out.push({
        seedLabel: ind.seedLabel, timeframe: tf, op: 'overbought',
        threshold: ind.overbought,
        tier: 'preferred', side: 'SHORT', weight, enabled: false, order: order++,
      });
    }
  }
  for (const filter of TREND_FILTERS) {
    for (const tf of TREND_FILTER_TIMEFRAMES) {
      const weight = filter.base + TF_WEIGHTS[tf];
      out.push({
        seedLabel: filter.seedLabel, timeframe: tf, op: 'priceAbove',
        tier: 'preferred', side: 'LONG', weight, enabled: false, order: order++,
      });
      out.push({
        seedLabel: filter.seedLabel, timeframe: tf, op: 'priceBelow',
        tier: 'preferred', side: 'SHORT', weight, enabled: false, order: order++,
      });
    }
  }
  return out;
};

export const DEFAULT_CONFLUENCE_TEMPLATE = buildTemplate();
