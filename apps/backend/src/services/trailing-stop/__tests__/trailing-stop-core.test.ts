import type { FibonacciProjectionData, PositionSide } from '@marketmind/types';
import { describe, expect, it, vi } from 'vitest';
import { calculateATRTrailingStop, calculateProfitPercent, calculateProgressiveFloor, findBestSwingStop, shouldUpdateStopLoss } from '../trailing-stop';
import { computeTrailingStopCore, type TrailingStopCoreConfig, type TrailingStopCoreInput } from '../trailing-stop-core';

vi.mock('../../../db', () => ({ db: {} }));

const TICK = 0.01;
const ENTRY_PRICE = 100;
const LONG_TAKE_PROFIT = 120;
const SHORT_TAKE_PROFIT = 80;
const ATR = 1;

const lows = (...prices: number[]) => prices.map((price) => ({ price, type: 'low' as const }));
const highs = (...prices: number[]) => prices.map((price) => ({ price, type: 'high' as const }));

describe('calculateProfitPercent', () => {
  it.each([
    ['a LONG in gain', 110, true, 0.1],
    ['a LONG in loss', 90, true, -0.1],
    ['a SHORT in gain', 90, false, 0.1],
    ['a SHORT in loss', 110, false, -0.1],
    ['a LONG at its entry', 100, true, 0],
    ['a SHORT at its entry', 100, false, 0],
    ['a LONG that barely moved', 100.05, true, 0.0005],
  ])('reads %s', (_trade, currentPrice, isLong, profit) => {
    expect(calculateProfitPercent(ENTRY_PRICE, currentPrice, isLong)).toBeCloseTo(profit, 10);
  });
});

describe('calculateProgressiveFloor', () => {
  const floorOf = (isLong: boolean, extremePrice: number | undefined, trailingDistancePercent?: number) =>
    calculateProgressiveFloor({
      entryPrice: ENTRY_PRICE,
      highestPrice: isLong ? extremePrice : undefined,
      lowestPrice: isLong ? undefined : extremePrice,
      isLong,
      trailingDistancePercent,
    });

  it.each([
    ['a LONG that gives back 30% of the best gain', true, 120, 0.3, 114],
    ['a SHORT that gives back 30% of the best gain', false, 80, 0.3, 86],
    ['a LONG that gives back a quarter', true, 110, 0.25, 107.5],
    ['a LONG that gives back nothing', true, 110, 0, 110],
    ['a LONG that gives back everything', true, 110, 1, 100],
    ['a LONG with no configured distance, which gives back 40%', true, 110, undefined, 106],
  ])('places the floor of %s', (_trade, isLong, extremePrice, distance, floor) => {
    expect(floorOf(isLong, extremePrice, distance)).toBeCloseTo(floor, 6);
  });

  it.each([
    ['a LONG with no recorded high', true, undefined],
    ['a SHORT with no recorded low', false, undefined],
    ['a LONG whose high is the entry', true, 100],
    ['a SHORT whose low is the entry', false, 100],
    ['a LONG whose high is below the entry', true, 99],
    ['a SHORT whose low is above the entry', false, 101],
  ])('has no floor for %s', (_trade, isLong, extremePrice) => {
    expect(floorOf(isLong, extremePrice, 0.3)).toBeNull();
  });
});

describe('calculateATRTrailingStop', () => {
  it.each([
    ['below the high of a LONG', { extremePrice: 110, atr: 5, isLong: true, atrMultiplier: 2 }, 100],
    ['above the low of a SHORT', { extremePrice: 90, atr: 5, isLong: false, atrMultiplier: 2 }, 100],
    ['further away with a wider multiplier', { extremePrice: 100, atr: 2, isLong: true, atrMultiplier: 3 }, 94],
    ['on the extreme when the ATR is zero', { extremePrice: 100, atr: 0, isLong: false, atrMultiplier: 2 }, 100],
  ])('places the stop %s', (_case, inputs, stop) => {
    expect(calculateATRTrailingStop(inputs)).toBeCloseTo(stop, 6);
  });
});

describe('findBestSwingStop', () => {
  const LONG = { currentPrice: 115, entryPrice: ENTRY_PRICE, isLong: true, minDistancePercent: 0.002 };
  const SHORT = { currentPrice: 85, entryPrice: ENTRY_PRICE, isLong: false, minDistancePercent: 0.002 };

  it('sits under the highest low between the entry and the price of a LONG', () => {
    expect(findBestSwingStop({ ...LONG, swingPoints: lows(95, 108, 105) })).toBeCloseTo(108 - 108 * 0.002, 6);
  });

  it('sits over the lowest high between the price and the entry of a SHORT', () => {
    expect(findBestSwingStop({ ...SHORT, swingPoints: highs(105, 92, 95) })).toBeCloseTo(92 + 92 * 0.002, 6);
  });

  it('keeps the configured distance from the swing', () => {
    expect(findBestSwingStop({ ...LONG, swingPoints: lows(105), minDistancePercent: 0.01 })).toBeCloseTo(103.95, 6);
  });

  it('looks only at the last five swings', () => {
    expect(findBestSwingStop({ ...LONG, swingPoints: lows(107, 101, 102, 105, 103, 104) })).toBeCloseTo(105 - 105 * 0.002, 6);
  });

  it.each([
    ['a LONG with every low at or under the entry', LONG, lows(90, 95, ENTRY_PRICE)],
    ['a LONG with every low at or over the price', LONG, lows(LONG.currentPrice, 118)],
    ['a LONG that only has highs', LONG, highs(105, 108)],
    ['a LONG with no swings', LONG, []],
    ['a SHORT with every high at or over the entry', SHORT, highs(ENTRY_PRICE, 110, 115)],
    ['a SHORT with every high at or under the price', SHORT, highs(SHORT.currentPrice, 82)],
    ['a SHORT that only has lows', SHORT, lows(92, 95)],
    ['a SHORT with no swings', SHORT, []],
  ])('finds nothing for %s', (_trade, position, swingPoints) => {
    expect(findBestSwingStop({ ...position, swingPoints })).toBeNull();
  });
});

describe('shouldUpdateStopLoss', () => {
  it.each([
    ['a first stop of a LONG', 100, null, true, true],
    ['a first stop of a SHORT', 100, null, false, true],
    ['a higher stop of a LONG', 100.2, 100, true, true],
    ['a lower stop of a LONG', 99.8, 100, true, false],
    ['a lower stop of a SHORT', 99.8, 100, false, true],
    ['a higher stop of a SHORT', 100.2, 100, false, false],
    ['the same stop of a LONG', 100, 100, true, false],
    ['the same stop of a SHORT', 100, 100, false, false],
    ['a move under 0.1% of a LONG', 100.05, 100, true, false],
    ['a move under 0.1% of a SHORT', 99.95, 100, false, false],
  ])('decides on %s', (_move, newStopLoss, currentStopLoss, isLong, updates) => {
    expect(shouldUpdateStopLoss({ newStopLoss, currentStopLoss, isLong })).toBe(updates);
  });
});

describe('computeTrailingStopCore', () => {
  const LONG: TrailingStopCoreInput = {
    side: 'LONG', entryPrice: ENTRY_PRICE, currentPrice: 118, currentStopLoss: null, takeProfit: LONG_TAKE_PROFIT, highestPrice: 119,
  };
  const SHORT: TrailingStopCoreInput = {
    side: 'SHORT', entryPrice: ENTRY_PRICE, currentPrice: 82, currentStopLoss: null, takeProfit: SHORT_TAKE_PROFIT, lowestPrice: 81,
  };

  it.each<[string, TrailingStopCoreInput, TrailingStopCoreConfig, string, number]>([
    ['the floor of a LONG', LONG, {}, 'progressive_trail', 111.4],
    ['the floor of a SHORT', SHORT, {}, 'progressive_trail', 86.7],
    ['a swing above the floor of a LONG', { ...LONG, swingPoints: lows(112) }, {}, 'swing_trail', 111.776],
    ['the floor of a LONG above the swing', { ...LONG, swingPoints: lows(111) }, {}, 'progressive_trail', 111.4],
    ['a swing below the floor of a SHORT', { ...SHORT, swingPoints: highs(86) }, {}, 'swing_trail', 86.172],
    ['the floor of a SHORT below the swing', { ...SHORT, swingPoints: highs(92) }, {}, 'progressive_trail', 86.7],
    ['the ATR stop of a LONG', { ...LONG, atr: 1.5, swingPoints: lows(112) }, {}, 'atr_trail', 116],
    ['the ATR stop of a SHORT', { ...SHORT, atr: 1, swingPoints: highs(86) }, {}, 'atr_trail', 83],
    ['the floor of a LONG above the ATR stop', { ...LONG, atr: 4 }, {}, 'progressive_trail', 111.4],
    ['the ATR stop at the configured multiple', { ...LONG, atr: 1.5 }, { atrMultiplier: 1 }, 'atr_trail', 117.5],
    ['the swing when there is no recorded high', { ...LONG, highestPrice: undefined, atr: 1, swingPoints: lows(112) }, {}, 'swing_trail', 111.776],
    ['the swing at the configured distance', { ...LONG, highestPrice: undefined, swingPoints: lows(112) }, { minTrailingDistancePercent: 0.01 }, 'swing_trail', 110.88],
    ['the floor when the ATR is negative', { ...LONG, atr: -1 }, {}, 'progressive_trail', 111.4],
    ['the floor at the distance of the LONG side', LONG, { trailingDistancePercentLong: 0.1, trailingDistancePercent: 0.5 }, 'progressive_trail', 117.1],
    ['the floor at the distance of the SHORT side', SHORT, { trailingDistancePercentShort: 0.1, trailingDistancePercent: 0.5 }, 'progressive_trail', 82.9],
    ['the floor at the distance common to both sides', SHORT, { trailingDistancePercent: 0.5 }, 'progressive_trail', 90.5],
  ])('trails at %s', (_stop, input, config, reason, newStopLoss) => {
    expect(computeTrailingStopCore(input, config)).toEqual({ reason, newStopLoss: expect.closeTo(newStopLoss, 6) });
  });

  it.each<[string, TrailingStopCoreInput]>([
    ['a LONG whose stop is already higher', { ...LONG, currentStopLoss: 112 }],
    ['a SHORT whose stop is already lower', { ...SHORT, currentStopLoss: 86 }],
    ['a LONG with nothing to trail from', { ...LONG, highestPrice: undefined, atr: 1 }],
    ['a SHORT with nothing to trail from', { ...SHORT, lowestPrice: undefined, atr: 1 }],
  ])('gives no stop to %s', (_trade, input) => {
    expect(computeTrailingStopCore(input, {})).toBeNull();
    expect(computeTrailingStopCore(input, { forceActivated: true })).toBeNull();
  });
});

const SWING_LOW = 90;
const SWING_HIGH = 100;
const FIBONACCI_ACTIVATION_LEVEL = 1.5;
const ENTRY_INSIDE_THE_SWING = 96;

const projectionWithSwings: FibonacciProjectionData = {
  swingLow: { price: SWING_LOW, index: 0, timestamp: 0 },
  swingHigh: { price: SWING_HIGH, index: 1, timestamp: 1 },
  levels: [{ level: 1.618, price: 106.18, label: '1.618' }],
  range: SWING_HIGH - SWING_LOW,
  primaryLevel: 1.618,
};

const projectionWithLevelsOnly = {
  levels: [
    { level: 1, price: 100, label: '1' },
    { level: 2, price: 110, label: '2' },
  ],
  range: 10,
  primaryLevel: 2,
} as unknown as FibonacciProjectionData;

interface ActivationScenario {
  side: PositionSide;
  entryPrice: number;
  takeProfit: number | null;
  fibonacciProjection?: FibonacciProjectionData | null;
  config: TrailingStopCoreConfig;
  atr?: number;
}

const trailsAt = (price: number, { side, entryPrice, takeProfit, fibonacciProjection = null, config, atr }: ActivationScenario): boolean =>
  computeTrailingStopCore(
    {
      entryPrice,
      currentPrice: price,
      currentStopLoss: null,
      side,
      takeProfit,
      swingPoints: [],
      atr,
      highestPrice: side === 'LONG' ? price : undefined,
      lowestPrice: side === 'SHORT' ? price : undefined,
      fibonacciProjection,
    },
    config,
  ) !== null;

const oneTickBefore = (price: number, side: PositionSide): number => (side === 'LONG' ? price - TICK : price + TICK);

interface PricedCase {
  name: string;
  activationPrice: number;
  scenario: ActivationScenario;
}

const pricedCases: PricedCase[] = [
  {
    name: 'LONG with a take profit and a 0.9 level starts at 90% of the way to the take profit',
    activationPrice: 118,
    scenario: { side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: LONG_TAKE_PROFIT, config: { activationPercentLong: 0.9 } },
  },
  {
    name: 'LONG with a take profit and no configured level uses 0.9',
    activationPrice: 118,
    scenario: { side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: LONG_TAKE_PROFIT, config: {} },
  },
  {
    name: 'LONG with a take profit and a 0.5 level starts halfway to the take profit',
    activationPrice: 110,
    scenario: { side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: LONG_TAKE_PROFIT, config: { activationPercentLong: 0.5 } },
  },
  {
    name: 'SHORT with a take profit and a 0.8 level starts at 80% of the way to the take profit',
    activationPrice: 84,
    scenario: { side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: SHORT_TAKE_PROFIT, config: { activationPercentShort: 0.8 } },
  },
  {
    name: 'SHORT with a take profit and no configured level uses 0.9',
    activationPrice: 82,
    scenario: { side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: SHORT_TAKE_PROFIT, config: {} },
  },
  {
    name: 'SHORT with a take profit and a 0.5 level starts halfway to the take profit',
    activationPrice: 90,
    scenario: { side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: SHORT_TAKE_PROFIT, config: { activationPercentShort: 0.5 } },
  },
  {
    name: 'LONG with a Fibonacci projection starts at the level measured from the swing, not from the take profit',
    activationPrice: 105,
    scenario: {
      side: 'LONG',
      entryPrice: ENTRY_INSIDE_THE_SWING,
      takeProfit: LONG_TAKE_PROFIT,
      fibonacciProjection: projectionWithSwings,
      config: { useFibonacciThresholds: true, activationPercentLong: FIBONACCI_ACTIVATION_LEVEL },
    },
  },
  {
    name: 'SHORT with a Fibonacci projection starts at the level measured from the swing, not from the take profit',
    activationPrice: 85,
    scenario: {
      side: 'SHORT',
      entryPrice: ENTRY_INSIDE_THE_SWING,
      takeProfit: SHORT_TAKE_PROFIT,
      fibonacciProjection: projectionWithSwings,
      config: { useFibonacciThresholds: true, activationPercentShort: FIBONACCI_ACTIVATION_LEVEL },
    },
  },
  {
    name: 'LONG with Fibonacci levels and no swing points starts at the price interpolated between the levels',
    activationPrice: 105,
    scenario: {
      side: 'LONG',
      entryPrice: ENTRY_INSIDE_THE_SWING,
      takeProfit: LONG_TAKE_PROFIT,
      fibonacciProjection: projectionWithLevelsOnly,
      config: { useFibonacciThresholds: true, activationPercentLong: FIBONACCI_ACTIVATION_LEVEL },
    },
  },
  {
    name: 'LONG with a Fibonacci projection the config does not use falls back to the take profit',
    activationPrice: 118,
    scenario: {
      side: 'LONG',
      entryPrice: ENTRY_PRICE,
      takeProfit: LONG_TAKE_PROFIT,
      fibonacciProjection: projectionWithSwings,
      config: { useFibonacciThresholds: false, activationPercentLong: 0.9 },
    },
  },
];

describe('price at which the trailing stop starts', () => {
  describe.each(pricedCases)('$name', ({ activationPrice, scenario }) => {
    it(`does not trail one tick before ${activationPrice}`, () => {
      expect(trailsAt(oneTickBefore(activationPrice, scenario.side), scenario)).toBe(false);
    });

    it(`trails at ${activationPrice}`, () => {
      expect(trailsAt(activationPrice, scenario)).toBe(true);
    });
  });

  describe('with no take profit and no Fibonacci projection', () => {
    it('never trails a LONG, however far the price runs', () => {
      const scenario: ActivationScenario = { side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: null, config: { activationPercentLong: 0.9 } };

      expect(trailsAt(LONG_TAKE_PROFIT, scenario)).toBe(false);
      expect(trailsAt(ENTRY_PRICE * 2, scenario)).toBe(false);
    });

    it('never trails a SHORT, however far the price runs', () => {
      const scenario: ActivationScenario = { side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: null, config: { activationPercentShort: 0.8 } };

      expect(trailsAt(SHORT_TAKE_PROFIT, scenario)).toBe(false);
      expect(trailsAt(ENTRY_PRICE / 2, scenario)).toBe(false);
    });
  });

  describe('once activated by hand', () => {
    it('trails a LONG below the level the take profit would ask for', () => {
      const scenario: ActivationScenario = { side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: LONG_TAKE_PROFIT, config: { activationPercentLong: 0.9, forceActivated: true } };

      expect(trailsAt(ENTRY_PRICE + TICK, scenario)).toBe(true);
    });

    it('trails a SHORT above the level the take profit would ask for', () => {
      const scenario: ActivationScenario = { side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: SHORT_TAKE_PROFIT, config: { activationPercentShort: 0.8, forceActivated: true } };

      expect(trailsAt(ENTRY_PRICE - TICK, scenario)).toBe(true);
    });

    it('trails a LONG that has neither take profit nor Fibonacci projection', () => {
      const scenario: ActivationScenario = { side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: null, config: { forceActivated: true } };

      expect(trailsAt(ENTRY_PRICE + TICK, scenario)).toBe(true);
    });
  });

  describe('with a degenerate configuration', () => {
    it('trails a LONG at any price, even below the entry, when the level is zero', () => {
      const scenario: ActivationScenario = { side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: LONG_TAKE_PROFIT, config: { activationPercentLong: 0 }, atr: ATR };

      expect(trailsAt(ENTRY_PRICE - ATR, scenario)).toBe(true);
    });

    it('trails a SHORT at any price, even above the entry, when the level is zero', () => {
      const scenario: ActivationScenario = { side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: SHORT_TAKE_PROFIT, config: { activationPercentShort: 0 }, atr: ATR };

      expect(trailsAt(ENTRY_PRICE + ATR, scenario)).toBe(true);
    });

    it('never trails a LONG whose take profit sits on the entry price', () => {
      const scenario: ActivationScenario = { side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: ENTRY_PRICE, config: { activationPercentLong: 0.9 } };

      expect(trailsAt(ENTRY_PRICE + TICK, scenario)).toBe(false);
      expect(trailsAt(LONG_TAKE_PROFIT, scenario)).toBe(false);
    });

    it('never trails a SHORT whose take profit sits on the entry price', () => {
      const scenario: ActivationScenario = { side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: ENTRY_PRICE, config: { activationPercentShort: 0.8 } };

      expect(trailsAt(ENTRY_PRICE - TICK, scenario)).toBe(false);
      expect(trailsAt(SHORT_TAKE_PROFIT, scenario)).toBe(false);
    });
  });
});
