import type { Kline } from '@marketmind/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import { positionMonitorService } from '../../services/position-monitor';
import { pyramidingService } from '../../services/pyramiding/pyramiding';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createTestUser, createTestWallet } from '../helpers/test-fixtures';

const ENTRY_PRICE = 100;
const STOP_LOSS = 95;
const ADD_PRICE = 106;
const FIRST_QUANTITY = 1;
const WALLET_BALANCE = 100_000;
const MIN_QUANTITY = 0.1;

const KLINES: Kline[] = Array.from({ length: 50 }, (_, index) => ({
  openTime: index * 60_000, closeTime: index * 60_000 + 59_999,
  open: '100', high: '101', low: '99', close: '100', volume: '10',
  quoteVolume: '1000', trades: 1, takerBuyBaseVolume: '5', takerBuyQuoteVolume: '500',
}));

type ConfigOverrides = Partial<typeof autoTradingConfig.$inferInsert>;

describe('the size of an automatic add', () => {
  let userId: string;
  let walletId: string;

  const configure = (overrides: ConfigOverrides = {}) =>
    getTestDatabase().insert(autoTradingConfig).values({
      id: 'config', userId, walletId, isEnabled: true, enabledSetupTypes: '[]',
      maxPositionSize: '100', positionSizePercent: '10', pyramidingEnabled: true,
      pyramidUseAdx: false, pyramidUseAtr: false, ...overrides,
    });

  const openPosition = (id = 'first', openedAt = new Date(0), quantity = FIRST_QUANTITY) =>
    getTestDatabase().insert(tradeExecutions).values({
      id, userId, walletId, symbol: 'ETHUSDT', side: 'LONG', status: 'open', setupType: 'test', marketType: 'FUTURES',
      entryPrice: String(ENTRY_PRICE), stopLoss: String(STOP_LOSS), quantity: String(quantity), openedAt,
    });

  const target = async () => {
    const [config] = await getTestDatabase().select().from(autoTradingConfig);
    return { userId, walletId, symbol: 'ETHUSDT', direction: 'LONG' as const, config: config! };
  };
  const evaluated = async () =>
    pyramidingService.evaluatePyramidByMode({ ...(await target()), currentPrice: ADD_PRICE, klines: KLINES, stopLoss: STOP_LOSS });
  const sized = async (walletBalance = WALLET_BALANCE, activeWatchersCount?: number, entryPrice = ADD_PRICE) =>
    pyramidingService.calculateDynamicPositionSize({ ...(await target()), walletBalance, entryPrice, activeWatchersCount, marketType: 'FUTURES' });

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    vi.spyOn(positionMonitorService, 'getCurrentPrice').mockResolvedValue(ADD_PRICE);
    vi.spyOn(getMinNotionalFilterService(), 'validateQuantityAgainstMinQty').mockImplementation(async (_symbol, quantity) => ({
      isValid: quantity >= MIN_QUANTITY, minQty: MIN_QUANTITY, minValue: 5,
      ...(quantity >= MIN_QUANTITY ? {} : { reason: 'below the exchange minimum' }),
    }));
    const { user } = await createTestUser();
    userId = user.id;
    walletId = (await createTestWallet({ userId })).id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [{}, undefined, 100],
    [{ pyramidScaleFactor: '0.30', leverage: 10, pyramidingMode: 'dynamic' as const }, undefined, 100],
    [{ pyramidScaleFactor: '0.30', leverage: 10, pyramidingMode: 'fibonacci' as const }, undefined, 100],
    [{ positionSizePercent: '25' }, undefined, 250],
    [{ positionSizePercent: '50' }, 4, 500],
  ])('leaves the first entry alone with %o and %s watchers', async (overrides, watchers, quantity) => {
    await configure(overrides);

    expect((await sized(WALLET_BALANCE, watchers, ENTRY_PRICE)).quantity).toBe(quantity);
  });

  it.each([
    ['static', '0.80', 1, true, 0.8],
    ['static', '0.80', 10, true, 0.8],
    ['static', '0.50', 1, true, 0.5],
    ['dynamic', '0.80', 1, true, 0.8],
    ['dynamic', '0.80', 5, true, 0.35777],
    ['dynamic', '0.80', 10, true, 0.25298],
    ['dynamic', '0.50', 10, false, 0.5],
    ['fibonacci', '0.80', 1, true, 0.8],
    ['fibonacci', '0.80', 10, true, 0.25298],
    ['fibonacci', '0.80', 20, true, 0.17888],
    ['fibonacci', '0.50', 10, false, 0.5],
  ] as const)('follows the %s mode, scale %s, leverage %sx, leverage-aware %s', async (mode, scale, leverage, leverageAware, quantity) => {
    await configure({ pyramidingMode: mode, pyramidScaleFactor: scale, leverage, leverageAwarePyramid: leverageAware });
    await openPosition();

    const evaluation = await evaluated();
    const size = await sized();

    expect(evaluation).toMatchObject({ canPyramid: true, suggestedSize: quantity });
    expect(size.quantity).toBe(quantity);
  });

  it('scales the oldest entry when more than one row is open', async () => {
    await configure({ pyramidScaleFactor: '0.50' });
    await openPosition('later', new Date(1000), 5);
    await openPosition('first', new Date(0), 1);

    expect((await sized()).quantity).toBe(0.25);
  });

  it('is cut to the exposure the wallet has left', async () => {
    await configure({ pyramidScaleFactor: '1.00', maxConcurrentPositions: 1, positionSizePercent: '100' });
    await openPosition();

    const { quantity } = await sized(153, 1);

    expect(quantity).toBe(0.5);
  });

  it('is refused when the scaled size is below the exchange minimum', async () => {
    await configure({ pyramidingMode: 'fibonacci', leverage: 125, pyramidScaleFactor: '0.10' });
    await openPosition('first', new Date(0), 0.5);

    expect(await sized()).toMatchObject({ quantity: 0, reason: 'below the exchange minimum' });
  });

  it('waits for the profit the wallet asks for', async () => {
    await configure({ pyramidProfitThreshold: '0.08' });
    await openPosition();

    expect((await sized()).quantity).toBe(0);
  });
});
