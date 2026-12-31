import type { FibonacciProjectionData } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf } from '../../../__tests__/helpers/candles';
import { storedRow } from '../../../__tests__/helpers/stored-row';
import {
  autoTradingConfig,
  symbolTrailingStopOverrides,
  tradeExecutions,
  tradingProfiles,
  wallets,
  type AutoTradingConfig,
  type SymbolTrailingStopOverride,
  type TradeExecution,
} from '../../../db/schema';
import { logger } from '../../../logging/logger';
import { DEFAULT_TRAILING_STOP_CONFIG } from '../trailing-stop-config';
import { TrailingStopService } from '../trailing-stop-service';
import { applyStopLossUpdate } from '../trailing-stop-apply';
import { getCurrentPrice } from '../trailing-stop-price';

const { rowsByTable, tablesRead, readKlines } = vi.hoisted(() => ({ rowsByTable: new Map<unknown, object[]>(), tablesRead: new Set<unknown>(), readKlines: vi.fn() }));

vi.mock('../../../db', () => ({
  db: {
    select: () => ({
      from: (table: unknown) => {
        tablesRead.add(table);
        return { where: () => Promise.resolve(rowsByTable.get(table) ?? []) };
      },
    }),
    query: { klines: { findMany: readKlines } },
  },
}));

vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
}));

vi.mock('../trailing-stop-price', () => ({ getCurrentPrice: vi.fn() }));
vi.mock('../trailing-stop-apply', () => ({ applyStopLossUpdate: vi.fn() }));

const NOW = Date.UTC(2025, 0, 15, 12);
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const ENOUGH_CANDLES = 20;

const storedCandles = (count: number) =>
  candlesOf(Array.from({ length: count }, () => 100), { interval: '1h', firstOpenTime: NOW - count * HOUR_MS })
    .map((candle) => ({ ...candle, openTime: new Date(candle.openTime), closeTime: new Date(candle.closeTime) }))
    .reverse();

const tradeOf = (values: Partial<TradeExecution> = {}): TradeExecution => storedRow(tradeExecutions, {
  id: 'exec-1', walletId: 'wallet-1', setupType: 'momentum-breakout', symbol: 'BTCUSDT', side: 'LONG', entryPrice: '100', quantity: '0.1',
  stopLoss: '95', takeProfit: '110', status: 'open', marketType: 'FUTURES', openedAt: new Date(NOW - DAY_MS), ...values,
});

const walletConfig = (values: Partial<AutoTradingConfig> = {}): AutoTradingConfig => storedRow(autoTradingConfig, {
  walletId: 'wallet-1', trailingStopEnabled: true, trailingDistancePercentLong: '0.4', trailingDistancePercentShort: '0.3',
  trailingDistanceMode: 'fixed', trailingStopOffsetPercent: '0', useAdaptiveTrailing: false, ...values,
});

const symbolConfig = (values: Partial<SymbolTrailingStopOverride> = {}): SymbolTrailingStopOverride => storedRow(symbolTrailingStopOverrides, {
  walletId: 'wallet-1', symbol: 'BTCUSDT', useIndividualConfig: true, ...values,
});

const store = (rows: { trades: TradeExecution[]; configs?: AutoTradingConfig[]; overrides?: SymbolTrailingStopOverride[] }): void => {
  rowsByTable.set(tradeExecutions, rows.trades);
  rowsByTable.set(autoTradingConfig, rows.configs ?? [walletConfig()]);
  rowsByTable.set(symbolTrailingStopOverrides, rows.overrides ?? []);
  rowsByTable.set(wallets, []);
};

let service: TrailingStopService;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  rowsByTable.clear();
  tablesRead.clear();
  readKlines.mockReset().mockResolvedValue(storedCandles(ENOUGH_CANDLES));
  vi.mocked(getCurrentPrice).mockReset().mockResolvedValue(115);
  vi.mocked(applyStopLossUpdate).mockResolvedValue(true);
  service = new TrailingStopService({ useATRMultiplier: false });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('configuration', () => {
  it('starts from the defaults with the given values on top', () => {
    expect(new TrailingStopService().getConfig()).toEqual(DEFAULT_TRAILING_STOP_CONFIG);
    expect(new TrailingStopService({ atrMultiplier: 3, marketType: 'SPOT' }).getConfig()).toEqual({ ...DEFAULT_TRAILING_STOP_CONFIG, atrMultiplier: 3, marketType: 'SPOT' });
  });

  it('adds each update to the ones before it', () => {
    const updated = new TrailingStopService({ swingLookback: 4 });
    updated.updateConfig({ atrMultiplier: 3 });
    updated.updateConfig({ atrMultiplier: 5, useBnbDiscount: true });

    expect(updated.getConfig()).toEqual({ ...DEFAULT_TRAILING_STOP_CONFIG, swingLookback: 4, atrMultiplier: 5, useBnbDiscount: true });
  });

  it('hands out a copy that cannot change the service', () => {
    service.getConfig().atrMultiplier = 999;

    expect(service.getConfig().atrMultiplier).toBe(DEFAULT_TRAILING_STOP_CONFIG.atrMultiplier);
  });
});

describe('klineStreamsRead', () => {
  it.each([
    ['a trade of a wallet with trailing on', [walletConfig()], [], 1],
    ['no trade of a wallet with trailing off', [walletConfig({ trailingStopEnabled: false })], [], 0],
    ['a trade of a wallet with no config', [], [], 1],
    ['no trade of a symbol whose own config is off', [walletConfig()], [symbolConfig({ trailingStopEnabled: false })], 0],
    ['a trade of a symbol that does not use its own config', [walletConfig()], [symbolConfig({ useIndividualConfig: false, trailingStopEnabled: false })], 1],
  ])('reads candles for %s', async (_trades, configs, overrides, streams) => {
    store({ trades: [tradeOf()], configs, overrides });

    expect(await service.klineStreamsRead()).toHaveLength(streams);
  });

  it.each([
    ['the symbol with its own config', [symbolConfig({ indicatorInterval: '5m' })], '4h', '1h', '5m'],
    ['the wallet when the symbol does not use its own config', [symbolConfig({ useIndividualConfig: false, indicatorInterval: '5m' })], '4h', '1h', '4h'],
    ['the entry when the wallet sets none', [], null, '1h', '1h'],
    ['thirty minutes when nothing sets it', [], null, null, '30m'],
  ])('takes the interval of %s', async (_owner, overrides, trailingStopIndicatorInterval, entryInterval, interval) => {
    store({ trades: [tradeOf({ entryInterval })], configs: [walletConfig({ trailingStopIndicatorInterval })], overrides });

    expect(await service.klineStreamsRead()).toEqual([{ marketType: 'FUTURES', symbol: 'BTCUSDT', interval }]);
  });

  it('reads the profiles only when a trade was opened with one', async () => {
    store({ trades: [tradeOf()] });
    await service.klineStreamsRead();
    expect(tablesRead.has(tradingProfiles)).toBe(false);

    store({ trades: [tradeOf({ profileId: 'profile-1' })] });
    await service.klineStreamsRead();
    expect(tablesRead.has(tradingProfiles)).toBe(true);
  });

  it('names the spot stream of a spot trade', async () => {
    store({ trades: [tradeOf({ marketType: 'SPOT' })] });

    expect(await service.klineStreamsRead()).toEqual([{ marketType: 'SPOT', symbol: 'BTCUSDT', interval: '30m' }]);
  });
});

describe('updateTrailingStops', () => {
  it.each([
    ['no trade is open', [], [walletConfig()]],
    ['every wallet has trailing off', [tradeOf()], [walletConfig({ trailingStopEnabled: false })]],
  ])('does nothing when %s', async (_reason, trades, configs) => {
    store({ trades, configs });

    expect(await service.updateTrailingStops()).toEqual([]);
    expect(readKlines).not.toHaveBeenCalled();
  });

  it.each([
    ['LONG', { stopLoss: '95', takeProfit: '110' }, 115, 95, 109],
    ['SHORT', { stopLoss: '105', takeProfit: '90' }, 85, 105, 89.5],
  ] as const)('moves the stop of a %s to its share of the gain', async (side, levels, currentPrice, oldStopLoss, newStopLoss) => {
    store({ trades: [tradeOf({ side, ...levels })] });
    vi.mocked(getCurrentPrice).mockResolvedValue(currentPrice);

    expect(await service.updateTrailingStops()).toEqual([{
      executionId: 'exec-1', oldStopLoss, newStopLoss: expect.closeTo(newStopLoss), reason: 'progressive_trail', isFirstActivation: true, currentExtremePrice: currentPrice,
    }]);
    expect(applyStopLossUpdate).toHaveBeenCalledWith({
      execution: expect.objectContaining({ id: 'exec-1' }), oldStopLoss, newStopLoss: expect.closeTo(newStopLoss), isFirstActivation: true, currentExtremePrice: currentPrice,
    });
  });

  it('trails at a multiple of the ATR of the stored candles', async () => {
    store({ trades: [tradeOf()] });

    const [update] = await new TrailingStopService().updateTrailingStops();

    expect(update).toMatchObject({ reason: 'atr_trail', newStopLoss: expect.closeTo(114.8) });
  });

  it('reads the price of the market the trade is in', async () => {
    store({ trades: [tradeOf({ marketType: 'SPOT' })] });

    expect(await service.updateTrailingStops()).toHaveLength(1);
    expect(getCurrentPrice).toHaveBeenCalledWith('BTCUSDT', 'SPOT');
  });

  it('moves the stops of a symbol once per group of candles and leaves out the wallets with trailing off', async () => {
    store({
      trades: [
        tradeOf({ id: 'on-1h', entryInterval: '1h' }),
        tradeOf({ id: 'on-1h-too', entryInterval: '1h' }),
        tradeOf({ id: 'on-4h', entryInterval: '4h' }),
        tradeOf({ id: 'off', walletId: 'wallet-off' }),
      ],
      configs: [walletConfig(), walletConfig({ walletId: 'wallet-off', trailingStopEnabled: false })],
    });

    const updates = await service.updateTrailingStops();

    expect(updates.map(({ executionId }) => executionId)).toEqual(['on-1h', 'on-1h-too', 'on-4h']);
    expect(readKlines).toHaveBeenCalledTimes(2);
  });

  it('keeps trailing the other symbols when one fails', async () => {
    store({ trades: [tradeOf(), tradeOf({ id: 'exec-2', symbol: 'ETHUSDT' })] });
    readKlines.mockRejectedValueOnce(new Error('DB boom'));

    const updates = await service.updateTrailingStops();

    expect(updates.map(({ executionId }) => executionId)).toEqual(['exec-2']);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'BTCUSDT' }), expect.stringContaining('Error processing trailing stops'));
  });

  it('skips a trade with too few stored candles and warns about it only once', async () => {
    store({ trades: [tradeOf()] });
    readKlines.mockResolvedValue(storedCandles(ENOUGH_CANDLES - 1));

    expect(await service.updateTrailingStops()).toEqual([]);
    expect(await service.updateTrailingStops()).toEqual([]);

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { executionId: 'exec-1', symbol: 'BTCUSDT', interval: '30m', marketType: 'FUTURES', storedKlines: 19, neededKlines: 20 },
      expect.stringContaining('too few stored candles'),
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('leaves the stop alone while the price is short of the activation', async () => {
    store({ trades: [tradeOf()] });
    vi.mocked(getCurrentPrice).mockResolvedValue(101);

    expect(await service.updateTrailingStops()).toEqual([]);
    expect(applyStopLossUpdate).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('reports no move when the stop could not be applied', async () => {
    store({ trades: [tradeOf()] });
    vi.mocked(applyStopLossUpdate).mockResolvedValue(false);

    expect(await service.updateTrailingStops()).toEqual([]);
  });

  describe('of a trade with a Fibonacci projection', () => {
    const projection: FibonacciProjectionData = {
      swingLow: { price: 100, index: 0, timestamp: 0 },
      swingHigh: { price: 120, index: 10, timestamp: 1 },
      range: 20,
      primaryLevel: 1.618,
      levels: [{ level: 1, price: 120, label: '100%' }],
    };

    it('waits for the Fibonacci level even past the take profit', async () => {
      store({ trades: [tradeOf({ fibonacciProjection: JSON.stringify(projection) })] });

      expect(await service.updateTrailingStops()).toEqual([]);

      vi.mocked(getCurrentPrice).mockResolvedValue(118);
      expect(await service.updateTrailingStops()).toHaveLength(1);
    });

    it('warns and trails by the take profit when the projection cannot be read', async () => {
      store({ trades: [tradeOf({ fibonacciProjection: 'invalid-json' })] });

      expect(await service.updateTrailingStops()).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalledWith({ executionId: 'exec-1' }, expect.stringContaining('Failed to parse Fibonacci'));
    });
  });
});
