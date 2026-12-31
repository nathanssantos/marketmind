import { INDICATOR_CATALOG, getDefaultParamsForType, type UserIndicator } from '@marketmind/trading-core';
import { describe, expect, it } from 'vitest';
import { indicatorFormOf, withCatalogType, withParam } from './indicatorForm';

const EMA_50: UserIndicator = {
  id: 'ind-1',
  catalogType: 'ema',
  label: 'Trend',
  params: { period: 50, color: '#00e676', lineWidth: 1 },
  isCustom: true,
};

describe('indicatorForm', () => {
  it('starts a new indicator from the first type of the catalog, with its default label', () => {
    const [first] = Object.values(INDICATOR_CATALOG);
    if (!first) throw new Error('the catalog is empty');
    const params = getDefaultParamsForType(first.type);

    expect(indicatorFormOf()).toEqual({ catalogType: first.type, params, label: first.defaultLabel(params), isLabelTyped: false });
  });

  it('follows the type and the parameters while the label was not typed', () => {
    const ema = withCatalogType(indicatorFormOf(), 'ema');

    expect(withParam(ema, 'period', 33).label).toBe('EMA 33');
  });

  it('keeps a typed label when the type or a parameter changes', () => {
    const typed = { ...indicatorFormOf(), label: 'Mine', isLabelTyped: true };

    expect(withParam(withCatalogType(typed, 'ema'), 'period', 33)).toMatchObject({ label: 'Mine', catalogType: 'ema', params: { period: 33 } });
  });

  it('never renames a saved indicator', () => {
    expect(withParam(indicatorFormOf(EMA_50), 'period', 60)).toMatchObject({ label: 'Trend', params: { ...EMA_50.params, period: 60 } });
  });
});
