import type { TradingSetup } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, tradeExecutions, type Wallet } from '../../db/schema';
import '../../services/auto-trading/auto-trading-scheduler';
import { OrderExecutor } from '../../services/auto-trading/execution/order-executor';
import type { ActiveWatcher } from '../../services/auto-trading/types';
import { binanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { encryptApiKey } from '../../services/account/encryption';
import { positionMonitorService } from '../../services/position-monitor';
import { WatcherLogBuffer } from '../../services/auto-trading/watcher-batch-logger';
import { createFakeAutoTradingExchange } from '../helpers/fake-auto-trading-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createTestUser, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'ETHUSDT';
const BALANCE = '100000';
const FIRST_QUANTITY = 100;
const QUANTITY_DECIMALS = 8;
const REFUSAL = Object.assign(new Error('Margin is insufficient.'), { code: -2019 });

const exchange = createFakeAutoTradingExchange();

vi.mock('binance', async () => (await import('../helpers/fake-binance-exchange')).binanceSdkWithFakeClients());

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Wallet) => exchange.clientFor(wallet),
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.01 }]]),
    validateQuantityAgainstMinQty: async (_symbol: string, quantity: number, price: number) => ({
      isValid: quantity >= 0.001 && quantity * price >= 5, minQty: 0.001, minValue: 5,
    }),
  }),
}));

type ConfigOverrides = Partial<typeof autoTradingConfig.$inferInsert>;

interface Buy {
  price: number;
  stopLoss?: number;
}

describe('the entries of an automatic position', () => {
  let wallet: Wallet;
  let setups: number;
  let entries: number[];

  const openWallet = async (walletType: 'live' | 'paper', overrides: ConfigOverrides = {}): Promise<void> => {
    const { user } = await createTestUser();
    wallet = await createTestWallet({ userId: user.id, walletType, initialBalance: BALANCE, apiKey: encryptApiKey('key'), apiSecret: encryptApiKey('secret') });
    await getTestDatabase().insert(autoTradingConfig).values({
      id: 'config', userId: user.id, walletId: wallet.id, isEnabled: true, enabledSetupTypes: '[]',
      maxPositionSize: '100', positionSizePercent: '10', leverage: 1, tpCalculationMode: 'default',
      useTrendFilter: false, useAdxFilter: false, useChoppinessFilter: false, useVwapFilter: false,
      useStochasticFilter: false, useStochasticRecoveryFilter: false, useMomentumTimingFilter: false,
      useDirectionFilter: false, useBtcCorrelationFilter: false, useMarketRegimeFilter: false, useMtfFilter: false,
      useObvCheckShort: false, pyramidingEnabled: true, ...overrides,
    });
  };

  const config = async () => (await getTestDatabase().select().from(autoTradingConfig))[0]!;

  const openQuantity = async (): Promise<number> => {
    const [row] = await getTestDatabase().select().from(tradeExecutions)
      .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, 'open')));
    return parseFloat(row?.quantity ?? '0');
  };

  const buyAt = async ({ price, stopLoss = price * 0.98 }: Buy): Promise<void> => {
    setups += 1;
    const held = await openQuantity();
    exchange.moveMarketTo(price);
    const watcher = {
      walletId: wallet.id, userId: wallet.userId, symbol: SYMBOL, interval: '1h', marketType: 'FUTURES',
      enabledStrategies: [], isManual: false, lastProcessedTime: 0,
    } as unknown as ActiveWatcher;
    const setup = {
      type: `setup-${setups}`, direction: 'LONG', entryPrice: price, stopLoss, takeProfit: price * 1.5, confidence: 80, riskRewardRatio: 3,
    } as TradingSetup;
    const executor = new OrderExecutor({
      getBtcKlines: async () => [], getHtfKlines: async () => [], getCachedFundingRate: async () => null,
      getCachedConfig: config, getWatcherStatus: () => ({ active: true, watchers: 0 }),
    });
    await executor.executeSetupSafe({
      watcher,
      setup,
      cycleKlines: [],
      logBuffer: new WatcherLogBuffer('watcher', SYMBOL, '1h', 'FUTURES'),
    });
    const bought = Number((await openQuantity() - held).toFixed(QUANTITY_DECIMALS));
    if (bought > 0) entries = [...entries, bought];
  };

  const buyAtEach = async (...prices: number[]): Promise<void> => {
    for (const price of prices) await buyAt({ price });
  };

  const openPosition = async () => {
    const rows = await getTestDatabase().select().from(tradeExecutions)
      .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, 'open')));
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };

  const updatePosition = async (values: Partial<typeof tradeExecutions.$inferInsert>): Promise<void> => {
    const { id } = await openPosition();
    await getTestDatabase().update(tradeExecutions).set(values).where(eq(tradeExecutions.id, id));
  };

  const partiallyCloseTo = async (quantity: number): Promise<void> => {
    await updatePosition({ quantity: String(quantity) });
  };

  const addByHand = async (quantity: number, price: number): Promise<void> => {
    const { id } = await openPosition();
    await binanceFuturesUserStreamService.mergeIntoExistingPosition({
      walletId: wallet.id,
      symbol: SYMBOL,
      executionId: id,
      addedQuantity: quantity,
      addedPrice: price,
    });
  };

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockImplementation(async () => exchange.marketPrice());
    setups = 0;
    entries = [];
  });

  it('are each scaled from the first one and stop at the maximum', async () => {
    await openWallet('paper', { maxPyramidEntries: 4 });

    await buyAtEach(100, 102, 104, 106, 108);

    expect(entries).toEqual([FIRST_QUANTITY, 80, 64, 51.2]);
    expect(await openPosition()).toMatchObject({ entryCount: 4, firstEntryQuantity: '100.00000000', lastEntryPrice: '106.00000000' });
    expect(parseFloat((await openPosition()).quantity)).toBeCloseTo(295.2);
  });

  it('each take their slot when they are sent to the exchange', async () => {
    await openWallet('live', { maxPyramidEntries: 3 });

    await buyAtEach(100, 102, 104, 106);

    expect(exchange.filledEntries()).toEqual([FIRST_QUANTITY, 80, 64]);
    expect(exchange.entryRequests()).toBe(3);
    expect(await openPosition()).toMatchObject({
      quantity: '244.00000000', entryCount: 3, firstEntryQuantity: '100.00000000', lastEntryPrice: '104.00000000',
    });
  });

  it.each([
    ['is already stored as closed', { status: 'closed', closedAt: new Date() }, 1],
    ['closed on the exchange and is still stored as open', {}, 2],
  ] as const)('keep an add as its own trade, with its stop, when the first one %s', async (_, change, openTrades) => {
    await openWallet('live');
    await buyAtEach(100);
    const first = await openPosition();
    exchange.whileTheEntryIsSent(async () => {
      exchange.holdPosition(SYMBOL, 0, 0);
      if ('status' in change) await updatePosition(change);
    });

    await buyAtEach(102);

    const open = await getTestDatabase().select().from(tradeExecutions)
      .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, 'open')));
    expect(open).toHaveLength(openTrades);
    const add = open.find(({ id }) => id !== first.id);
    expect(add).toMatchObject({ quantity: '80.00000000', entryPrice: '102.00000000' });
    expect(add?.stopLossAlgoId ?? add?.stopLossOrderId).toBeTruthy();
  });

  it('are opened once when two signals of the symbol are decided at the same time', async () => {
    await openWallet('paper', { pyramidingEnabled: false });

    await Promise.all([buyAt({ price: 100 }), buyAt({ price: 100 })]);

    expect((await openPosition()).quantity).toBe('100.00000000');
  });

  it.each([
    ['static', 1, 100, 80],
    ['static', 5, 100, 80],
    ['static', 10, 100, 80],
    ['static', 20, 100, 80],
    ['fibonacci', 1, 100, 80],
    ['fibonacci', 10, 100, 25.29],
  ] as const)('in %s mode send the same quantity on a live wallet as on paper at %sx', async (pyramidingMode, leverage, first, add) => {
    for (const walletType of ['live', 'paper'] as const) {
      await cleanupTables();
      entries = [];
      await openWallet(walletType, { pyramidingMode, leverage, leverageAwarePyramid: true });

      await buyAt({ price: 100, stopLoss: 95 });
      await buyAt({ price: 105, stopLoss: 95 });

      expect(entries).toEqual([first, add]);
    }

    expect(exchange.filledEntries()).toEqual([first, add]);
  });

  it.each([
    ['the exposure cap', {}, 395, [100, 4.901]],
    ['the entry limit', { maxPyramidEntries: 2 }, 0, [100, 80]],
    ['the wallet balance', { maxGlobalExposurePercent: '10.5' }, 0, [100]],
  ] as const)('stop at %s at 10x', async (_, overrides, addedByHand, sent) => {
    await openWallet('live', { leverage: 10, ...overrides });
    await buyAtEach(100);
    if (addedByHand > 0) {
      exchange.holdPosition(SYMBOL, FIRST_QUANTITY + addedByHand, 100);
      await addByHand(addedByHand, 100);
    }

    await buyAtEach(102, 104);

    expect(exchange.filledEntries()).toEqual(sent);
  });

  it('keep the minimum distance from the last one, not from the average', async () => {
    await openWallet('paper', { pyramidMinDistance: '0.03' });

    await buyAtEach(100, 104, 106);
    expect(entries).toEqual([FIRST_QUANTITY, 80]);

    await buyAtEach(108);
    expect(entries).toEqual([FIRST_QUANTITY, 80, 64]);
  });

  it.each([
    ['still above the first size', 150, 64],
    ['below the first size', 50, 32],
  ])('keep their count after a partial close to a position %s', async (_, remaining, nextAdd) => {
    await openWallet('paper');
    await buyAtEach(100, 102);

    await partiallyCloseTo(remaining);
    await buyAtEach(104);

    expect(entries).toEqual([FIRST_QUANTITY, 80, nextAdd]);
    expect((await openPosition()).entryCount).toBe(3);
  });

  it('start again from the first one after the position closes', async () => {
    await openWallet('paper', { maxPyramidEntries: 2 });
    await buyAtEach(100, 102);
    await updatePosition({ status: 'closed', closedAt: new Date() });

    await buyAtEach(100, 102, 104);

    expect(entries).toEqual([FIRST_QUANTITY, 80, FIRST_QUANTITY, 80]);
  });

  it('are neither counted nor resized by an add made by hand', async () => {
    await openWallet('paper', { maxPyramidEntries: 3 });
    await buyAtEach(100);

    await addByHand(50, 101);
    expect(await openPosition()).toMatchObject({ quantity: '150.00000000', entryCount: 1, firstEntryQuantity: '100.00000000', lastEntryPrice: '100.00000000' });
    await buyAtEach(103, 105, 107);

    expect(entries).toEqual([FIRST_QUANTITY, 80, 64]);
  });

  it('are cut to the exposure an add made by hand leaves', async () => {
    await openWallet('paper');
    await buyAtEach(100);
    await addByHand(390, 100);

    await buyAtEach(102);

    expect(entries).toEqual([FIRST_QUANTITY, 9.803]);
  });

  it('take a position opened before the count was kept as one entry of its current size', async () => {
    await openWallet('paper');
    await buyAtEach(100);
    await updatePosition({ entryCount: null, firstEntryQuantity: null, lastEntryPrice: null });

    await buyAtEach(102, 104);

    expect(entries).toEqual([FIRST_QUANTITY, 80, 64]);
    expect(await openPosition()).toMatchObject({ entryCount: 3, firstEntryQuantity: '100.00000000' });
  });

  it('are not counted, and leave their Fibonacci level free, when the exchange refuses the order', async () => {
    await openWallet('live', { pyramidingMode: 'fibonacci' });
    await getTestDatabase().insert(tradeExecutions).values({
      id: 'position', userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', status: 'open', setupType: 'first',
      marketType: 'FUTURES', entryPrice: '100', quantity: '100', openedAt: new Date(),
      entryCount: 1, firstEntryQuantity: '100', lastEntryPrice: '100',
    });
    exchange.holdPosition(SYMBOL, FIRST_QUANTITY, 100);
    exchange.refuseEntries(REFUSAL);

    await buyAt({ price: 105, stopLoss: 95 });
    await buyAt({ price: 105, stopLoss: 95 });

    expect(exchange.entryRequests()).toBe(2);
    expect(await openPosition()).toMatchObject({
      quantity: '100.00000000', entryCount: 1, lastEntryPrice: '100.00000000', usedFibonacciLevels: null,
    });

    exchange.acceptEntries();
    await buyAt({ price: 105, stopLoss: 95 });

    expect(exchange.filledEntries()).toEqual([80]);
    expect(await openPosition()).toMatchObject({ quantity: '180.00000000', entryCount: 2, usedFibonacciLevels: '1' });
  });

  it('use each Fibonacci level once', async () => {
    await openWallet('paper', { pyramidingMode: 'fibonacci' });
    await buyAt({ price: 100, stopLoss: 95 });
    await buyAt({ price: 105, stopLoss: 95 });

    await buyAt({ price: 110, stopLoss: 95 });
    expect(entries).toEqual([FIRST_QUANTITY, 80]);
    await buyAt({ price: 112, stopLoss: 95 });

    expect(entries).toEqual([FIRST_QUANTITY, 80, 64]);
    expect((await openPosition()).usedFibonacciLevels).toBe('1,1.272');
  });
});
