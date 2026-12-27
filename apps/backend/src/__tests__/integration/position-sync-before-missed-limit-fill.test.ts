import type { USDMClient, WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestOrder, createTestWallet } from '../helpers/test-fixtures';
import { orders, tradeExecutions } from '../../db/schema';
import { generateEntityId } from '../../utils/id';

const exchange = {
  getOpenAlgoOrders: vi.fn(),
  getAllOpenOrders: vi.fn(),
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
  getOrder: vi.fn(),
};
const algoOrderBook = createFakeFuturesExchange();

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => exchange),
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof algoOrderBook.clientFor>[0]) => algoOrderBook.clientFor(wallet),
}));

vi.mock('../../services/min-notional-filter', () => ({
  getMinNotionalFilterService: vi.fn(() => ({
    getSymbolFilters: vi.fn().mockResolvedValue(new Map([['BTCUSDT', { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]])),
  })),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => ({
    emitPositionUpdate: vi.fn(),
    emitOrderUpdate: vi.fn(),
    emitOrderCancelled: vi.fn(),
    emitWalletUpdate: vi.fn(),
    emitRiskAlert: vi.fn(),
    emitTradeNotification: vi.fn(),
    emitPositionClosed: vi.fn(),
  })),
}));

vi.mock('../../services/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: vi.fn((error: unknown) => String(error)),
}));

vi.mock('../../services/binance-price-stream', () => ({
  binancePriceStreamService: { invalidateExecutionCache: vi.fn() },
}));

vi.mock('../../services/scalping/position-event-bus', () => ({
  getPositionEventBus: vi.fn(() => ({ emitPositionClosed: vi.fn() })),
}));

import { binanceFuturesUserStreamService } from '../../services/binance-futures-user-stream';
import { OrderSyncService } from '../../services/order-sync';
import { positionSyncService } from '../../services/position-sync';

const SYMBOL = 'BTCUSDT';
const ENTRY_ORDER_ID = 912345670000;
const LIMIT_PRICE = '49300';
const QUANTITY = '0.003';
const FILL_PRICE = '49290.5';
const ENTRY_FEE = '0.02957430';
const ATTACHED_STOP_LOSS = '48000';
const ATTACHED_TAKE_PROFIT = '52000';
const LEVERAGE = 10;
const EXCHANGE_TIME = 1_782_000_000_000;

describe('a LIMIT entry that filled while the stream was down, seen by position sync before order sync', () => {
  beforeAll(async () => {
    await setupTestDatabase();
  });

  afterAll(async () => {
    await teardownTestDatabase();
  });

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    algoOrderBook.reset();
    exchange.getOpenAlgoOrders.mockImplementation(async () =>
      (await algoOrderBook.client.getOpenAlgoOrders()).map((order) => ({ ...order, algoId: Number(order.algoId), orderType: order.type })));
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([{ symbol: SYMBOL, marginType: 'CROSSED', leverage: LEVERAGE }]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [] });
    exchange.getOrder.mockResolvedValue({
      orderId: ENTRY_ORDER_ID,
      symbol: SYMBOL,
      status: 'FILLED',
      side: 'BUY',
      type: 'LIMIT',
      price: LIMIT_PRICE,
      origQty: QUANTITY,
      executedQty: QUANTITY,
      avgPrice: FILL_PRICE,
      updateTime: EXCHANGE_TIME,
    });
    exchange.getPositionsV3.mockResolvedValue([{
      symbol: SYMBOL,
      positionSide: 'BOTH',
      positionAmt: QUANTITY,
      entryPrice: FILL_PRICE,
      breakEvenPrice: FILL_PRICE,
      markPrice: FILL_PRICE,
      unRealizedProfit: '0',
      liquidationPrice: '41200.5',
      isolatedMargin: '0',
      notional: '147.9',
      isolatedWallet: '0',
      updateTime: EXCHANGE_TIME,
    }]);
    exchange.getAccountTrades.mockResolvedValue([
      { symbol: SYMBOL, orderId: ENTRY_ORDER_ID, side: 'BUY', price: FILL_PRICE, qty: QUANTITY, commission: ENTRY_FEE, commissionAsset: 'USDT', realizedPnl: '0', time: EXCHANGE_TIME },
    ]);
  });

  afterEach(() => {
    binanceFuturesUserStreamService.connections.clear();
  });

  it.each([
    { intentsOnTheOrder: 'without intents on its order row', stopLossIntent: null, takeProfitIntent: null },
    { intentsOnTheOrder: 'with its intents on its order row', stopLossIntent: ATTACHED_STOP_LOSS, takeProfitIntent: ATTACHED_TAKE_PROFIT },
  ])('ends as the one open execution of that entry, with one stop and one target on the exchange, $intentsOnTheOrder', async ({ stopLossIntent, takeProfitIntent }) => {
    const { user } = await createAuthenticatedUser();
    const wallet = await createTestWallet({
      userId: user.id,
      walletType: 'live',
      marketType: 'FUTURES',
      apiKey: 'test-api-key',
      apiSecret: 'test-api-secret',
    });
    await createTestOrder({
      userId: user.id,
      walletId: wallet.id,
      orderId: String(ENTRY_ORDER_ID),
      symbol: SYMBOL,
      side: 'BUY',
      type: 'LIMIT',
      price: LIMIT_PRICE,
      origQty: QUANTITY,
      executedQty: '0',
      status: 'NEW',
    });
    await getTestDatabase().update(orders).set({ stopLossIntent, takeProfitIntent, protectionMode: 'OCO' }).where(eq(orders.orderId, String(ENTRY_ORDER_ID)));
    const entryExecutionId = generateEntityId();
    await getTestDatabase().insert(tradeExecutions).values({
      id: entryExecutionId,
      userId: user.id,
      walletId: wallet.id,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: LIMIT_PRICE,
      limitEntryPrice: LIMIT_PRICE,
      quantity: QUANTITY,
      entryOrderId: String(ENTRY_ORDER_ID),
      entryOrderType: 'LIMIT',
      stopLoss: ATTACHED_STOP_LOSS,
      takeProfit: ATTACHED_TAKE_PROFIT,
      status: 'pending',
      openedAt: new Date(EXCHANGE_TIME),
      marketType: 'FUTURES',
      leverage: LEVERAGE,
    });
    binanceFuturesUserStreamService.connections.set(wallet.id, {
      wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient,
      apiClient: exchange as unknown as USDMClient,
    });

    await positionSyncService.syncWallet(wallet);
    await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });

    const executions = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.walletId, wallet.id));
    const stopsOnExchange = algoOrderBook.openAlgoOrders('STOP_MARKET');
    const targetsOnExchange = algoOrderBook.openAlgoOrders('TAKE_PROFIT_MARKET');
    expect({
      executions: executions.map((execution) => ({
        id: execution.id,
        status: execution.status,
        quantity: parseFloat(execution.quantity),
        stopLoss: execution.stopLoss === null ? null : parseFloat(execution.stopLoss),
        linksAStopOnExchange: stopsOnExchange.some((stop) => stop.algoId === execution.stopLossAlgoId),
        linksATargetOnExchange: targetsOnExchange.some((target) => target.algoId === execution.takeProfitAlgoId),
      })),
      stopsOnExchange: stopsOnExchange.map((stop) => ({ side: stop.side, reduceOnly: stop.reduceOnly, quantity: parseFloat(stop.quantity), triggerPrice: parseFloat(stop.triggerPrice ?? '0') })),
      targetsOnExchange: targetsOnExchange.map((target) => ({ side: target.side, reduceOnly: target.reduceOnly, quantity: parseFloat(target.quantity), triggerPrice: parseFloat(target.triggerPrice ?? '0') })),
    }).toEqual({
      executions: [{
        id: entryExecutionId,
        status: 'open',
        quantity: parseFloat(QUANTITY),
        stopLoss: parseFloat(ATTACHED_STOP_LOSS),
        linksAStopOnExchange: true,
        linksATargetOnExchange: true,
      }],
      stopsOnExchange: [{ side: 'SELL', reduceOnly: true, quantity: parseFloat(QUANTITY), triggerPrice: parseFloat(ATTACHED_STOP_LOSS) }],
      targetsOnExchange: [{ side: 'SELL', reduceOnly: true, quantity: parseFloat(QUANTITY), triggerPrice: parseFloat(ATTACHED_TAKE_PROFIT) }],
    });
  });
});
