import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { env } from '../../env';
import { applyStopLossUpdate } from '../../services/trailing-stop-apply';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const INITIAL_STOP = 95;
const TRAILED_STOP = 108.625;

const exchange = createFakeFuturesExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

const setLiveTradingEnabled = (enabled: boolean): void => {
  (env as Record<string, unknown>)['ENABLE_LIVE_TRADING'] = enabled;
};

const placeExchangeStop = (triggerPrice: number) =>
  exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: String(triggerPrice), quantity: QUANTITY, reduceOnly: true });

const openLivePosition = async (linkedStop: { stopLossAlgoId?: string; stopLossOrderId?: string } = {}) => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', apiKey: 'live-key', apiSecret: 'live-secret' });
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: QUANTITY,
    status: 'open',
    marketType: 'FUTURES',
    ...(linkedStop.stopLossAlgoId || linkedStop.stopLossOrderId ? { stopLoss: String(INITIAL_STOP), ...linkedStop } : {}),
  });
  return { caller: createAuthenticatedCaller(user, session), execution };
};

const readExecution = async (id: string) => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)).limit(1);
  if (!stored) throw new Error(`Execution ${id} not found`);
  return stored;
};

const storedStop = (stored: { stopLoss: string | null }): number | null =>
  stored.stopLoss === null ? null : parseFloat(stored.stopLoss);

describe('trailing stop against the stop that lives on the exchange', () => {
  beforeAll(async () => {
    await setupTestDatabase();
    setLiveTradingEnabled(true);
  });

  afterAll(async () => {
    setLiveTradingEnabled(false);
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
  });

  it('moves the exchange stop of a live position whose stop was set from the chart', async () => {
    const { caller, execution } = await openLivePosition();
    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: INITIAL_STOP });

    await applyStopLossUpdate(await readExecution(execution.id), TRAILED_STOP, INITIAL_STOP);

    const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchangeStops.map((order) => order.triggerPrice)).toEqual([String(TRAILED_STOP)]);
    expect(storedStop(stored)).toBe(TRAILED_STOP);
    expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
  });

  it('moves the exchange stop of a live position whose row carries the algo id without the algo order kind', async () => {
    const previousStop = placeExchangeStop(INITIAL_STOP);
    const { execution } = await openLivePosition({ stopLossAlgoId: previousStop.algoId });
    expect(execution.stopLossIsAlgo).toBe(false);

    await applyStopLossUpdate(execution, TRAILED_STOP, INITIAL_STOP);

    const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchangeStops.map((order) => order.triggerPrice)).toEqual([String(TRAILED_STOP)]);
    expect(storedStop(stored)).toBe(TRAILED_STOP);
    expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
    expect(stored.stopLossIsAlgo).toBe(true);
  });

  it('replaces a stored regular stop order by an algo stop and records the new kind', async () => {
    const { execution } = await openLivePosition({ stopLossOrderId: exchange.placeRegularOrder() });

    await applyStopLossUpdate(execution, TRAILED_STOP, INITIAL_STOP);

    const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchange.openRegularOrderIds()).toEqual([]);
    expect(exchangeStops.map((order) => order.triggerPrice)).toEqual([String(TRAILED_STOP)]);
    expect(storedStop(stored)).toBe(TRAILED_STOP);
    expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
    expect(stored.stopLossOrderId).toBeNull();
    expect(stored.stopLossIsAlgo).toBe(true);
  });
});
