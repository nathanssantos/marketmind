import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { generateEntityId } from '../../utils/id';
import { refusalOf } from '../../utils/trpc-errors';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', async (importOriginal) => {
  const ignoreEmission = (): void => {};
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      return typeof property === 'string' && property.startsWith('emit') ? ignoreEmission : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

const lockRequests = vi.hoisted(() => ({ onRequest: () => {} }));

vi.mock('../../services/executions/write-op-mutex', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/executions/write-op-mutex')>();
  const withWriteLock: typeof original.withWriteLock = (walletId, symbol, write) => {
    const answer = original.withWriteLock(walletId, symbol, write);
    lockRequests.onRequest();
    return answer;
  };
  return { ...original, withWriteLock };
});

import { withWriteLock } from '../../services/executions/write-op-mutex';

const SYMBOL = 'BTCUSDT';
const TRIGGER_PRICE = 50_500;
const LIMIT_PRICE = 49_800;
const MOVED_TRIGGER_PRICE = 50_800;
const STOP_PRICE = 49_000;
const TARGET_PRICE = 52_000;
const QUANTITY = '0.01';
const TRIGGERED_MESSAGE = 'This entry already triggered and can no longer be cancelled.';
const EXCHANGE_REFUSAL = { code: -1000, message: 'An unknown error occurred while processing the request.' };

interface EntryToCancel {
  executionId: string;
  orderId: string;
}

describe('cancelling a live entry the exchange does not cancel', () => {
  let wallet: Wallet;
  let caller: ReturnType<typeof createAuthenticatedCaller>;

  const routes: Record<string, (entry: EntryToCancel) => Promise<unknown>> = {
    'trading.cancelOrder': ({ orderId }) => caller.trading.cancelOrder({ walletId: wallet.id, symbol: SYMBOL, orderId, marketType: 'FUTURES' }),
    'futuresTrading.cancelOrder': ({ orderId }) => caller.futuresTrading.cancelOrder({ walletId: wallet.id, symbol: SYMBOL, orderId }),
    'trading.closeTradeExecution': ({ executionId }) => caller.trading.closeTradeExecution({ id: executionId }),
    'trading.cancelTradeExecution': ({ executionId }) => caller.trading.cancelTradeExecution({ id: executionId }),
  };
  const everyRoute = Object.keys(routes);

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    const { user, session } = await createAuthenticatedUser();
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
    caller = createAuthenticatedCaller(user, session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const recordOrder = (order: { orderId: string; type: 'STOP_MARKET' | 'LIMIT'; price: string }): Promise<unknown> =>
    createTestOrder({ ...order, userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'BUY', origQty: QUANTITY, executedQty: '0', status: 'NEW' });

  const placeEntry = async (type: 'STOP_MARKET' | 'LIMIT'): Promise<EntryToCancel> => {
    const account = new fakeFuturesAccount.Client();
    const order = { symbol: SYMBOL, side: 'BUY' as const, type };
    const orderId = type === 'LIMIT'
      ? String((await account.submitNewOrder({ ...order, quantity: Number(QUANTITY), price: LIMIT_PRICE })).orderId)
      : String((await account.submitNewAlgoOrder({ ...order, quantity: QUANTITY, triggerPrice: String(TRIGGER_PRICE) })).algoId);
    const owner = { userId: wallet.userId, walletId: wallet.id };
    const price = String(type === 'LIMIT' ? LIMIT_PRICE : TRIGGER_PRICE);
    await recordOrder({ orderId, type, price });
    const executionId = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id: executionId, ...owner, symbol: SYMBOL, side: 'LONG', entryPrice: price, quantity: QUANTITY, entryOrderId: orderId, entryOrderType: type,
      status: 'pending', openedAt: new Date(), marketType: 'FUTURES', leverage: 10,
    });
    return { executionId, orderId };
  };

  const statusOf = async ({ executionId }: EntryToCancel): Promise<string | null | undefined> => {
    const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
    return execution?.status;
  };

  const whileTheRouteWaitsForTheLock = async (cancel: () => Promise<unknown>, change: () => Promise<void>): Promise<unknown> => {
    let answer: Promise<unknown> = Promise.resolve();
    await withWriteLock(wallet.id, SYMBOL, async () => {
      const lockRequested = new Promise<void>((resolve) => {
        lockRequests.onRequest = resolve;
      });
      answer = cancel();
      await Promise.race([lockRequested, answer.catch(() => undefined)]);
      lockRequests.onRequest = () => {};
      await change();
    });
    return answer;
  };

  const updateRow = async ({ executionId }: EntryToCancel, changes: Partial<TradeExecution>): Promise<void> => {
    await getTestDatabase().update(tradeExecutions).set(changes).where(eq(tradeExecutions.id, executionId));
  };

  const placeProtection = async (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: number): Promise<string> => {
    const order = await new fakeFuturesAccount.Client().submitNewAlgoOrder({
      symbol: SYMBOL, side: 'SELL', type, quantity: QUANTITY, triggerPrice: String(triggerPrice), reduceOnly: 'true',
    });
    return String(order.algoId);
  };

  const openWithStopAndTarget = async (entry: EntryToCancel): Promise<void> => {
    fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);
    await updateRow(entry, {
      status: 'open',
      stopLossAlgoId: await placeProtection('STOP_MARKET', STOP_PRICE),
      takeProfitAlgoId: await placeProtection('TAKE_PROFIT_MARKET', TARGET_PRICE),
    });
  };

  const expectOpenWithStopAndTarget = async (entry: EntryToCancel): Promise<void> => {
    expect(await statusOf(entry)).toBe('open');
    expect(fakeFuturesAccount.positionQuantity()).toBe(Number(QUANTITY));
    expect(fakeFuturesAccount.workingProtection()).toEqual([
      ['STOP_MARKET', STOP_PRICE, Number(QUANTITY)],
      ['TAKE_PROFIT_MARKET', TARGET_PRICE, Number(QUANTITY)],
    ]);
  };

  const errorOf = async (answer: Promise<unknown>): Promise<TRPCError> => {
    const error = await answer.then(() => null, (reason: unknown) => reason);
    if (!(error instanceof TRPCError)) throw new Error('The route answered success');
    return error;
  };

  describe.each(everyRoute)('through %s', (route) => {
    const cancelThroughTheRoute = (entry: EntryToCancel): Promise<unknown> => routes[route]!(entry);

    it('says that a conditional entry already triggered and leaves it pending', async () => {
      const entry = await placeEntry('STOP_MARKET');
      fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);

      const error = await errorOf(cancelThroughTheRoute(entry));

      expect(error.message).toBe(TRIGGERED_MESSAGE);
      expect(refusalOf(error)).toBe('ENTRY_ALREADY_TRIGGERED');
      expect(await statusOf(entry)).toBe('pending');
    });

    it('answers with the error of the exchange when the cancel of a conditional entry fails', async () => {
      const entry = await placeEntry('STOP_MARKET');
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelAlgoOrder').mockRejectedValue(EXCHANGE_REFUSAL);

      const error = await errorOf(cancelThroughTheRoute(entry));

      expect(error.message).toContain(EXCHANGE_REFUSAL.message);
      expect(await statusOf(entry)).toBe('pending');
    });

    it('answers with the error of the exchange when a conditional entry that is gone cannot be read', async () => {
      const entry = await placeEntry('STOP_MARKET');
      fakeFuturesAccount.triggerConditionalEntry(TRIGGER_PRICE);
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'getAlgoOrder').mockRejectedValue(EXCHANGE_REFUSAL);

      const error = await errorOf(cancelThroughTheRoute(entry));

      expect(error.message).toContain(EXCHANGE_REFUSAL.message);
      expect(await statusOf(entry)).toBe('pending');
    });

    it('cancels a conditional entry that already ended on the exchange with nothing executed', async () => {
      const entry = await placeEntry('STOP_MARKET');
      await new fakeFuturesAccount.Client().cancelAlgoOrder({ algoId: Number(entry.orderId) });

      await cancelThroughTheRoute(entry);

      expect(await statusOf(entry)).toBe('cancelled');
    });

    it('cancels a conditional entry that still waits for its trigger', async () => {
      const entry = await placeEntry('STOP_MARKET');

      await cancelThroughTheRoute(entry);

      expect(await statusOf(entry)).toBe('cancelled');
      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]);
    });

    it('answers with the error of the exchange when the cancel of a LIMIT entry fails', async () => {
      const entry = await placeEntry('LIMIT');
      vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder').mockRejectedValue(EXCHANGE_REFUSAL);

      const error = await errorOf(cancelThroughTheRoute(entry));

      expect(error.message).toContain(EXCHANGE_REFUSAL.message);
      expect(await statusOf(entry)).toBe('pending');
    });
  });

  describe.each(['trading.closeTradeExecution', 'trading.cancelTradeExecution'])('while another change of the entry runs, through %s', (route) => {
    it('cancels the order the entry holds now, not the one it held when the cancel was asked', async () => {
      const entry = await placeEntry('STOP_MARKET');
      const account = new fakeFuturesAccount.Client();

      await whileTheRouteWaitsForTheLock(() => routes[route]!(entry), async () => {
        await account.cancelAlgoOrder({ algoId: Number(entry.orderId) });
        const moved = await account.submitNewAlgoOrder({ symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', quantity: QUANTITY, triggerPrice: String(MOVED_TRIGGER_PRICE) });
        await recordOrder({ orderId: String(moved.algoId), type: 'STOP_MARKET', price: String(MOVED_TRIGGER_PRICE) });
        await updateRow(entry, { entryOrderId: String(moved.algoId) });
      });

      expect(fakeFuturesAccount.workingAlgoIds()).toEqual([]);
      expect(await statusOf(entry)).toBe('cancelled');
    });

    it('leaves the position, its stop and its target alone when the entry opened meanwhile', async () => {
      const entry = await placeEntry('STOP_MARKET');

      const error = await errorOf(whileTheRouteWaitsForTheLock(() => routes[route]!(entry), () => openWithStopAndTarget(entry)));

      expect(refusalOf(error)).toBe('ENTRY_ALREADY_TRIGGERED');
      await expectOpenWithStopAndTarget(entry);
    });

    it('cancels an entry left without an order', async () => {
      const entry = await placeEntry('STOP_MARKET');
      await updateRow(entry, { entryOrderId: null });

      await routes[route]!(entry);

      expect(await statusOf(entry)).toBe('cancelled');
    });
  });

  it('refuses to cancel an entry that is already open and keeps its stop and target, through trading.cancelTradeExecution', async () => {
    const entry = await placeEntry('STOP_MARKET');
    await openWithStopAndTarget(entry);

    const error = await errorOf(caller.trading.cancelTradeExecution({ id: entry.executionId }));

    expect(refusalOf(error)).toBe('ENTRY_ALREADY_TRIGGERED');
    await expectOpenWithStopAndTarget(entry);
  });
});
