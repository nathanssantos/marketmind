import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '100';
const STOP_PRICE = '95';
const TARGET_PRICE = '120';
const EXIT_FEE = '0.0005';
const REALIZED_LOSS = '-0.05';
const LEVERAGE = 1;
const REDUCE_ORDER_ID = 912345678901;
const OPENED_BEFORE_THE_CLOSE_MS = 60_000;

type ProtectionOrders = { stopLoss: string; takeProfit: string };

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/user-stream/orders-after-close', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/user-stream/orders-after-close')>();
  return { ...actual, cancelStoredProtectionOrders: vi.fn(actual.cancelStoredProtectionOrders) };
});

vi.mock('../../services/income-events/syncFromBinance', () => ({
  syncWalletIncome: vi.fn(async () => ({ fetched: 0, inserted: 0, linked: 0 })),
}));

import { BinanceFuturesUserStreamService } from '../../services/binance/binance-futures-user-stream';
import { cancelStoredProtectionOrders } from '../../services/user-stream/orders-after-close';
import { handleUntrackedReduceFill } from '../../services/user-stream/handle-untracked-fill';
import { verifyAlgoFillProcessed } from '../../services/user-stream/position-lifecycle';

const placeBothOnExchange = (): ProtectionOrders => ({
  stopLoss: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true }),
  takeProfit: api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: TARGET_PRICE, quantity: QUANTITY, reduceOnly: true }),
});

const openOrderIdsOnExchange = async (): Promise<string[]> => [
  ...exchange.openRegularOrderIds(),
  ...(await exchange.client.getOpenAlgoOrders(SYMBOL)).map((order) => order.algoId),
];

const readExecution = async (executionId: string): Promise<TradeExecution> => {
  const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!stored) throw new Error(`Execution ${executionId} not found`);
  return stored;
};

describe('protection orders of an entry closed outside the exit fill handler', () => {
  let stream: BinanceFuturesUserStreamService;

  const openProtectedLiveEntry = async () => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    const orders = placeBothOnExchange();
    const entry = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: ENTRY_PRICE,
      quantity: QUANTITY,
      stopLoss: STOP_PRICE,
      stopLossAlgoId: orders.stopLoss,
      takeProfit: TARGET_PRICE,
      takeProfitAlgoId: orders.takeProfit,
      leverage: LEVERAGE,
    });
    return { entry, orders };
  };

  const settledProtectionCancels = (): Promise<unknown> =>
    Promise.all(vi.mocked(cancelStoredProtectionOrders).mock.results.map((result): unknown => result.value));

  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    exchange.reset();
    api.reset();
    vi.mocked(cancelStoredProtectionOrders).mockClear();
    stream = new BinanceFuturesUserStreamService();
    vi.spyOn(stream, 'cancelPendingEntryOrders').mockResolvedValue(undefined);
    vi.spyOn(stream, 'closeResidualPosition').mockResolvedValue(undefined);
  });

  afterEach(() => {
    stream.stop();
  });

  it('cancels the stop loss and the take profit when the algo fill check closes an entry whose fill event never came', async () => {
    const { entry } = await openProtectedLiveEntry();
    api.recordClosingTrade({ side: 'SELL', price: STOP_PRICE, quantity: QUANTITY, realizedPnl: REALIZED_LOSS, commission: EXIT_FEE });

    await verifyAlgoFillProcessed(stream, {
      walletId: entry.walletId,
      executionId: entry.id,
      symbol: SYMBOL,
      side: 'LONG',
      openedAt: Date.now() - OPENED_BEFORE_THE_CLOSE_MS,
      exitReason: 'STOP_LOSS',
    });
    await settledProtectionCancels();

    expect((await readExecution(entry.id)).status).toBe('closed');
    expect(await openOrderIdsOnExchange()).toEqual([]);
  });

  it('cancels the stop loss and the take profit when an untracked reduce fill closes the entry', async () => {
    const { entry } = await openProtectedLiveEntry();

    await handleUntrackedReduceFill(stream, entry.walletId, {
      symbol: SYMBOL,
      orderSide: 'SELL',
      orderId: REDUCE_ORDER_ID,
      orderType: 'MARKET',
      avgPrice: STOP_PRICE,
      lastFilledPrice: STOP_PRICE,
      executedQty: QUANTITY,
      lastFilledQuantity: Number(QUANTITY),
      realizedProfit: REALIZED_LOSS,
      commission: EXIT_FEE,
      commissionAsset: 'USDT',
      filledAt: Date.now(),
      isLiquidation: false,
      trackedFill: undefined,
    });
    await settledProtectionCancels();

    expect((await readExecution(entry.id)).status).toBe('closed');
    expect(await openOrderIdsOnExchange()).toEqual([]);
  });
});
