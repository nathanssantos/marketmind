import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { orders, tradeExecutions } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { generateEntityId } from '../../utils/id';
import { fakeFuturesAccount } from '../helpers/fake-futures-account';
import { createAuthenticatedCaller, type TestCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';

vi.mock('binance', async () => (await import('../helpers/fake-futures-account')).binanceSdkWithFakeFuturesAccount());

const emissions = vi.hoisted(() => [] as unknown[][]);

vi.mock('../../services/websocket', async (importOriginal) => {
  const webSocketService = new Proxy({}, {
    get: (_target, property) =>
      typeof property === 'string' && property.startsWith('emit') ? (...sent: unknown[]) => emissions.push([property, ...sent]) : undefined,
  });
  return { ...(await importOriginal<typeof import('../../services/websocket')>()), getWebSocketService: () => webSocketService };
});

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const PRICE = '49800';
const UNKNOWN_ORDER = { code: -2011, message: 'Unknown order sent.' };

interface Account {
  caller: TestCaller;
  userId: string;
  walletId: string;
}

interface RestingEntry {
  executionId: string;
  orderId: string;
}

const openAccount = async (walletType: 'live' | 'paper' = 'live'): Promise<Account> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({
    userId: user.id, walletType, marketType: 'FUTURES', apiKey: encryptApiKey('live-api-key'), apiSecret: encryptApiKey('live-api-secret'),
  });
  return { caller: createAuthenticatedCaller(user, session), userId: user.id, walletId: wallet.id };
};

const restEntry = async ({ userId, walletId }: Account, type: 'LIMIT' | 'STOP_MARKET'): Promise<RestingEntry> => {
  const account = new fakeFuturesAccount.Client();
  const orderId = type === 'LIMIT'
    ? String((await account.submitNewOrder({ symbol: SYMBOL, side: 'BUY', type, quantity: Number(QUANTITY), price: Number(PRICE) })).orderId)
    : String((await account.submitNewAlgoOrder({ symbol: SYMBOL, side: 'BUY', type, quantity: QUANTITY, triggerPrice: PRICE })).algoId);
  await createTestOrder({ orderId, userId, walletId, symbol: SYMBOL, side: 'BUY', type, price: PRICE, origQty: QUANTITY, executedQty: '0', status: 'NEW' });
  const executionId = generateEntityId();
  await getTestDatabase().insert(tradeExecutions).values({
    id: executionId, userId, walletId, symbol: SYMBOL, side: 'LONG', entryPrice: PRICE, quantity: QUANTITY, entryOrderId: orderId, entryOrderType: type,
    status: 'pending', openedAt: new Date(), marketType: 'FUTURES', leverage: 10,
  });
  return { executionId, orderId };
};

const readEntry = async ({ executionId, orderId }: RestingEntry) => {
  const [order] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  return { order: order?.status, execution: execution?.status };
};

const keepOrdersOfOthersUnknown = (): void => {
  vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelOrder').mockRejectedValue(UNKNOWN_ORDER);
  vi.spyOn(fakeFuturesAccount.Client.prototype, 'cancelAlgoOrder').mockRejectedValue(UNKNOWN_ORDER);
};

const cancelThrough: Record<string, (account: Account, orderId: string) => Promise<unknown>> = {
  'futuresTrading.cancelOrder': ({ caller, walletId }, orderId) => caller.futuresTrading.cancelOrder({ walletId, symbol: SYMBOL, orderId }),
  'trading.cancelOrder': ({ caller, walletId }, orderId) => caller.trading.cancelOrder({ walletId, symbol: SYMBOL, orderId, marketType: 'FUTURES' }),
};

const EVERY_CASE = Object.keys(cancelThrough).flatMap((route) =>
  (['LIMIT', 'STOP_MARKET'] as const).map((type) => [route, type] as const));

describe('routes that write an order by its exchange id', () => {
  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    fakeFuturesAccount.reset();
    emissions.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(EVERY_CASE)('%s leaves the %s entry of another user as it is and tells nothing about it', async (route, type) => {
    const entry = await restEntry(await openAccount(), type);
    const stranger = await openAccount();
    keepOrdersOfOthersUnknown();

    await cancelThrough[route]!(stranger, entry.orderId);

    expect(await readEntry(entry)).toEqual({ order: 'NEW', execution: 'pending' });
    expect(JSON.stringify(emissions)).not.toContain(entry.executionId);
  });

  it.each(EVERY_CASE)('%s still cancels the %s entry of its own wallet', async (route, type) => {
    const owner = await openAccount();
    const entry = await restEntry(owner, type);

    await cancelThrough[route]!(owner, entry.orderId);

    expect(await readEntry(entry)).toEqual({ order: 'CANCELED', execution: 'cancelled' });
  });

  it('trading.syncOrders updates the orders of its own wallet and none with the same id in another one', async () => {
    const owner = await openAccount();
    const entry = await restEntry(owner, 'LIMIT');
    const stranger = await openAccount();
    fakeFuturesAccount.end(entry.orderId, 'CANCELED');

    await stranger.caller.trading.syncOrders({ walletId: stranger.walletId, symbol: SYMBOL });
    expect((await readEntry(entry)).order).toBe('NEW');

    await owner.caller.trading.syncOrders({ walletId: owner.walletId, symbol: SYMBOL });
    expect((await readEntry(entry)).order).toBe('CANCELED');
  });
});
