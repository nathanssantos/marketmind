import { describe, expect, it } from 'vitest';
import { INDICATOR_CATALOG, getDefaultParamsForType } from '../../indicators/catalog';
import { DEFAULT_USER_INDICATOR_SEEDS } from '../../indicators/defaults';

describe('INDICATOR_CATALOG', () => {
  it('has entries for the core indicators', () => {
    expect(INDICATOR_CATALOG['ema']).toBeDefined();
    expect(INDICATOR_CATALOG['rsi']).toBeDefined();
    expect(INDICATOR_CATALOG['macd']).toBeDefined();
    expect(INDICATOR_CATALOG['bollingerBands']).toBeDefined();
    expect(INDICATOR_CATALOG['volume']).toBeDefined();
  });

  it('every entry has matching outputKey when evaluator.outputKey is set', () => {
    const definitions = Object.values(INDICATOR_CATALOG).filter(({ evaluator }) => evaluator.outputKey);

    expect(definitions.length).toBeGreaterThan(0);
    for (const { evaluator, outputs } of definitions) expect(outputs.map(({ key }) => key)).toContain(evaluator.outputKey);
  });

  it('getDefaultParamsForType returns all param defaults for a known type', () => {
    const defaults = getDefaultParamsForType('rsi');
    expect(defaults).toHaveProperty('period', 14);
    expect(defaults).toHaveProperty('color');
    expect(defaults).toHaveProperty('lineWidth');
  });

  it('defaultLabel produces a human label from params', () => {
    expect(INDICATOR_CATALOG['ema']!.defaultLabel({ period: 50 })).toBe('EMA 50');
    expect(INDICATOR_CATALOG['rsi']!.defaultLabel({ period: 21 })).toBe('RSI 21');
  });
});

describe('DEFAULT_USER_INDICATOR_SEEDS', () => {
  it('every seed references a valid catalog type', () => {
    for (const seed of DEFAULT_USER_INDICATOR_SEEDS) {
      expect(INDICATOR_CATALOG[seed.catalogType], `missing catalog entry for ${seed.catalogType}`).toBeDefined();
    }
  });

  it('seed params only contain keys declared in the catalog', () => {
    for (const seed of DEFAULT_USER_INDICATOR_SEEDS) {
      const def = INDICATOR_CATALOG[seed.catalogType]!;
      const declared = new Set(def.params.map((p) => p.key));
      for (const key of Object.keys(seed.params)) {
        expect(declared.has(key), `${seed.label}: param ${key} not in catalog`).toBe(true);
      }
    }
  });

  it('has at least one EMA, RSI, and Volume seed', () => {
    const hasEma = DEFAULT_USER_INDICATOR_SEEDS.some((s) => s.catalogType === 'ema');
    const hasRsi = DEFAULT_USER_INDICATOR_SEEDS.some((s) => s.catalogType === 'rsi');
    const hasVolume = DEFAULT_USER_INDICATOR_SEEDS.some((s) => s.catalogType === 'volume');
    expect(hasEma && hasRsi && hasVolume).toBe(true);
  });
});
