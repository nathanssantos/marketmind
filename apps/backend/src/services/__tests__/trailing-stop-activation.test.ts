import type { FibonacciProjectionData, PositionSide } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { computeTrailingStopCore, type TrailingStopCoreConfig } from '../trailing-stop/trailing-stop-core';

const TICK = 0.01;
const ENTRY_PRICE = 100;
const LONG_TAKE_PROFIT = 120;
const SHORT_TAKE_PROFIT = 80;
const ATR = 1;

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
