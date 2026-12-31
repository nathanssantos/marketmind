import { beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf, line } from '../../../__tests__/helpers/candles';
import { calculateLeverageAdjustedScaleFactor, evaluateDynamicConditions, type DynamicPyramidConfig } from '../dynamic-pyramid-evaluator';

const { compute, computeMulti } = vi.hoisted(() => ({ compute: vi.fn(), computeMulti: vi.fn() }));

vi.mock('../../pine/PineIndicatorService', () => ({
  PineIndicatorService: class {
    compute = compute;
    computeMulti = computeMulti;
  },
}));

type Series = (number | null)[];

const CANDLES = candlesOf(line({ count: 30, from: 100, step: 1 }), { interval: '1h' });
const STEADY_ATR = Array.from({ length: 50 }, () => 1.5);

const CONFIG: DynamicPyramidConfig = {
  useAtr: true, useAdx: true, useRsi: false, adxThreshold: 25, rsiLowerBound: 40, rsiUpperBound: 60,
  baseMinDistance: 0.005, baseScaleFactor: 0.8, leverage: 1, leverageAware: true,
};

const givenIndicators = ({ atr = STEADY_ATR, adx = [30], rsi = [] }: { atr?: Series; adx?: Series; rsi?: Series }): void => {
  const series: Record<string, Series> = { atr, rsi };
  compute.mockImplementation((name: string) => Promise.resolve(series[name]));
  computeMulti.mockResolvedValue({ adx });
};

const evaluate = (changes: Partial<DynamicPyramidConfig> = {}) => evaluateDynamicConditions(CANDLES, { ...CONFIG, ...changes });

beforeEach(() => {
  vi.clearAllMocks();
  givenIndicators({});
});

describe('evaluateDynamicConditions', () => {
  it('refuses with fewer than thirty candles', async () => {
    expect(await evaluateDynamicConditions(CANDLES.slice(1), CONFIG)).toEqual({
      canPyramid: false, adjustedMinDistance: 0.005, adjustedScaleFactor: 0.8, adxValue: null, rsiValue: null, atrValue: null, atrRatio: 1,
      reason: 'Insufficient kline data for indicator calculation',
    });
  });

  it('allows and returns every reading when all the conditions pass', async () => {
    givenIndicators({ adx: [20, 30.5], rsi: [50, 72] });

    expect(await evaluate({ useRsi: true })).toEqual({
      canPyramid: true, adjustedMinDistance: 0.005, adjustedScaleFactor: 0.8, adxValue: 30.5, rsiValue: 72, atrValue: 1.5, atrRatio: 1, reason: 'Dynamic conditions met',
    });
    expect(compute).toHaveBeenCalledWith('atr', CANDLES, { period: 14 });
    expect(compute).toHaveBeenCalledWith('rsi', CANDLES, { period: 14 });
    expect(computeMulti).toHaveBeenCalledWith('dmi', CANDLES, { period: 14 });
  });

  it('reads no indicator that is switched off', async () => {
    expect(await evaluate({ useAtr: false, useAdx: false })).toMatchObject({ canPyramid: true, atrValue: null, atrRatio: 1, adxValue: null, rsiValue: null, adjustedMinDistance: 0.005 });
    expect(compute).not.toHaveBeenCalled();
    expect(computeMulti).not.toHaveBeenCalled();
  });

  describe('the distance between entries', () => {
    it.each([
      ['widens with a volatility above the average of the last fourteen', [...Array.from({ length: 20 }, () => 9), ...Array.from({ length: 13 }, () => 2), 3], 3 / (29 / 14)],
      ['at most doubles', [...STEADY_ATR, 100], 2],
      ['at most halves', [...STEADY_ATR, 0.01], 0.5],
      ['averages the readings there are when they are fewer than fourteen', [1, 2], 2 / 1.5],
      ['skips the readings that are missing or zero', [NaN, null, 0, 1, 2], 2 / 1.5],
      ['stays the same with a single reading', [NaN, 0, NaN, 0, 1.5], 1],
    ])('%s', async (_rule, atr, atrRatio) => {
      givenIndicators({ atr });

      const evaluation = await evaluate();

      expect(evaluation.atrRatio).toBeCloseTo(atrRatio, 10);
      expect(evaluation.adjustedMinDistance).toBeCloseTo(0.005 * atrRatio, 10);
      expect(evaluation.canPyramid).toBe(true);
    });
  });

  describe('the strength of the trend', () => {
    it.each([
      [35, true],
      [25, true],
      [null, true],
      [24.9, false],
    ])('with an ADX of %s allows: %s', async (adx, canPyramid) => {
      givenIndicators({ adx: [adx] });

      expect(await evaluate()).toMatchObject({ canPyramid, adxValue: adx });
    });

    it('explains the refusal', async () => {
      givenIndicators({ adx: [20] });

      expect((await evaluate()).reason).toBe('ADX (20.0) below threshold (25) - weak trend');
    });
  });

  describe('the momentum', () => {
    it.each([
      [30, true],
      [40, true],
      [60, true],
      [70, true],
      [null, true],
      [40.1, false],
      [59.9, false],
    ])('with an RSI of %s allows: %s', async (rsi, canPyramid) => {
      givenIndicators({ rsi: [rsi] });

      expect(await evaluate({ useRsi: true })).toMatchObject({ canPyramid, rsiValue: rsi });
    });

    it('explains the refusal', async () => {
      givenIndicators({ rsi: [50] });

      expect((await evaluate({ useRsi: true })).reason).toBe('RSI (50.0) in neutral zone (40-60)');
    });
  });

  it('shrinks the next entry with the leverage', async () => {
    expect((await evaluate({ leverage: 4 })).adjustedScaleFactor).toBeCloseTo(0.4, 10);
  });
});

describe('calculateLeverageAdjustedScaleFactor', () => {
  it.each([
    ['divides by the root of the leverage', 0.8, 25, true, 0.16],
    ['never goes under a tenth', 0.1, 125, true, 0.1],
    ['never goes over the first entry', 2, 2, true, 1],
    ['ignores the leverage when told to', 0.8, 10, false, 0.8],
    ['keeps the factor without leverage', 0.8, 1, true, 0.8],
    ['keeps the factor when the leverage is unknown', 0.8, 0, true, 0.8],
  ])('%s', (_rule, baseScaleFactor, leverage, leverageAware, scaleFactor) => {
    expect(calculateLeverageAdjustedScaleFactor(baseScaleFactor, leverage, leverageAware)).toBeCloseTo(scaleFactor, 10);
  });
});
