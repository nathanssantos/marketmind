import type { FibonacciProjectionData, PositionSide, TrailingStopOptimizationConfig } from '@marketmind/types';
import { describe, expect, it, vi } from 'vitest';
import { storedRow } from '../../../__tests__/helpers/stored-row';
import { autoTradingConfig, symbolTrailingStopOverrides, type AutoTradingConfig, type SymbolTrailingStopOverride } from '../../../db/schema';
import {
  calculateAutoStopOffset,
  computeTrailingStop,
  DEFAULT_TRAILING_STOP_CONFIG,
  resolveTrailingStopConfig,
  type TrailingStopInput,
} from '../trailing-stop';
import { computeTrailingStopCore } from '../trailing-stop-core';

vi.mock('../../../db', () => ({ db: {} }));
vi.mock('../trailing-stop-core', async (importOriginal) => {
  const original = await importOriginal<typeof import('../trailing-stop-core')>();
  return { ...original, computeTrailingStopCore: vi.fn(original.computeTrailingStopCore) };
});

const walletWith = (values: Partial<AutoTradingConfig>): AutoTradingConfig => storedRow(autoTradingConfig, values);
const symbolWith = (values: Partial<SymbolTrailingStopOverride>): SymbolTrailingStopOverride =>
  storedRow(symbolTrailingStopOverrides, { useIndividualConfig: true, ...values });

describe('calculateAutoStopOffset', () => {
  it.each([
    [0, 0],
    [0.0049, 0],
    [0.005, 0.0025],
    [0.0099, 0.0025],
    [0.01, 0.005],
    [0.0199, 0.005],
    [0.02, 0.0075],
    [0.0299, 0.0075],
    [0.03, 0.01],
    [0.0399, 0.01],
    [0.04, 0.015],
    [1, 0.015],
  ])('widens an ATR of %f of the price to an offset of %f', (atrPercent, offset) => {
    expect(calculateAutoStopOffset(atrPercent)).toBe(offset);
  });
});

describe('DEFAULT_TRAILING_STOP_CONFIG', () => {
  it('trails futures at 40% of the best gain with two ATRs and the last three candles', () => {
    expect(DEFAULT_TRAILING_STOP_CONFIG).toEqual({
      minTrailingDistancePercent: 0.002,
      swingLookback: 3,
      useATRMultiplier: true,
      atrMultiplier: 2,
      trailingDistancePercent: 0.4,
      useVolatilityBasedThresholds: true,
      marketType: 'FUTURES',
      useBnbDiscount: false,
    });
  });
});

describe('resolveTrailingStopConfig', () => {
  const BASE: TrailingStopOptimizationConfig = {
    ...DEFAULT_TRAILING_STOP_CONFIG,
    swingLookback: 5,
    useATRMultiplier: false,
    trailingDistancePercent: 0.5,
    trailingDistanceMode: 'auto',
    trailingStopOffsetPercent: 0.03,
  };
  const WALLET = walletWith({
    trailingActivationPercentLong: '0.9',
    trailingActivationPercentShort: '0.8',
    trailingDistancePercentLong: '0.4',
    trailingDistancePercentShort: '0.3',
    trailingDistanceMode: 'fixed',
    trailingStopOffsetPercent: '0.01',
    useAdaptiveTrailing: false,
  });
  const SYMBOL = {
    trailingActivationPercentLong: '0.5',
    trailingActivationPercentShort: '0.6',
    trailingDistancePercentLong: '0.15',
    trailingDistancePercentShort: '0.2',
    trailingDistanceMode: 'auto',
    trailingStopOffsetPercent: '0.02',
    useAdaptiveTrailing: true,
  } as const;
  const OF_THE_WALLET = {
    activationPercentLong: 0.9, activationPercentShort: 0.8, trailingDistanceMode: 'fixed', trailingStopOffsetPercent: 0.01, useVolatilityBasedThresholds: false,
  };
  const OF_THE_SYMBOL = {
    activationPercentLong: 0.5, activationPercentShort: 0.6, trailingDistanceMode: 'auto', trailingStopOffsetPercent: 0.02, useVolatilityBasedThresholds: true,
  };

  it('keeps the base values with neither a wallet nor a symbol config', () => {
    expect(resolveTrailingStopConfig('LONG', null, null, BASE)).toEqual({
      ...BASE, activationPercentLong: undefined, activationPercentShort: undefined, forceActivated: false,
    });
  });

  it('uses a fixed distance and no offset when nothing sets them', () => {
    expect(resolveTrailingStopConfig('LONG', null, null, DEFAULT_TRAILING_STOP_CONFIG)).toMatchObject({
      trailingDistanceMode: 'fixed', trailingStopOffsetPercent: 0,
    });
  });

  it.each<[string, SymbolTrailingStopOverride | null, PositionSide, object]>([
    ['the wallet for a LONG', null, 'LONG', { ...OF_THE_WALLET, trailingDistancePercent: 0.4 }],
    ['the wallet for a SHORT', null, 'SHORT', { ...OF_THE_WALLET, trailingDistancePercent: 0.3 }],
    ['the symbol with its own config for a LONG', symbolWith(SYMBOL), 'LONG', { ...OF_THE_SYMBOL, trailingDistancePercent: 0.15 }],
    ['the symbol with its own config for a SHORT', symbolWith(SYMBOL), 'SHORT', { ...OF_THE_SYMBOL, trailingDistancePercent: 0.2 }],
    ['the wallet when the symbol leaves every value empty', symbolWith({}), 'LONG', { ...OF_THE_WALLET, trailingDistancePercent: 0.4 }],
    ['the wallet when the symbol does not use its own config', symbolWith({ ...SYMBOL, useIndividualConfig: false }), 'LONG', { ...OF_THE_WALLET, trailingDistancePercent: 0.4 }],
  ])('takes the values of %s', (_owner, symbolOverride, side, values) => {
    expect(resolveTrailingStopConfig(side, symbolOverride, WALLET, BASE)).toEqual({ ...BASE, ...values, forceActivated: false });
  });

  it.each<PositionSide>(['LONG', 'SHORT'])('falls back to the base distance when the wallet has none for a %s', (side) => {
    const walletConfig = walletWith({ trailingDistancePercentLong: '', trailingDistancePercentShort: '' });

    expect(resolveTrailingStopConfig(side, symbolWith({}), walletConfig, BASE).trailingDistancePercent).toBe(0.5);
  });

  it('keeps a stored activation of zero', () => {
    const walletConfig = walletWith({ trailingActivationPercentLong: '0', trailingActivationPercentShort: '0' });

    expect(resolveTrailingStopConfig('SHORT', null, walletConfig, BASE)).toMatchObject({ activationPercentLong: 0, activationPercentShort: 0 });
  });

  it.each<[string, PositionSide, Partial<SymbolTrailingStopOverride>, boolean]>([
    ['a LONG activated by hand', 'LONG', { trailingActivationModeLong: 'manual', manualTrailingActivatedLong: true }, true],
    ['a SHORT activated by hand', 'SHORT', { trailingActivationModeShort: 'manual', manualTrailingActivatedShort: true }, true],
    ['a LONG that waits for the hand', 'LONG', { trailingActivationModeLong: 'manual', manualTrailingActivatedShort: true }, false],
    ['a SHORT that waits for the hand', 'SHORT', { trailingActivationModeShort: 'manual', manualTrailingActivatedLong: true }, false],
    ['a LONG in automatic mode', 'LONG', { trailingActivationModeLong: 'auto', manualTrailingActivatedLong: true }, false],
  ])('reads whether to force the activation of %s', (_trade, side, override, forceActivated) => {
    expect(resolveTrailingStopConfig(side, symbolWith(override), WALLET, BASE).forceActivated).toBe(forceActivated);
  });
});

describe('computeTrailingStop', () => {
  const LONG: TrailingStopInput = {
    side: 'LONG', entryPrice: 100, currentPrice: 118, currentStopLoss: null, takeProfit: 120, swingPoints: [], highestPrice: 119, lowestPrice: 80,
  };
  const SHORT: TrailingStopInput = {
    side: 'SHORT', entryPrice: 100, currentPrice: 82, currentStopLoss: null, takeProfit: 80, swingPoints: [], highestPrice: 120, lowestPrice: 81,
  };
  const PROJECTION: FibonacciProjectionData = {
    swingLow: { price: 90, index: 0, timestamp: 0 },
    swingHigh: { price: 100, index: 10, timestamp: 1 },
    range: 10,
    primaryLevel: 1.618,
    levels: [{ level: 1, price: 100, label: '100%' }],
  };
  const BELOW_THE_TARGET_SHARE = { ...LONG, currentPrice: 105, highestPrice: 105 };

  it.each<[string, TrailingStopInput, Partial<TrailingStopOptimizationConfig>, string, number]>([
    ['the configured share of the gain of a LONG', LONG, { trailingDistancePercent: 0.5 }, 'progressive_trail', 109.5],
    ['the configured share of the gain of a SHORT', SHORT, { trailingDistancePercent: 0.5 }, 'progressive_trail', 90.5],
    ['the configured multiple of the ATR', { ...LONG, atr: 1 }, { atrMultiplier: 3 }, 'atr_trail', 116],
    ['the configured distance from the swing', { ...LONG, swingPoints: [{ price: 115, type: 'low' }] }, { minTrailingDistancePercent: 0.01 }, 'swing_trail', 113.85],
    ['the floor of a LONG that reaches its own activation', BELOW_THE_TARGET_SHARE, { activationPercentLong: 0.25, activationPercentShort: 0.9 }, 'progressive_trail', 103],
    ['the floor of a SHORT that reaches its own activation', { ...SHORT, currentPrice: 95, lowestPrice: 95 }, { activationPercentLong: 0.9, activationPercentShort: 0.25 }, 'progressive_trail', 97],
    ['the floor of a trade activated by hand', { ...BELOW_THE_TARGET_SHARE, takeProfit: null }, { forceActivated: true }, 'progressive_trail', 103],
    ['the floor of a trade past its Fibonacci level', { ...BELOW_THE_TARGET_SHARE, fibonacciProjection: PROJECTION }, { useFibonacciThresholds: true }, 'progressive_trail', 103],
  ])('trails at %s', (_stop, input, config, reason, newStopLoss) => {
    expect(computeTrailingStop(input, { ...DEFAULT_TRAILING_STOP_CONFIG, ...config })).toEqual({ reason, newStopLoss: expect.closeTo(newStopLoss, 6) });
  });

  it.each<[string, TrailingStopInput]>([
    ['short of the activation', BELOW_THE_TARGET_SHARE],
    ['past a Fibonacci level the config does not use', { ...BELOW_THE_TARGET_SHARE, fibonacciProjection: PROJECTION }],
    ['whose stop is already better', { ...LONG, currentStopLoss: 119 }],
  ])('gives no stop to a trade %s', (_trade, input) => {
    expect(computeTrailingStop(input, DEFAULT_TRAILING_STOP_CONFIG)).toBeNull();
  });

  it.each([
    ['high of a LONG', LONG, { highestPrice: 119, lowestPrice: undefined }],
    ['low of a SHORT', SHORT, { highestPrice: undefined, lowestPrice: 81 }],
  ])('hands over only the %s', (_extreme, input, extremes) => {
    computeTrailingStop(input, DEFAULT_TRAILING_STOP_CONFIG);

    expect(computeTrailingStopCore).toHaveBeenLastCalledWith(
      expect.objectContaining(extremes),
      expect.objectContaining({ useFibonacciThresholds: false }),
    );
  });
});
