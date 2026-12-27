import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const LEFTOVER_QUANTITY = '0.003';
const FLAT = '0';
const ENTRY_PRICE = '100';
const STOP_PRICE = '95';
const LEVERAGE = 1;
const EXCHANGE_REFUSAL = 'Margin is insufficient.';
const EXIT_THAT_LEFT_THE_LEFTOVER = { exitFilledQuantity: 0.007 };
const EXIT_THAT_FILLED_THE_WHOLE_ENTRY = { exitFilledQuantity: 0.01 };

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });

const rendererSocket = vi.hoisted(() => ({
  emitNotification: vi.fn(),
  emitPositionUpdate: vi.fn(),
  emitOrderUpdate: vi.fn(),
  emitOrderCancelled: vi.fn(),
  emitPositionClosed: vi.fn(),
  emitWalletUpdate: vi.fn(),
  emitRiskAlert: vi.fn(),
  emitTradeNotification: vi.fn(),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => rendererSocket,
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

import { BinanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';

const openOrderIdsOnExchange = async (): Promise<string[]> => [
  ...exchange.openRegularOrderIds(),
  ...(await exchange.client.getOpenAlgoOrders(SYMBOL)).map((order) => order.algoId),
];

describe('leftover quantity on the exchange after the last entry of a symbol closed', () => {
  let stream: BinanceFuturesUserStreamService;

  const closeAnEntryAndLeaveOnExchange = async (leftover: string) => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'live-key', apiSecret: 'live-secret' });
    stream.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: api.apiClient,
    });
    const entry = await createTestTradeExecution({ userId: user.id, walletId: wallet.id, symbol: SYMBOL, side: 'LONG', entryPrice: ENTRY_PRICE, quantity: QUANTITY, leverage: LEVERAGE });
    await getTestDatabase().update(tradeExecutions).set({ status: 'closed' }).where(eq(tradeExecutions.id, entry.id));
    api.leaveOnExchange(leftover);
    return { walletId: wallet.id, closedEntryId: entry.id };
  };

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
    rendererSocket.emitNotification.mockClear();
    stream = new BinanceFuturesUserStreamService();
  });

  afterEach(() => {
    stream.stop();
  });

  it('warns that it closed the leftover, with the symbol, the quantity and the kind of order', async () => {
    const { walletId, closedEntryId } = await closeAnEntryAndLeaveOnExchange(LEFTOVER_QUANTITY);

    await stream.closeResidualPosition(walletId, SYMBOL, closedEntryId, EXIT_THAT_LEFT_THE_LEFTOVER);

    expect(api.marketOrdersReceived()).toEqual([{ side: 'SELL', quantity: LEFTOVER_QUANTITY, reduceOnly: true }]);
    expect(rendererSocket.emitNotification.mock.calls).toEqual([
      [
        walletId,
        {
          type: 'warning',
          title: 'Leftover position closed',
          message: 'BTCUSDT: 0.003 was left on the exchange after the close. The app closed it with a market order.',
          translation: { key: 'leftoverClosed', params: { symbol: SYMBOL, quantity: LEFTOVER_QUANTITY } },
        },
      ],
    ]);
  });

  it('announces nothing for a position that is not what the exit left', async () => {
    const { walletId, closedEntryId } = await closeAnEntryAndLeaveOnExchange(LEFTOVER_QUANTITY);

    await stream.closeResidualPosition(walletId, SYMBOL, closedEntryId, EXIT_THAT_FILLED_THE_WHOLE_ENTRY);

    expect(api.marketOrdersReceived()).toEqual([]);
    expect(rendererSocket.emitNotification.mock.calls).toEqual([]);
  });

  it('announces nothing when the exchange holds no leftover', async () => {
    const { walletId, closedEntryId } = await closeAnEntryAndLeaveOnExchange(FLAT);

    await stream.closeResidualPosition(walletId, SYMBOL, closedEntryId, EXIT_THAT_FILLED_THE_WHOLE_ENTRY);

    expect(api.marketOrdersReceived()).toEqual([]);
    expect(rendererSocket.emitNotification.mock.calls).toEqual([]);
  });

  it('warns that the leftover was not closed, with the reason the exchange gave, and still cancels the resting orders the app placed', async () => {
    const { walletId, closedEntryId } = await closeAnEntryAndLeaveOnExchange(LEFTOVER_QUANTITY);
    api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_PRICE, quantity: QUANTITY, reduceOnly: true });
    const handPlacedOrder = api.placeRegularOrder({ issuedBy: 'hand' });
    api.refuseMarketOrders(new Error(EXCHANGE_REFUSAL));

    await stream.closeResidualPosition(walletId, SYMBOL, closedEntryId, EXIT_THAT_LEFT_THE_LEFTOVER);

    expect(rendererSocket.emitNotification.mock.calls).toEqual([
      [
        walletId,
        {
          type: 'warning',
          title: 'Leftover position not closed',
          message: 'BTCUSDT: 0.003 was left on the exchange after the close. The market order to close it was refused: Margin is insufficient.',
          translation: { key: 'leftoverNotClosed', params: { symbol: SYMBOL, quantity: LEFTOVER_QUANTITY, reason: EXCHANGE_REFUSAL } },
        },
      ],
    ]);
    expect(await openOrderIdsOnExchange()).toEqual([handPlacedOrder]);
  });
});
