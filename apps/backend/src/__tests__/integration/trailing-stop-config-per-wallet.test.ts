import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_MS } from '../../constants';
import { klines, priceCache, symbolTrailingStopOverrides, tradeExecutions, type NewSymbolTrailingStopOverride } from '../../db/schema';
import { trailingStopService } from '../../services/trailing-stop/trailing-stop-service';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const INITIAL_STOP = 95;
const TAKE_PROFIT = '120';
const MARK_PRICE = 119;
const SPOT_PRICE_SHORT_OF_THE_ACTIVATION = 101;
const TICK_SIZE = 0.001;
const KLINE_INTERVAL = '30m';
const KLINE_INTERVAL_MS = 30 * TIME_MS.MINUTE;
const SEEDED_KLINES = 40;
const KLINE_HALF_RANGE = 0.1;
const POSITION_AGE_MS = 10 * TIME_MS.HOUR;
const RATIO_ALREADY_CROSSED = '1.1';
const RATIO_NOT_CROSSED = '1.5';
const NARROW_DISTANCE = '0.1';
const WIDE_DISTANCE = '0.6';

type WalletType = 'live' | 'paper';
type SymbolConfig = Partial<Omit<NewSymbolTrailingStopOverride, 'walletId' | 'symbol'>>;

interface PositionOptions {
  walletType: WalletType;
  symbolConfig: SymbolConfig;
  marketType?: 'FUTURES' | 'SPOT';
}

const TRAILS_NOW: SymbolConfig = { trailingActivationModeLong: 'manual', manualTrailingActivatedLong: true };
const WAITS_FOR_A_HIGHER_PRICE: SymbolConfig = { trailingActivationModeLong: 'manual', trailingActivationPercentLong: RATIO_NOT_CROSSED };
const WAITS_FOR_A_PRICE_ALREADY_CROSSED: SymbolConfig = { trailingActivationModeLong: 'manual', trailingActivationPercentLong: RATIO_ALREADY_CROSSED };

const exchange = createFakeFuturesExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: TICK_SIZE }]]),
  }),
}));

const openPosition = async ({ walletType, symbolConfig, marketType = 'FUTURES' }: PositionOptions) => {
  const { user } = await createAuthenticatedUser();
  const credentials = walletType === 'live' ? { apiKey: 'live-key', apiSecret: 'live-secret' } : {};
  const wallet = await createTestWallet({ userId: user.id, walletType, marketType, ...credentials });
  await getTestDatabase().insert(symbolTrailingStopOverrides).values({
    walletId: wallet.id,
    symbol: SYMBOL,
    useIndividualConfig: true,
    trailingStopEnabled: true,
    ...symbolConfig,
  });
  const exchangeStop = walletType === 'live'
    ? exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: String(INITIAL_STOP), quantity: QUANTITY, reduceOnly: true })
    : null;
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: QUANTITY,
    stopLoss: String(INITIAL_STOP),
    takeProfit: TAKE_PROFIT,
    marketType,
    ...(exchangeStop ? { stopLossAlgoId: exchangeStop.algoId } : {}),
  });
  await getTestDatabase()
    .update(tradeExecutions)
    .set({ openedAt: new Date(Date.now() - POSITION_AGE_MS) })
    .where(eq(tradeExecutions.id, execution.id));
  return { executionId: execution.id, walletId: wallet.id, exchangeStopId: exchangeStop?.algoId ?? null };
};

const seedMarketAt = async (price: number, marketType: 'FUTURES' | 'SPOT' = 'FUTURES'): Promise<void> => {
  const now = Date.now();
  const db = getTestDatabase();
  await db.insert(klines).values(
    Array.from({ length: SEEDED_KLINES }, (_, index) => {
      const openTime = now - (SEEDED_KLINES - index) * KLINE_INTERVAL_MS;
      return {
        symbol: SYMBOL,
        interval: KLINE_INTERVAL,
        marketType,
        openTime: new Date(openTime),
        closeTime: new Date(openTime + KLINE_INTERVAL_MS - 1),
        open: String(price),
        high: String(price + KLINE_HALF_RANGE),
        low: String(price - KLINE_HALF_RANGE),
        close: String(price),
        volume: '1000',
      };
    }),
  );
  const priceRow = marketType === 'FUTURES' ? `${SYMBOL}_FUTURES` : SYMBOL;
  await db.insert(priceCache).values({ symbol: priceRow, price: String(price), timestamp: new Date(now) });
};

const storedStopOf = async (executionId: string): Promise<number> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored?.stopLoss) throw new Error(`Execution ${executionId} has no stored stop`);
  return parseFloat(stored.stopLoss);
};

const activatedFlagOf = async (walletId: string): Promise<boolean | null> => {
  const [stored] = await getTestDatabase().select().from(symbolTrailingStopOverrides).where(eq(symbolTrailingStopOverrides.walletId, walletId)).limit(1);
  if (!stored) throw new Error(`Wallet ${walletId} has no symbol config`);
  return stored.manualTrailingActivatedLong;
};

const stopOnTheExchange = (algoId: string | null): string | undefined =>
  exchange.openAlgoOrders('STOP_MARKET').find((order) => order.algoId === algoId)?.triggerPrice;

const startFromAnEmptyMarket = async (): Promise<void> => {
  await cleanupTables();
  exchange.reset();
};

const stopReachedAlone = async (options: PositionOptions): Promise<number> => {
  await startFromAnEmptyMarket();
  const { executionId } = await openPosition(options);
  await seedMarketAt(MARK_PRICE);
  await trailingStopService.updateTrailingStops();
  const stop = await storedStopOf(executionId);
  await startFromAnEmptyMarket();
  return stop;
};

describe('two wallets holding the same symbol on a trailing pass', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(startFromAnEmptyMarket);

  it.each<{ first: WalletType; second: WalletType }>([
    { first: 'paper', second: 'live' },
    { first: 'live', second: 'paper' },
    { first: 'live', second: 'live' },
  ])('keeps the $second stop still while the $first wallet, opened first, trails', async ({ first, second }) => {
    const trailing = await openPosition({ walletType: first, symbolConfig: TRAILS_NOW });
    const waiting = await openPosition({ walletType: second, symbolConfig: WAITS_FOR_A_HIGHER_PRICE });
    await seedMarketAt(MARK_PRICE);

    const updates = await trailingStopService.updateTrailingStops();

    expect(updates.map((update) => update.executionId)).toEqual([trailing.executionId]);
    expect(await storedStopOf(trailing.executionId)).toBeGreaterThan(INITIAL_STOP);
    expect(await storedStopOf(waiting.executionId)).toBe(INITIAL_STOP);
    expect(stopOnTheExchange(waiting.exchangeStopId)).toBe(second === 'live' ? String(INITIAL_STOP) : undefined);
  });

  it.each<{ first: WalletType; second: WalletType }>([
    { first: 'paper', second: 'live' },
    { first: 'live', second: 'paper' },
    { first: 'live', second: 'live' },
  ])('trails the $second position while the $first wallet, opened first, waits', async ({ first, second }) => {
    const waiting = await openPosition({ walletType: first, symbolConfig: WAITS_FOR_A_HIGHER_PRICE });
    const trailing = await openPosition({ walletType: second, symbolConfig: TRAILS_NOW });
    await seedMarketAt(MARK_PRICE);

    const updates = await trailingStopService.updateTrailingStops();

    expect(updates.map((update) => update.executionId)).toEqual([trailing.executionId]);
    expect(await storedStopOf(trailing.executionId)).toBeGreaterThan(INITIAL_STOP);
    expect(await storedStopOf(waiting.executionId)).toBe(INITIAL_STOP);
    expect(stopOnTheExchange(waiting.exchangeStopId)).toBe(first === 'live' ? String(INITIAL_STOP) : undefined);
  });

  it('gives each live wallet the stop its own distance gives it alone', async () => {
    const narrow: PositionOptions = { walletType: 'live', symbolConfig: { ...TRAILS_NOW, useAdaptiveTrailing: false, trailingDistancePercentLong: NARROW_DISTANCE } };
    const wide: PositionOptions = { walletType: 'live', symbolConfig: { ...TRAILS_NOW, useAdaptiveTrailing: false, trailingDistancePercentLong: WIDE_DISTANCE, trailingStopOffsetPercent: '0.05' } };
    const narrowAlone = await stopReachedAlone(narrow);
    const wideAlone = await stopReachedAlone(wide);
    const narrowPosition = await openPosition(narrow);
    const widePosition = await openPosition(wide);
    await seedMarketAt(MARK_PRICE);

    await trailingStopService.updateTrailingStops();

    expect(narrowAlone).not.toBe(wideAlone);
    expect(await storedStopOf(narrowPosition.executionId)).toBe(narrowAlone);
    expect(await storedStopOf(widePosition.executionId)).toBe(wideAlone);
  });

  it('marks trailing as started only on the wallet whose own price was crossed', async () => {
    const waiting = await openPosition({ walletType: 'live', symbolConfig: WAITS_FOR_A_HIGHER_PRICE });
    const crossed = await openPosition({ walletType: 'live', symbolConfig: WAITS_FOR_A_PRICE_ALREADY_CROSSED });
    await seedMarketAt(MARK_PRICE);

    await trailingStopService.updateTrailingStops();

    expect(await activatedFlagOf(crossed.walletId)).toBe(true);
    expect(await activatedFlagOf(waiting.walletId)).toBe(false);
  });

  it('reads the spot price for the spot wallet and the futures price for the futures wallet', async () => {
    const futures = await openPosition({ walletType: 'paper', symbolConfig: {} });
    const spot = await openPosition({ walletType: 'paper', symbolConfig: {}, marketType: 'SPOT' });
    await seedMarketAt(MARK_PRICE);
    await seedMarketAt(SPOT_PRICE_SHORT_OF_THE_ACTIVATION, 'SPOT');

    const updates = await trailingStopService.updateTrailingStops();

    expect(updates.map((update) => update.executionId)).toEqual([futures.executionId]);
    expect(await storedStopOf(spot.executionId)).toBe(INITIAL_STOP);
  });
});
