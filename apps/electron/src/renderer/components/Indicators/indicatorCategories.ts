import { INDICATOR_CATALOG, type IndicatorCategory, type UserIndicator } from '@marketmind/trading-core';
import { groupByCategory, type CategoryGroup } from '@renderer/utils/groupByCategory';

export const INDICATOR_CATEGORY_ORDER: IndicatorCategory[] = [
  'oscillators',
  'momentum',
  'trend',
  'volatility',
  'volume',
  'movingAverages',
  'priceStructure',
  'orderFlow',
];

export const groupIndicators = (indicators: UserIndicator[]): CategoryGroup<IndicatorCategory, UserIndicator>[] =>
  groupByCategory(indicators, {
    order: INDICATOR_CATEGORY_ORDER,
    categoryOf: ({ catalogType }) => INDICATOR_CATALOG[catalogType]?.category,
    titleKeyPrefix: 'chart.indicators.categories',
  });
