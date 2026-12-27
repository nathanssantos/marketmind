import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { createFakeSpotExchange } from '../helpers/fake-spot-exchange';
import { createAuthenticatedCaller } from '../helpers/test-caller';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const HELD_QUANTITY = 0.5;
const ENTRY_PRICE = '100';
const CURRENT_STOP = 95;
const MOVED_STOP = 97;

type ExchangeBackedWalletType = 'live' | 'testnet';

const spot = createFakeSpotExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getSpotClient: () => spot.client,
}));

vi.mock('../../services/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

const openSpotPositionWithStop = async (walletType: ExchangeBackedWalletType) => {
  spot.holdBaseAsset(HELD_QUANTITY);
  const currentStop = spot.placeOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_LOSS_LIMIT', quantity: HELD_QUANTITY, stopPrice: CURRENT_STOP, price: CURRENT_STOP });
  const { user, session } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType, marketType: 'SPOT', apiKey: `${walletType}-key`, apiSecret: `${walletType}-secret` });
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: String(HELD_QUANTITY),
    status: 'open',
    marketType: 'SPOT',
    stopLoss: String(CURRENT_STOP),
    stopLossOrderId: currentStop.orderId,
  });
  return { caller: createAuthenticatedCaller(user, session), execution, currentStop };
};

const readExecution = async (id: string) => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, id)).limit(1);
  if (!stored) throw new Error(`Execution ${id} not found`);
  return stored;
};

describe('trading.updateTradeExecutionSLTP stop edit on a spot wallet', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    spot.reset();
  });

  it.each<ExchangeBackedWalletType>(['live', 'testnet'])(
    'moves the stop of a %s spot position whose coins are all locked by the current stop',
    async (walletType) => {
      const { caller, execution, currentStop } = await openSpotPositionWithStop(walletType);

      await caller.trading.updateTradeExecutionSLTP({ id: execution.id, stopLoss: MOVED_STOP });

      const restingStops = spot.openOrders('STOP_LOSS_LIMIT');
      const stored = await readExecution(execution.id);
      expect(restingStops.map((order) => order.stopPrice)).toEqual([MOVED_STOP]);
      expect(restingStops[0]?.orderId).not.toBe(currentStop.orderId);
      expect(stored.stopLossOrderId).toBe(restingStops[0]?.orderId);
      expect(parseFloat(stored.stopLoss ?? '0')).toBe(MOVED_STOP);
      expect(stored.stopLossAlgoId).toBeNull();
      expect(stored.stopLossIsAlgo).toBe(false);
    },
  );
});
