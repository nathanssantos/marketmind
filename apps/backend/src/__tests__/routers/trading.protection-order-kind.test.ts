import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { env } from '../../env';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const STOP_LOSS = 95;
const EDITED_STOP_LOSS = 97;
const TAKE_PROFIT = 120;
const EDITED_TAKE_PROFIT = 125;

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

const openPosition = async (walletType: 'live' | 'paper', protection: { stopLossAlgoId?: string; takeProfitAlgoId?: string } = {}) => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = walletType === 'live'
    ? await createTestWallet({ userId: user.id, walletType: 'live', apiKey: 'live-key', apiSecret: 'live-secret' })
    : await createTestWallet({ userId: user.id, walletType: 'paper' });
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: QUANTITY,
    status: 'open',
    marketType: 'FUTURES',
    ...(protection.stopLossAlgoId ? { stopLoss: String(STOP_LOSS), stopLossAlgoId: protection.stopLossAlgoId } : {}),
    ...(protection.takeProfitAlgoId ? { takeProfit: String(TAKE_PROFIT), takeProfitAlgoId: protection.takeProfitAlgoId } : {}),
  });
  return { caller: createAuthenticatedCaller(user, session), execution };
};

const readExecution = async (id: string) => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)).limit(1);
  if (!stored) throw new Error(`Execution ${id} not found`);
  return stored;
};

describe('trading.updateTradeExecutionSLTP protection order kind', () => {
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

  it('records a stop loss set from the chart on an unprotected live position as an algo order', async () => {
    const { caller, execution } = await openPosition('live');

    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: STOP_LOSS });

    const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchangeStops).toHaveLength(1);
    expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
    expect(stored.stopLossIsAlgo).toBe(true);
    expect(stored.takeProfitIsAlgo).toBe(false);
  });

  it('records a take profit set from the chart on an unprotected live position as an algo order', async () => {
    const { caller, execution } = await openPosition('live');

    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, takeProfit: TAKE_PROFIT });

    const exchangeTakeProfits = exchange.openAlgoOrders('TAKE_PROFIT_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchangeTakeProfits).toHaveLength(1);
    expect(stored.takeProfitAlgoId).toBe(exchangeTakeProfits[0]?.algoId);
    expect(stored.takeProfitIsAlgo).toBe(true);
    expect(stored.stopLossIsAlgo).toBe(false);
  });

  it('gives the algo order kind back to a row that carries algo ids without it when both are edited', async () => {
    const previousStop = exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: String(STOP_LOSS), quantity: QUANTITY, reduceOnly: true });
    const previousTakeProfit = exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: String(TAKE_PROFIT), quantity: QUANTITY, reduceOnly: true });
    const { caller, execution } = await openPosition('live', { stopLossAlgoId: previousStop.algoId, takeProfitAlgoId: previousTakeProfit.algoId });

    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: EDITED_STOP_LOSS, takeProfit: EDITED_TAKE_PROFIT });

    const exchangeStops = exchange.openAlgoOrders('STOP_MARKET');
    const exchangeTakeProfits = exchange.openAlgoOrders('TAKE_PROFIT_MARKET');
    const stored = await readExecution(execution.id);
    expect(exchangeStops.map((order) => order.triggerPrice)).toEqual([String(EDITED_STOP_LOSS)]);
    expect(exchangeTakeProfits.map((order) => order.triggerPrice)).toEqual([String(EDITED_TAKE_PROFIT)]);
    expect(stored.stopLossAlgoId).toBe(exchangeStops[0]?.algoId);
    expect(stored.takeProfitAlgoId).toBe(exchangeTakeProfits[0]?.algoId);
    expect(stored.stopLossIsAlgo).toBe(true);
    expect(stored.takeProfitIsAlgo).toBe(true);
  });

  it('places nothing on the exchange and records no order kind for a paper position', async () => {
    const { caller, execution } = await openPosition('paper');

    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT });

    const stored = await readExecution(execution.id);
    expect(exchange.openAlgoOrders('STOP_MARKET')).toHaveLength(0);
    expect(exchange.openAlgoOrders('TAKE_PROFIT_MARKET')).toHaveLength(0);
    expect(stored.stopLossAlgoId).toBeNull();
    expect(stored.takeProfitAlgoId).toBeNull();
    expect(stored.stopLossIsAlgo).toBe(false);
    expect(stored.takeProfitIsAlgo).toBe(false);
    expect(parseFloat(stored.stopLoss ?? '0')).toBe(STOP_LOSS);
    expect(parseFloat(stored.takeProfit ?? '0')).toBe(TAKE_PROFIT);
  });
});
