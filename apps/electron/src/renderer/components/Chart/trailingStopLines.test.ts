import { TRAILING_STOP_USER_DEFAULTS } from '@marketmind/types';
import type { SymbolTrailingConfig, WalletTrailingConfig } from '@marketmind/utils';
import { describe, expect, it } from 'vitest';
import type { BackendExecution } from './orderLineTypes';
import { resolveTrailingStopLines, type ProfileTrailingConfig } from './trailingStopLines';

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

const longOpenedByHand: BackendExecution = {
  id: 'long-1',
  symbol: 'BTCUSDT',
  side: 'LONG',
  entryPrice: '100',
  quantity: '1',
  stopLoss: '95',
  takeProfit: '120',
  status: 'open',
  setupType: null,
};

const shortOpenedByHand: BackendExecution = { ...longOpenedByHand, id: 'short-1', side: 'SHORT', stopLoss: '105', takeProfit: '80' };
const longOpenedByAutoTrading: BackendExecution = { ...longOpenedByHand, id: 'auto-long-1', setupType: 'larry-williams-9-1' };

describe('resolveTrailingStopLines', () => {
  describe('when the position does not trail', () => {
    it('draws no line for a position opened by hand on the wallet default', () => {
      expect(resolveTrailingStopLines({ executions: [longOpenedByHand], symbolConfig: null, walletConfig })).toEqual([]);
    });

    it('draws no line once the symbol turns its own trailing off', () => {
      const symbolConfig = { ...symbolOwnConfig, trailingStopEnabled: false };

      expect(resolveTrailingStopLines({ executions: [longOpenedByHand, longOpenedByAutoTrading], symbolConfig, walletConfig })).toEqual([]);
    });

    it('draws no line while the configs are still loading', () => {
      expect(resolveTrailingStopLines({ executions: [longOpenedByHand], symbolConfig: undefined, walletConfig: undefined })).toEqual([]);
    });
  });

  describe('for a position opened with a trading profile', () => {
    const profile = { id: 'profile-1' };
    const openedWithProfile: BackendExecution = { ...longOpenedByAutoTrading, profileId: profile.id };

    it('draws no line when the profile turns trailing off', () => {
      const profiles = [{ ...profile, trailingStopEnabled: false }];

      expect(resolveTrailingStopLines({ executions: [openedWithProfile], symbolConfig: null, walletConfig, profiles })).toEqual([]);
      expect(resolveTrailingStopLines({ executions: [longOpenedByAutoTrading], symbolConfig: null, walletConfig, profiles })).toHaveLength(1);
    });

    it('draws the line at the level of the profile, and at the level of the wallet when the profile has none', () => {
      const priceWith = (profiles: ProfileTrailingConfig[]) =>
        resolveTrailingStopLines({ executions: [openedWithProfile], symbolConfig: null, walletConfig, profiles })[0]?.activationPrice;

      expect(priceWith([{ ...profile, trailingActivationPercentLong: 0.5 }])).toBeCloseTo(110);
      expect(priceWith([profile])).toBeCloseTo(118);
    });
  });

  describe('in automatic mode', () => {
    it('draws the line of a LONG at the wallet level of the way to the take profit', () => {
      expect(resolveTrailingStopLines({ executions: [longOpenedByHand], symbolConfig: symbolOwnConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 118 },
      ]);
    });

    it('draws the line of a SHORT at the wallet level of the way to the take profit', () => {
      expect(resolveTrailingStopLines({ executions: [shortOpenedByHand], symbolConfig: symbolOwnConfig, walletConfig })).toEqual([
        { side: 'SHORT', entryPrice: 100, activationPrice: 84 },
      ]);
    });

    it('draws the line of an auto-trading position on the wallet config alone', () => {
      expect(resolveTrailingStopLines({ executions: [longOpenedByAutoTrading], symbolConfig: null, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 118 },
      ]);
    });

    it('draws the line of a SHORT on the factory default between the entry and the take profit', () => {
      const walletOnFactoryDefaults = {
        ...walletConfig,
        trailingActivationPercentShort: String(TRAILING_STOP_USER_DEFAULTS.trailingActivationPercentShort),
      };

      const [line] = resolveTrailingStopLines({ executions: [shortOpenedByHand], symbolConfig: symbolOwnConfig, walletConfig: walletOnFactoryDefaults });

      expect(line).toEqual({ side: 'SHORT', entryPrice: 100, activationPrice: 82 });
    });

    it('gives a line without a level to each side whose position has no take profit', () => {
      const executions = [{ ...longOpenedByHand, takeProfit: null }, { ...shortOpenedByHand, takeProfit: null }];

      expect(resolveTrailingStopLines({ executions, symbolConfig: symbolOwnConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: null },
        { side: 'SHORT', entryPrice: 100, activationPrice: null },
      ]);
    });

    it('gives no line without a level to a side that has a level from another entry', () => {
      const executions = [{ ...longOpenedByHand, takeProfit: null }, { ...longOpenedByHand, id: 'long-2' }];

      expect(resolveTrailingStopLines({ executions, symbolConfig: symbolOwnConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 118 },
      ]);
    });

    it('gives no line without a level while the wallet config is still loading', () => {
      const executions = [{ ...longOpenedByHand, takeProfit: null }];

      expect(resolveTrailingStopLines({ executions, symbolConfig: symbolOwnConfig, walletConfig: undefined })).toEqual([]);
    });

    it('moves the line with the take profit', () => {
      const executions = [{ ...longOpenedByHand, takeProfit: '110' }];

      expect(resolveTrailingStopLines({ executions, symbolConfig: symbolOwnConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 109 },
      ]);
    });

    it('draws the line at the Fibonacci level when the position carries a projection', () => {
      const fibonacciProjection = {
        swingLow: { price: 90, index: 0, timestamp: 0 },
        swingHigh: { price: 100, index: 1, timestamp: 1 },
        levels: [{ level: 1.618, price: 106.18, label: '1.618' }],
        range: 10,
        primaryLevel: 1.618,
      };
      const executions = [{ ...longOpenedByAutoTrading, entryPrice: '96', fibonacciProjection }];

      expect(resolveTrailingStopLines({ executions, symbolConfig: null, walletConfig: { ...walletConfig, trailingActivationPercentLong: '1.5' } })).toEqual([
        { side: 'LONG', entryPrice: 96, activationPrice: 105 },
      ]);
    });
  });

  describe('in manual mode', () => {
    const manualLong = { ...symbolOwnConfig, trailingActivationModeLong: 'manual' as const, trailingActivationPercentLong: '1.25' };
    const manualShort = { ...symbolOwnConfig, trailingActivationModeShort: 'manual' as const, trailingActivationPercentShort: '0.75' };

    it('draws the line of a LONG at the entry times the symbol ratio', () => {
      expect(resolveTrailingStopLines({ executions: [longOpenedByHand], symbolConfig: manualLong, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 125 },
      ]);
    });

    it('draws the line of a SHORT at the entry times the symbol ratio', () => {
      expect(resolveTrailingStopLines({ executions: [shortOpenedByHand], symbolConfig: manualShort, walletConfig })).toEqual([
        { side: 'SHORT', entryPrice: 100, activationPrice: 75 },
      ]);
    });

    it('draws one line at the clicked price for two entries opened at different prices', () => {
      const symbolConfig = { ...manualLong, trailingActivationPriceLong: '118.5' };
      const executions = [longOpenedByHand, { ...longOpenedByHand, id: 'long-2', entryPrice: '110' }];

      expect(resolveTrailingStopLines({ executions, symbolConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 118.5 },
      ]);
    });

    it('keeps the line at the activation price after trailing started', () => {
      const symbolConfig = { ...manualLong, manualTrailingActivatedLong: true };

      expect(resolveTrailingStopLines({ executions: [longOpenedByHand], symbolConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 125 },
      ]);
    });

    it('gives a line without a level when trailing was switched on at once and no level is stored', () => {
      const symbolConfig = { ...manualLong, trailingActivationPercentLong: null, manualTrailingActivatedLong: true };

      expect(resolveTrailingStopLines({ executions: [longOpenedByHand], symbolConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: null },
      ]);
    });
  });

  describe('with several executions', () => {
    it('draws a line for the LONG and a line for the SHORT', () => {
      expect(resolveTrailingStopLines({ executions: [longOpenedByHand, shortOpenedByHand], symbolConfig: symbolOwnConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 118 },
        { side: 'SHORT', entryPrice: 100, activationPrice: 84 },
      ]);
    });

    it('draws one line for two executions that activate at the same price', () => {
      const executions = [longOpenedByHand, { ...longOpenedByHand, id: 'long-2' }];

      expect(resolveTrailingStopLines({ executions, symbolConfig: symbolOwnConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 118 },
      ]);
    });

    it('draws one line per price for two executions that activate at different prices', () => {
      const executions = [longOpenedByHand, { ...longOpenedByHand, id: 'long-2', entryPrice: '110' }];

      expect(resolveTrailingStopLines({ executions, symbolConfig: symbolOwnConfig, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 118 },
        { side: 'LONG', entryPrice: 110, activationPrice: 119 },
      ]);
    });

    it('draws only the lines of the executions that trail', () => {
      expect(resolveTrailingStopLines({ executions: [longOpenedByHand, longOpenedByAutoTrading], symbolConfig: null, walletConfig })).toEqual([
        { side: 'LONG', entryPrice: 100, activationPrice: 118 },
      ]);
    });

    it('draws no line for an entry that has not filled yet', () => {
      const executions = [{ ...longOpenedByHand, status: 'pending' }];

      expect(resolveTrailingStopLines({ executions, symbolConfig: symbolOwnConfig, walletConfig })).toEqual([]);
    });
  });
});
