import type { FibonacciProjectionData } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import {
  resolveAutomaticTrailingActivation,
  resolveConfiguredTrailingActivationLevel,
  resolveManualTrailingActivation,
  resolveTrailingActivationMode,
  resolveTrailingActivationPrice,
  type SymbolTrailingConfig,
  type TrailingExecution,
  type WalletTrailingConfig,
} from '../trailingStop';

const ENTRY_PRICE = 100;
const LONG_TAKE_PROFIT = 120;
const SHORT_TAKE_PROFIT = 80;
const SWING_LOW = 90;
const SWING_HIGH = 100;
const FIBONACCI_ACTIVATION_LEVEL = '1.5';
const ENTRY_INSIDE_THE_SWING = 96;
const SHORT_ENTRY_PRICE = 50_000;
const SHORT_TARGET = 40_000;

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

const walletConfig: WalletTrailingConfig = {
  trailingStopEnabled: true,
  trailingActivationPercentLong: '0.9',
  trailingActivationPercentShort: '0.8',
  trailingActivationModeLong: 'auto',
  trailingActivationModeShort: 'auto',
};

const symbolOwnConfig: SymbolTrailingConfig = {
  useIndividualConfig: true,
  trailingStopEnabled: true,
  trailingActivationPercentLong: null,
  trailingActivationPercentShort: null,
  trailingActivationModeLong: null,
  trailingActivationModeShort: null,
  trailingActivationPriceLong: null,
  trailingActivationPriceShort: null,
  manualTrailingActivatedLong: false,
  manualTrailingActivatedShort: false,
};

const longOpenedByAutoTrading: TrailingExecution = {
  setupType: 'larry-williams-9-1',
  side: 'LONG',
  entryPrice: ENTRY_PRICE,
  takeProfit: LONG_TAKE_PROFIT,
  fibonacciProjection: null,
};

const shortOpenedByAutoTrading: TrailingExecution = { ...longOpenedByAutoTrading, side: 'SHORT', takeProfit: SHORT_TAKE_PROFIT };
const longOpenedByHand: TrailingExecution = { ...longOpenedByAutoTrading, setupType: null };
const shortOpenedByHand: TrailingExecution = { ...shortOpenedByAutoTrading, setupType: null };

describe('resolveTrailingActivationPrice', () => {
  describe('for a position that does not trail', () => {
    it('gives no price to a position opened by hand on the wallet default', () => {
      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig: null, walletConfig })).toBeNull();
    });

    it('gives no price when the symbol turned its own trailing off', () => {
      const symbolConfig = { ...symbolOwnConfig, trailingStopEnabled: false };

      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig, walletConfig })).toBeNull();
      expect(resolveTrailingActivationPrice({ execution: longOpenedByAutoTrading, symbolConfig, walletConfig })).toBeNull();
    });

    it('gives no price to an auto-trading position when the wallet has trailing off', () => {
      expect(resolveTrailingActivationPrice({ execution: longOpenedByAutoTrading, symbolConfig: null, walletConfig: { ...walletConfig, trailingStopEnabled: false } })).toBeNull();
    });
  });

  describe('in automatic mode with a take profit', () => {
    it('puts a LONG at the wallet level of the way from the entry to the take profit', () => {
      expect(resolveTrailingActivationPrice({ execution: longOpenedByAutoTrading, symbolConfig: null, walletConfig })).toBe(118);
    });

    it('puts a SHORT at the wallet level of the way from the entry to the take profit', () => {
      expect(resolveTrailingActivationPrice({ execution: shortOpenedByAutoTrading, symbolConfig: null, walletConfig })).toBe(84);
    });

    it('puts a position opened by hand at the same price once the symbol turns its own trailing on', () => {
      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig: symbolOwnConfig, walletConfig })).toBe(118);
      expect(resolveTrailingActivationPrice({ execution: shortOpenedByHand, symbolConfig: symbolOwnConfig, walletConfig })).toBe(84);
    });

    it('prefers the level of the symbol own config over the wallet level', () => {
      const symbolConfig = { ...symbolOwnConfig, trailingActivationPercentLong: '0.5', trailingActivationPercentShort: '0.5' };

      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig, walletConfig })).toBe(110);
      expect(resolveTrailingActivationPrice({ execution: shortOpenedByHand, symbolConfig, walletConfig })).toBe(90);
    });

    it('ignores a level the symbol stored when the symbol does not use its own config', () => {
      const symbolConfig = { ...symbolOwnConfig, useIndividualConfig: false, trailingActivationPercentLong: '0.5' };

      expect(resolveTrailingActivationPrice({ execution: longOpenedByAutoTrading, symbolConfig, walletConfig })).toBe(118);
    });

    it('uses 0.9 for a LONG and for a SHORT when no config stores a level', () => {
      expect(resolveTrailingActivationPrice({ execution: longOpenedByAutoTrading, symbolConfig: null, walletConfig: null })).toBe(118);
      expect(resolveTrailingActivationPrice({ execution: shortOpenedByAutoTrading, symbolConfig: null, walletConfig: null })).toBe(82);
    });

    it('puts a SHORT on the default level before its take profit', () => {
      const execution = { ...shortOpenedByAutoTrading, entryPrice: SHORT_ENTRY_PRICE, takeProfit: SHORT_TARGET };

      const activationPrice = resolveTrailingActivationPrice({ execution, symbolConfig: null, walletConfig: null });

      expect(activationPrice).toBe(41_000);
      expect(activationPrice).toBeGreaterThan(SHORT_TARGET);
    });

    it('puts a SHORT on an explicit 1.272 level beyond its take profit', () => {
      const execution = { ...shortOpenedByAutoTrading, entryPrice: SHORT_ENTRY_PRICE, takeProfit: SHORT_TARGET };
      const walletOnOldFactoryLevel = { ...walletConfig, trailingActivationPercentShort: '1.272' };

      const activationPrice = resolveTrailingActivationPrice({ execution, symbolConfig: null, walletConfig: walletOnOldFactoryLevel });

      expect(activationPrice).toBe(37_280);
      expect(activationPrice).toBeLessThan(SHORT_TARGET);
    });
  });

  describe('in automatic mode without a take profit', () => {
    it('gives no price to a LONG', () => {
      expect(resolveTrailingActivationPrice({ execution: { ...longOpenedByAutoTrading, takeProfit: null }, symbolConfig: null, walletConfig })).toBeNull();
    });

    it('gives no price to a SHORT', () => {
      expect(resolveTrailingActivationPrice({ execution: { ...shortOpenedByAutoTrading, takeProfit: null }, symbolConfig: null, walletConfig })).toBeNull();
    });
  });

  describe('in automatic mode with a Fibonacci projection', () => {
    const fibonacciWalletConfig = { ...walletConfig, trailingActivationPercentLong: FIBONACCI_ACTIVATION_LEVEL, trailingActivationPercentShort: FIBONACCI_ACTIVATION_LEVEL };

    it('puts a LONG at the level measured from the swing, not from the take profit', () => {
      const execution = { ...longOpenedByAutoTrading, entryPrice: ENTRY_INSIDE_THE_SWING, fibonacciProjection: projectionWithSwings };

      expect(resolveTrailingActivationPrice({ execution, symbolConfig: null, walletConfig: fibonacciWalletConfig })).toBe(105);
    });

    it('puts a SHORT at the level measured from the swing, not from the take profit', () => {
      const execution = { ...shortOpenedByAutoTrading, entryPrice: ENTRY_INSIDE_THE_SWING, fibonacciProjection: projectionWithSwings };

      expect(resolveTrailingActivationPrice({ execution, symbolConfig: null, walletConfig: fibonacciWalletConfig })).toBe(85);
    });

    it('interpolates between the levels when the projection has no swing points', () => {
      const execution = { ...longOpenedByAutoTrading, entryPrice: ENTRY_INSIDE_THE_SWING, fibonacciProjection: projectionWithLevelsOnly };

      expect(resolveTrailingActivationPrice({ execution, symbolConfig: null, walletConfig: fibonacciWalletConfig })).toBe(105);
    });

    it('needs no take profit', () => {
      const execution = { ...longOpenedByAutoTrading, entryPrice: ENTRY_INSIDE_THE_SWING, takeProfit: null, fibonacciProjection: projectionWithSwings };

      expect(resolveTrailingActivationPrice({ execution, symbolConfig: null, walletConfig: fibonacciWalletConfig })).toBe(105);
    });
  });

  describe('in manual mode', () => {
    const manualLong = { ...symbolOwnConfig, trailingActivationModeLong: 'manual' as const, trailingActivationPercentLong: '1.25' };
    const manualShort = { ...symbolOwnConfig, trailingActivationModeShort: 'manual' as const, trailingActivationPercentShort: '0.75' };

    it('puts a LONG at the entry times the symbol ratio', () => {
      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig: manualLong, walletConfig })).toBe(125);
    });

    it('puts a SHORT at the entry times the symbol ratio', () => {
      expect(resolveTrailingActivationPrice({ execution: shortOpenedByHand, symbolConfig: manualShort, walletConfig })).toBe(75);
    });

    it('puts every entry of the side at the price clicked on the chart, whatever its own entry price and the ratio', () => {
      const clickedLong = { ...manualLong, trailingActivationPriceLong: '118.12345678' };
      const clickedShort = { ...manualShort, trailingActivationPriceShort: '81.5' };

      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig: clickedLong, walletConfig })).toBe(118.12345678);
      expect(resolveTrailingActivationPrice({ execution: { ...longOpenedByHand, entryPrice: 110 }, symbolConfig: clickedLong, walletConfig })).toBe(118.12345678);
      expect(resolveTrailingActivationPrice({ execution: shortOpenedByHand, symbolConfig: clickedShort, walletConfig })).toBe(81.5);
    });

    it('ignores the clicked price while the side is in automatic mode', () => {
      const symbolConfig = { ...symbolOwnConfig, trailingActivationPriceLong: '125' };

      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig, walletConfig })).toBe(118);
    });

    it('needs no take profit', () => {
      expect(resolveTrailingActivationPrice({ execution: { ...longOpenedByHand, takeProfit: null }, symbolConfig: manualLong, walletConfig })).toBe(125);
    });

    it('gives no price once the symbol was activated by hand', () => {
      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig: { ...manualLong, manualTrailingActivatedLong: true }, walletConfig })).toBeNull();
      expect(resolveTrailingActivationPrice({ execution: shortOpenedByHand, symbolConfig: { ...manualShort, manualTrailingActivatedShort: true }, walletConfig })).toBeNull();
    });

    it('gives no price when the symbol stores no ratio', () => {
      expect(resolveTrailingActivationPrice({ execution: longOpenedByHand, symbolConfig: { ...manualLong, trailingActivationPercentLong: null }, walletConfig })).toBeNull();
    });

    it('keeps the other side in automatic mode', () => {
      expect(resolveTrailingActivationPrice({ execution: shortOpenedByHand, symbolConfig: manualLong, walletConfig })).toBe(84);
    });

    it('reads the ratio of the symbol when the wallet config asks for manual mode', () => {
      const manualWallet = { ...walletConfig, trailingActivationModeLong: 'manual' as const };
      const symbolConfig = { ...symbolOwnConfig, useIndividualConfig: false, trailingActivationPercentLong: '1.25' };

      expect(resolveTrailingActivationPrice({ execution: longOpenedByAutoTrading, symbolConfig, walletConfig: manualWallet })).toBe(125);
    });
  });
});

describe('resolveAutomaticTrailingActivation', () => {
  it('is always active when the level is zero and there is a take profit', () => {
    expect(resolveAutomaticTrailingActivation({ side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: LONG_TAKE_PROFIT, fibonacciProjection: null, activationLevel: 0 })).toEqual({ kind: 'always' });
    expect(resolveAutomaticTrailingActivation({ side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: SHORT_TAKE_PROFIT, fibonacciProjection: null, activationLevel: 0 })).toEqual({ kind: 'always' });
  });

  it('never activates when the take profit sits on the entry price', () => {
    expect(resolveAutomaticTrailingActivation({ side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: ENTRY_PRICE, fibonacciProjection: null, activationLevel: 0.9 })).toEqual({ kind: 'never' });
  });

  it('never activates with neither take profit nor Fibonacci levels', () => {
    expect(resolveAutomaticTrailingActivation({ side: 'LONG', entryPrice: ENTRY_PRICE, takeProfit: null, fibonacciProjection: null, activationLevel: 0.9 })).toEqual({ kind: 'never' });
    expect(resolveAutomaticTrailingActivation({ side: 'SHORT', entryPrice: ENTRY_PRICE, takeProfit: undefined, fibonacciProjection: { ...projectionWithSwings, levels: [] }, activationLevel: 0.8 })).toEqual({ kind: 'never' });
  });
});

describe('resolveManualTrailingActivation', () => {
  it('is always active once the symbol was activated by hand', () => {
    expect(resolveManualTrailingActivation({ side: 'LONG', entryPrice: ENTRY_PRICE, symbolConfig: { ...symbolOwnConfig, manualTrailingActivatedLong: true } })).toEqual({ kind: 'always' });
  });

  it('never activates without a symbol config or with a ratio that is not positive', () => {
    expect(resolveManualTrailingActivation({ side: 'LONG', entryPrice: ENTRY_PRICE, symbolConfig: null })).toEqual({ kind: 'never' });
    expect(resolveManualTrailingActivation({ side: 'SHORT', entryPrice: ENTRY_PRICE, symbolConfig: { ...symbolOwnConfig, trailingActivationPercentShort: '0' } })).toEqual({ kind: 'never' });
    expect(resolveManualTrailingActivation({ side: 'LONG', entryPrice: ENTRY_PRICE, symbolConfig: { ...symbolOwnConfig, trailingActivationPercentLong: '-1.25' } })).toEqual({ kind: 'never' });
  });
});

describe('resolveTrailingActivationMode', () => {
  it('follows the wallet config, and automatic mode when no config says otherwise', () => {
    expect(resolveTrailingActivationMode({ side: 'LONG', symbolConfig: null, walletConfig: null })).toBe('auto');
    expect(resolveTrailingActivationMode({ side: 'SHORT', symbolConfig: null, walletConfig: { ...walletConfig, trailingActivationModeShort: 'manual' } })).toBe('manual');
  });

  it('follows the symbol own config per side', () => {
    const symbolConfig = { ...symbolOwnConfig, trailingActivationModeLong: 'manual' as const };

    expect(resolveTrailingActivationMode({ side: 'LONG', symbolConfig, walletConfig })).toBe('manual');
    expect(resolveTrailingActivationMode({ side: 'SHORT', symbolConfig, walletConfig })).toBe('auto');
  });

  it('ignores a mode the symbol stored when the symbol does not use its own config', () => {
    const symbolConfig = { ...symbolOwnConfig, useIndividualConfig: false, trailingActivationModeLong: 'manual' as const };

    expect(resolveTrailingActivationMode({ side: 'LONG', symbolConfig, walletConfig })).toBe('auto');
  });
});

describe('resolveConfiguredTrailingActivationLevel', () => {
  it('returns no level when no config stores one', () => {
    expect(resolveConfiguredTrailingActivationLevel({ side: 'LONG', symbolConfig: null, walletConfig: null })).toBeUndefined();
  });

  it('returns the wallet level per side', () => {
    expect(resolveConfiguredTrailingActivationLevel({ side: 'LONG', symbolConfig: null, walletConfig })).toBe(0.9);
    expect(resolveConfiguredTrailingActivationLevel({ side: 'SHORT', symbolConfig: null, walletConfig })).toBe(0.8);
  });

  it('returns the level of the symbol own config per side', () => {
    const symbolConfig = { ...symbolOwnConfig, trailingActivationPercentShort: '1.272' };

    expect(resolveConfiguredTrailingActivationLevel({ side: 'SHORT', symbolConfig, walletConfig })).toBe(1.272);
    expect(resolveConfiguredTrailingActivationLevel({ side: 'LONG', symbolConfig, walletConfig })).toBe(0.9);
  });
});
