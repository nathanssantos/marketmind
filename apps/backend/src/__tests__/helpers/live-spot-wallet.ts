import { and, eq } from 'drizzle-orm';
import { orders, tradeExecutions, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import { encryptApiKey } from '../../services/account/encryption';
import { generateEntityId } from '../../utils/id';
import { fakeSpotAccount } from './fake-spot-account';
import { createAuthenticatedCaller, type TestCaller } from './test-caller';
import { getTestDatabase } from './test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from './test-fixtures';

const { SYMBOL } = fakeSpotAccount;

export interface SpotOrderRequest {
  side: 'BUY' | 'SELL';
  type?: string;
  quantity: number;
  price?: number;
  stopPrice?: number;
}

export interface LiveSpotWallet {
  wallet: Wallet;
  caller: TestCaller;
}

export const createLiveSpotWallet = async (): Promise<LiveSpotWallet> => {
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'SPOT', apiKey: encryptApiKey('key'), apiSecret: encryptApiKey('secret') });
  return { wallet, caller: createAuthenticatedCaller(user, session) };
};

export const spotFilters = new Map([[SYMBOL, { minNotional: 5, minQty: 0.00001, stepSize: 0.00001, tickSize: 0.01 }]]);

export const placeAndStore = async (wallet: Wallet, { type = 'MARKET', ...request }: SpotOrderRequest): Promise<string> => {
  const order = await new fakeSpotAccount.Client().submitNewOrder({ symbol: SYMBOL, type, ...request });
  const orderId = String(order.orderId);
  await createTestOrder({
    userId: wallet.userId, walletId: wallet.id, orderId, type, marketType: 'SPOT', symbol: SYMBOL, side: request.side,
    price: String(request.price ?? request.stopPrice ?? 0), origQty: String(request.quantity), executedQty: '0', status: 'NEW',
  });
  return orderId;
};

export const storeWaitingEntry = async (wallet: Wallet, entry: { orderId: string; quantity: number; price: number; stopLoss?: string }): Promise<void> => {
  await getTestDatabase().insert(tradeExecutions).values({
    id: generateEntityId(), userId: wallet.userId, walletId: wallet.id, marketType: 'SPOT', symbol: SYMBOL, side: 'LONG', entryPrice: String(entry.price),
    quantity: String(entry.quantity), entryOrderId: entry.orderId, entryOrderType: 'LIMIT', status: 'pending', stopLoss: entry.stopLoss, openedAt: new Date(), leverage: 1,
  });
};

export const readTrades = (wallet: Wallet, status?: string): Promise<TradeExecution[]> =>
  getTestDatabase().select().from(tradeExecutions).where(and(eq(tradeExecutions.walletId, wallet.id), status ? eq(tradeExecutions.status, status) : undefined));

export const readOrder = async (orderId: string): Promise<Order | undefined> => {
  const [stored] = await getTestDatabase().select().from(orders).where(eq(orders.orderId, orderId));
  return stored;
};
