import type { AppNotificationPayload } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const TARGET = 120;
const MOVED_TARGET = 125;
const EXCHANGE_REJECTION = 'Order would immediately trigger.';
const EXCHANGE_UNREACHABLE = 'Network timeout';

const exchange = createFakeFuturesExchange();
const notifications = vi.hoisted(() => [] as Array<{ walletId: string; notification: AppNotificationPayload }>);

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({
    emitNotification: (walletId: string, notification: AppNotificationPayload) => {
      notifications.push({ walletId, notification });
    },
  }),
}));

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

const openLivePositionWithExchangeTarget = async () => {
  const previousTarget = exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: String(TARGET), quantity: QUANTITY, reduceOnly: true });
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
    takeProfit: String(TARGET),
    takeProfitAlgoId: previousTarget.algoId,
  });
  return { caller: createAuthenticatedCaller(user, session), execution, previousTarget };
};

const readExecution = async (id: string) => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)).limit(1);
  if (!stored) throw new Error(`Execution ${id} not found`);
  return stored;
};

const openTargets = () =>
  exchange.openAlgoOrders('TAKE_PROFIT_MARKET').map((order) => ({ algoId: order.algoId, triggerPrice: order.triggerPrice }));

describe('take profit edit against the target that lives on the exchange', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    notifications.length = 0;
  });

  it('never leaves the position without a target on the exchange while it is moved', async () => {
    const { caller, execution } = await openLivePositionWithExchangeTarget();

    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, takeProfit: MOVED_TARGET });

    const targetCounts = exchange.openCountAfterEachRequest('TAKE_PROFIT_MARKET');
    const stored = await readExecution(execution.id);
    expect(targetCounts.length).toBeGreaterThan(0);
    expect(Math.min(...targetCounts)).toBeGreaterThanOrEqual(1);
    expect(openTargets().map(({ triggerPrice }) => triggerPrice)).toEqual([String(MOVED_TARGET)]);
    expect(stored.takeProfitAlgoId).toBe(openTargets()[0]?.algoId);
    expect(parseFloat(stored.takeProfit ?? '0')).toBe(MOVED_TARGET);
  });

  it('fails the edit and keeps the previous target on the exchange and in the row when the new target is rejected', async () => {
    const { caller, execution, previousTarget } = await openLivePositionWithExchangeTarget();
    exchange.rejectNewOrders(new Error(EXCHANGE_REJECTION));

    await expect(caller.trading.updateTradeExecutionSLTP({ id: execution.id, takeProfit: MOVED_TARGET })).rejects.toThrow(EXCHANGE_REJECTION);

    const stored = await readExecution(execution.id);
    expect(openTargets()).toEqual([{ algoId: previousTarget.algoId, triggerPrice: String(TARGET) }]);
    expect(stored.takeProfitAlgoId).toBe(previousTarget.algoId);
    expect(parseFloat(stored.takeProfit ?? '0')).toBe(TARGET);
  });

  it('stores the new target when the old one cannot be cancelled', async () => {
    const { caller, execution, previousTarget } = await openLivePositionWithExchangeTarget();
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));

    await caller.trading.updateTradeExecutionSLTP({ id: execution.id, takeProfit: MOVED_TARGET });

    const stored = await readExecution(execution.id);
    const newTarget = openTargets().find(({ algoId }) => algoId !== previousTarget.algoId);
    expect(openTargets()).toHaveLength(2);
    expect(newTarget?.triggerPrice).toBe(String(MOVED_TARGET));
    expect(stored.takeProfitAlgoId).toBe(newTarget?.algoId);
    expect(parseFloat(stored.takeProfit ?? '0')).toBe(MOVED_TARGET);
    expect(notifications).toEqual([{
      walletId: execution.walletId,
      notification: {
        type: 'error',
        title: 'Old take profit still on the exchange',
        message: `BTCUSDT: the new take profit is in place, but the old order at ${TARGET} (id ${previousTarget.algoId}) could not be cancelled. The app will try again 3 times over the next few minutes.`,
        translation: { key: 'oldTargetStillOpen', params: { symbol: SYMBOL, orderId: previousTarget.algoId, price: String(TARGET) } },
      },
    }]);
  });
});
