import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/encryption';
import { refusalOf } from '../../utils/trpc-errors';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const { mockEmitOrderCancelled } = vi.hoisted(() => ({ mockEmitOrderCancelled: vi.fn() }));

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

vi.mock('../../services/min-notional-filter', async (importOriginal) => {
  const filters = new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]);
  return {
    ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
    getMinNotionalFilterService: () => ({ getSymbolFilters: async () => filters }),
  };
});

vi.mock('../../services/websocket', async (importOriginal) => {
  const webSocketService = new Proxy({}, {
    get: (_target, property) => {
      if (property === 'emitOrderCancelled') return mockEmitOrderCancelled;
      return typeof property === 'string' && property.startsWith('emit') ? () => undefined : undefined;
    },
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const REFUSED = { code: -4000, message: 'Refused by the exchange.' };

describe('cancel every order of a symbol on a live futures wallet', () => {
  let wallet: Wallet;
  let caller: TestCaller;
  const account = new fakeFuturesAccount.Client();

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    mockEmitOrderCancelled.mockClear();
    const { user, session } = await createAuthenticatedUser();
    caller = createAuthenticatedCaller(user, session);
    wallet = await createTestWallet({
      userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const enter = async (order: { type: 'LIMIT'; price: string } | { type: 'STOP_MARKET'; stopPrice: string }): Promise<string> =>
    (await caller.futuresTrading.createOrder({ walletId: wallet.id, symbol: SYMBOL, side: 'BUY', quantity: QUANTITY, ...order })).orderId;
  const enterAtLimit = (): Promise<string> => enter({ type: 'LIMIT', price: '49000' });
  const enterOnBreakout = (stopPrice = '51000'): Promise<string> => enter({ type: 'STOP_MARKET', stopPrice });
  const placeConditional = async (request: { reduceOnly?: string; closePosition?: string } = {}): Promise<string> =>
    String((await account.submitNewAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: '48000', quantity: QUANTITY, ...request })).algoId);

  const cancelAll = () => caller.futuresTrading.cancelAllOrders({ walletId: wallet.id, symbol: SYMBOL });
  const openOnTheExchange = async (): Promise<string[]> => [
    ...(await account.getAllOpenOrders()).map(({ orderId }) => String(orderId)),
    ...fakeFuturesAccount.workingAlgoIds(),
  ];
  const statusOfEntry = async (orderId: string) => {
    const [entry] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.entryOrderId, orderId));
    const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
    return [entry?.status, order?.status];
  };
  const refuseCancelOf = (refusedId: string): void => {
    const cancel = account.cancelAlgoOrder;
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelAlgoOrder').mockImplementation(async function (this: typeof account, order) {
      if (String(order.algoId) === refusedId) throw REFUSED;
      return cancel.call(this, order);
    });
  };

  it('cancels the conditional entries with the regular ones and settles their rows', async () => {
    const limitId = await enterAtLimit();
    const breakoutId = await enterOnBreakout();

    const answer = await cancelAll();

    expect(await openOnTheExchange()).toEqual([]);
    expect(await statusOfEntry(limitId)).toEqual(['cancelled', 'CANCELED']);
    expect(await statusOfEntry(breakoutId)).toEqual(['cancelled', 'CANCELED']);
    expect(answer).toMatchObject({ success: true, cancelled: 2, cancelledOrderIds: [limitId, breakoutId] });
  });

  it('cancels a regular and a conditional entry placed by hand', async () => {
    await account.submitNewOrder({ symbol: SYMBOL, side: 'BUY', type: 'LIMIT', quantity: 0.01, price: 48_000 });
    await placeConditional();

    await cancelAll();

    expect(await openOnTheExchange()).toEqual([]);
  });

  it('leaves alone every conditional order that only closes and every one linked to a trade', async () => {
    const reduceOnly = await placeConditional({ reduceOnly: 'true' });
    const closePosition = await placeConditional({ closePosition: 'true' });
    const linkedStop = await placeConditional();
    const linkedTarget = await placeConditional();
    await createTestTradeExecution({
      userId: wallet.userId, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: '49000', quantity: QUANTITY,
      stopLossAlgoId: linkedStop, takeProfitAlgoId: linkedTarget,
    });

    await cancelAll();

    expect(await openOnTheExchange()).toEqual([reduceOnly, closePosition, linkedStop, linkedTarget]);
  });

  it('says how many orders are left when one cancel is refused, and settles only the others', async () => {
    const limitId = await enterAtLimit();
    const refusedId = await enterOnBreakout();
    const otherId = await enterOnBreakout('51500');
    refuseCancelOf(refusedId);

    await expect(cancelAll()).rejects.toThrow('Not every order was cancelled. Still open on Binance: 1.');

    expect(await openOnTheExchange()).toEqual([refusedId]);
    expect(await statusOfEntry(refusedId)).toEqual(['pending', 'NEW']);
    expect(await statusOfEntry(otherId)).toEqual(['cancelled', 'CANCELED']);
    expect(await statusOfEntry(limitId)).toEqual(['cancelled', 'CANCELED']);
  });

  it('still cancels the conditional entries when the regular cancel fails', async () => {
    const limitId = await enterAtLimit();
    await enterOnBreakout();
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelAllOpenOrders').mockRejectedValue(REFUSED);

    await expect(cancelAll()).rejects.toThrow('Still open on Binance: 1.');

    expect(await openOnTheExchange()).toEqual([limitId]);
    expect(await statusOfEntry(limitId)).toEqual(['pending', 'NEW']);
  });

  it('does not claim that orders are open when the exchange cannot be read again', async () => {
    const refusedId = await enterOnBreakout();
    refuseCancelOf(refusedId);
    const read = account.getOpenAlgoOrders;
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'getOpenAlgoOrders').mockImplementationOnce(() => read.call(account)).mockRejectedValue(REFUSED);

    await expect(cancelAll()).rejects.toThrow('Not every cancel was confirmed. Orders that may still be open on Binance: 1.');

    expect(await statusOfEntry(refusedId)).toEqual(['pending', 'NEW']);
  });

  it('answers that an entry already triggered only after the other orders were settled', async () => {
    const limitId = await enterAtLimit();
    const triggeredId = await enterOnBreakout();
    const cancel = account.cancelAlgoOrder;
    vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelAlgoOrder').mockImplementationOnce(async function (this: typeof account, order) {
      fakeFuturesAccount.triggerConditionalEntry(51_000);
      return cancel.call(this, order);
    });

    const refusal = await cancelAll().catch((error) => refusalOf(error));

    expect(refusal).toBe('ENTRY_ALREADY_TRIGGERED');
    expect(await statusOfEntry(limitId)).toEqual(['cancelled', 'CANCELED']);
    expect(mockEmitOrderCancelled.mock.calls).toEqual([[wallet.id, limitId]]);
    expect((await statusOfEntry(triggeredId))[0]).not.toBe('cancelled');
  });
});
