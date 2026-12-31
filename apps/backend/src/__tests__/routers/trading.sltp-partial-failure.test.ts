import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrderParams } from '../../exchange';
import { logger } from '../../logging/logger';
import { appRouter } from '../../trpc/router';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { createAuthenticatedContext } from '../helpers/test-context';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const STOP = 95;
const MOVED_STOP = 97;
const TARGET = 120;
const MOVED_TARGET = 125;
const TARGET_REJECTION = 'Target would immediately trigger.';
const EXCHANGE_REJECTION = 'Order would immediately trigger.';

type ProtectionType = Extract<FuturesAlgoOrderParams['type'], 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'>;

const exchange = createFakeFuturesExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

const placeOnExchange = (type: ProtectionType, triggerPrice: number) =>
  exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice: String(triggerPrice), quantity: QUANTITY, reduceOnly: true });

const openOrders = (type: ProtectionType) =>
  exchange.openAlgoOrders(type).map((order) => ({ algoId: order.algoId, triggerPrice: order.triggerPrice }));

const openLivePositionWithStopAndTarget = async () => {
  const previousStop = placeOnExchange('STOP_MARKET', STOP);
  const previousTarget = placeOnExchange('TAKE_PROFIT_MARKET', TARGET);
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
    stopLoss: String(STOP),
    stopLossAlgoId: previousStop.algoId,
    takeProfit: String(TARGET),
    takeProfitAlgoId: previousTarget.algoId,
  });
  const moveTo = (levels: { stopLoss: number; takeProfit: number }) => createAuthenticatedCaller(user, session).trading.updateTradeExecutionSLTP({ id: execution.id, ...levels });
  const moveBoth = () => moveTo({ stopLoss: MOVED_STOP, takeProfit: MOVED_TARGET });
  return { user, session, execution, previousStop, previousTarget, moveTo, moveBoth };
};

const readExecution = async (id: string) => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)).limit(1);
  if (!stored) throw new Error(`Execution ${id} not found`);
  return stored;
};

describe('trading.updateTradeExecutionSLTP moving the stop and the target in one call', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
  });

  it('moves both on the exchange and records both on the row', async () => {
    const { execution, moveBoth } = await openLivePositionWithStopAndTarget();

    await moveBoth();

    const stops = openOrders('STOP_MARKET');
    const targets = openOrders('TAKE_PROFIT_MARKET');
    const stored = await readExecution(execution.id);
    expect(stops.map(({ triggerPrice }) => triggerPrice)).toEqual([String(MOVED_STOP)]);
    expect(targets.map(({ triggerPrice }) => triggerPrice)).toEqual([String(MOVED_TARGET)]);
    expect(stored.stopLossAlgoId).toBe(stops[0]?.algoId);
    expect(stored.takeProfitAlgoId).toBe(targets[0]?.algoId);
    expect(parseFloat(stored.stopLoss ?? '0')).toBe(MOVED_STOP);
    expect(parseFloat(stored.takeProfit ?? '0')).toBe(MOVED_TARGET);
  });

  it('stores and returns the prices the exchange has when the levels fall between two ticks', async () => {
    const { execution, moveTo } = await openLivePositionWithStopAndTarget();

    const result = await moveTo({ stopLoss: 97.12349, takeProfit: 125.45678 });

    const stored = await readExecution(execution.id);
    expect(openOrders('STOP_MARKET').map(({ triggerPrice }) => triggerPrice)).toEqual(['97.123']);
    expect(openOrders('TAKE_PROFIT_MARKET').map(({ triggerPrice }) => triggerPrice)).toEqual(['125.457']);
    expect([parseFloat(stored.stopLoss ?? '0'), parseFloat(stored.takeProfit ?? '0')]).toEqual([97.123, 125.457]);
    expect([result.stopLoss, result.takeProfit]).toEqual(['97.123', '125.457']);
  });

  it('records the moved stop on the row and reports the failure when only the target is rejected', async () => {
    const { execution, previousTarget, moveBoth } = await openLivePositionWithStopAndTarget();
    exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'TAKE_PROFIT_MARKET');

    await expect(moveBoth()).rejects.toThrow(EXCHANGE_REJECTION);

    const stops = openOrders('STOP_MARKET');
    const stored = await readExecution(execution.id);
    expect(stops.map(({ triggerPrice }) => triggerPrice)).toEqual([String(MOVED_STOP)]);
    expect(stored.stopLossAlgoId).toBe(stops[0]?.algoId);
    expect(parseFloat(stored.stopLoss ?? '0')).toBe(MOVED_STOP);
    expect(openOrders('TAKE_PROFIT_MARKET')).toEqual([{ algoId: previousTarget.algoId, triggerPrice: String(TARGET) }]);
    expect(stored.takeProfitAlgoId).toBe(previousTarget.algoId);
    expect(parseFloat(stored.takeProfit ?? '0')).toBe(TARGET);
  });

  it('records the moved target on the row and reports the failure when only the stop is rejected', async () => {
    const { execution, previousStop, moveBoth } = await openLivePositionWithStopAndTarget();
    exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), 'STOP_MARKET');

    await expect(moveBoth()).rejects.toThrow(EXCHANGE_REJECTION);

    const targets = openOrders('TAKE_PROFIT_MARKET');
    const stored = await readExecution(execution.id);
    expect(targets.map(({ triggerPrice }) => triggerPrice)).toEqual([String(MOVED_TARGET)]);
    expect(stored.takeProfitAlgoId).toBe(targets[0]?.algoId);
    expect(parseFloat(stored.takeProfit ?? '0')).toBe(MOVED_TARGET);
    expect(openOrders('STOP_MARKET')).toEqual([{ algoId: previousStop.algoId, triggerPrice: String(STOP) }]);
    expect(stored.stopLossAlgoId).toBe(previousStop.algoId);
    expect(parseFloat(stored.stopLoss ?? '0')).toBe(STOP);
  });

  it('writes nothing on the row and reports the failure when both are rejected', async () => {
    const { execution, previousStop, previousTarget, moveBoth } = await openLivePositionWithStopAndTarget();
    exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));

    await expect(moveBoth()).rejects.toThrow(EXCHANGE_REJECTION);

    const stored = await readExecution(execution.id);
    expect(openOrders('STOP_MARKET')).toEqual([{ algoId: previousStop.algoId, triggerPrice: String(STOP) }]);
    expect(openOrders('TAKE_PROFIT_MARKET')).toEqual([{ algoId: previousTarget.algoId, triggerPrice: String(TARGET) }]);
    expect(stored).toEqual(execution);
  });

  const answerToMovingBoth = async ({ user, session, execution }: Awaited<ReturnType<typeof openLivePositionWithStopAndTarget>>) => {
    const response = await fetchRequestHandler({
      endpoint: '/trpc',
      req: new Request('http://localhost/trpc/trading.updateTradeExecutionSLTP', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: execution.id, stopLoss: MOVED_STOP, takeProfit: MOVED_TARGET }),
      }),
      router: appRouter,
      createContext: () => createAuthenticatedContext(user, session),
    });
    const { error } = await response.json() as { error: { message: string; data: { protectionUpdate?: unknown } } };
    return { message: error.message, report: error.data.protectionUpdate };
  };

  it.each([
    ['stop', 'STOP_MARKET', { refused: [{ leg: 'stopLoss', reason: EXCHANGE_REJECTION }], changed: [{ leg: 'takeProfit', price: String(MOVED_TARGET) }] }],
    ['target', 'TAKE_PROFIT_MARKET', { refused: [{ leg: 'takeProfit', reason: EXCHANGE_REJECTION }], changed: [{ leg: 'stopLoss', price: String(MOVED_STOP) }] }],
  ] as const)('says that only the %s was refused, and the price of the other one', async (_leg, type, report) => {
    const position = await openLivePositionWithStopAndTarget();
    exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION), type);

    expect(await answerToMovingBoth(position)).toEqual({ message: EXCHANGE_REJECTION, report });
  });

  it('says why each one was refused, with the message it had, and logs both', async () => {
    const position = await openLivePositionWithStopAndTarget();
    const placeAlgoOrder = exchange.client.submitAlgoOrder.bind(exchange.client);
    vi.spyOn(exchange.client, 'submitAlgoOrder').mockImplementation(async (params) => {
      if (params.type === 'STOP_MARKET') throw new Error(EXCHANGE_REJECTION);
      if (params.type === 'TAKE_PROFIT_MARKET') throw new Error(TARGET_REJECTION);
      return placeAlgoOrder(params);
    });
    const logError = vi.spyOn(logger, 'error');

    expect(await answerToMovingBoth(position)).toEqual({
      message: EXCHANGE_REJECTION,
      report: {
        refused: [{ leg: 'stopLoss', reason: EXCHANGE_REJECTION }, { leg: 'takeProfit', reason: TARGET_REJECTION }],
        changed: [],
      },
    });
    expect(logError).toHaveBeenCalledWith(expect.objectContaining({ leg: 'stopLoss', error: EXCHANGE_REJECTION }), expect.any(String));
    expect(logError).toHaveBeenCalledWith(expect.objectContaining({ leg: 'takeProfit', error: TARGET_REJECTION }), expect.any(String));
    vi.restoreAllMocks();
  });
});
