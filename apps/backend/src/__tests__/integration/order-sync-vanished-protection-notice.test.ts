import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';
import { tradeExecutions } from '../../db/schema';

const exchange = {
  getOpenAlgoOrders: vi.fn(),
  getAllOpenOrders: vi.fn(),
  getPositionsV3: vi.fn(),
  getFuturesSymbolConfig: vi.fn(),
  getAccountInformationV3: vi.fn(),
  getAccountTrades: vi.fn(),
  getOrder: vi.fn(),
  getAlgoOrder: vi.fn(),
};
const algoOrderBook = createFakeFuturesExchange();
const mockEmitNotification = vi.fn();

vi.mock('../../services/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-client')>()),
  createBinanceFuturesClient: vi.fn(() => exchange),
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: (wallet: Parameters<typeof algoOrderBook.clientFor>[0]) => algoOrderBook.clientFor(wallet),
}));

vi.mock('../../services/binance-time-sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance-time-sync')>()),
  getBinanceTimeOffset: vi.fn(() => 0),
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
    emitNotification: (...args: unknown[]) => mockEmitNotification(...args),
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

import { getBinanceTimeOffset } from '../../services/binance-time-sync';
import { OrderSyncService } from '../../services/order-sync';
import { runStartupAudit } from '../../services/startup-audit';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.003';
const ENTRY_PRICE = '50000';
const STOP_LOSS = '48000';
const TAKE_PROFIT = '52000';
const ONE_DAY_MS = 86_400_000;
const ONE_HOUR_MS = 3_600_000;

type Field = 'stopLoss' | 'takeProfit';

const NOTICE = {
  stopLoss: {
    type: 'warning',
    title: 'Stop loss no longer on the exchange',
    message: `${SYMBOL}: the stop loss at ${STOP_LOSS} is not on the exchange anymore. If you did not remove it, set it again.`,
    translation: { key: 'stopNoLongerOnExchange', params: { symbol: SYMBOL, price: STOP_LOSS } },
  },
  takeProfit: {
    type: 'warning',
    title: 'Take profit no longer on the exchange',
    message: `${SYMBOL}: the take profit at ${TAKE_PROFIT} is not on the exchange anymore. If you did not remove it, set it again.`,
    translation: { key: 'targetNoLongerOnExchange', params: { symbol: SYMBOL, price: TAKE_PROFIT } },
  },
};

const letTheExchangeHoldThePosition = (): void => {
  exchange.getPositionsV3.mockResolvedValue([{
    symbol: SYMBOL,
    positionSide: 'BOTH',
    positionAmt: QUANTITY,
    entryPrice: ENTRY_PRICE,
    breakEvenPrice: ENTRY_PRICE,
    markPrice: ENTRY_PRICE,
    unRealizedProfit: '0',
    liquidationPrice: '41200.5',
    isolatedMargin: '0',
    notional: '150',
    isolatedWallet: '0',
    updateTime: Date.now(),
  }]);
};

const letTheExchangeReportTheMissingOrderAs = (algoStatus: string, updateTime: number): void => {
  exchange.getAlgoOrder.mockImplementation(async ({ algoId }: { algoId: number }) => ({ algoId, algoStatus, updateTime }));
};

const openPositionWithBothOrders = async () => {
  const { user } = await createAuthenticatedUser();
  const wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: 'test-api-key', apiSecret: 'test-api-secret' });
  const stop = algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: STOP_LOSS, quantity: QUANTITY, reduceOnly: true });
  const target = algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_MARKET', triggerPrice: TAKE_PROFIT, quantity: QUANTITY, reduceOnly: true });
  const execution = await createTestTradeExecution({
    userId: user.id,
    walletId: wallet.id,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: ENTRY_PRICE,
    quantity: QUANTITY,
    stopLoss: STOP_LOSS,
    stopLossAlgoId: stop.algoId,
    takeProfit: TAKE_PROFIT,
    takeProfitAlgoId: target.algoId,
  });
  letTheExchangeHoldThePosition();
  return { walletId: wallet.id, executionId: execution.id, algoIdOf: { stopLoss: stop.algoId, takeProfit: target.algoId } };
};

const takeOffTheExchange = (algoId: string): Promise<void> => algoOrderBook.client.cancelAlgoOrder(algoId);

const startTheApp = (): OrderSyncService => new OrderSyncService();

const syncOrders = (app: OrderSyncService) => app.runOnce({ autoCancelOrphans: false, autoFixMismatches: true });

const auditProtectionOf = async (walletId: string): Promise<void> => {
  const [summary] = await runStartupAudit({ walletId, checks: ['protection'] });
  expect(summary?.errors).toEqual([]);
};

const readExecution = async (executionId: string) => {
  const [execution] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId));
  if (!execution) throw new Error(`Execution ${executionId} not found`);
  return execution;
};

const linkedAlgoIdOf = async (executionId: string, field: Field): Promise<string | null> => {
  const execution = await readExecution(executionId);
  return field === 'stopLoss' ? execution.stopLossAlgoId : execution.takeProfitAlgoId;
};

describe('order sync of an open position whose linked order is not on the exchange anymore', () => {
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
    vi.mocked(getBinanceTimeOffset).mockReturnValue(0);
    exchange.getOpenAlgoOrders.mockImplementation(async () =>
      (await algoOrderBook.client.getOpenAlgoOrders()).map((order) => ({ ...order, algoId: Number(order.algoId), orderType: order.type })));
    exchange.getAllOpenOrders.mockResolvedValue([]);
    exchange.getFuturesSymbolConfig.mockResolvedValue([]);
    exchange.getAccountInformationV3.mockResolvedValue({ positions: [], assets: [] });
  });

  describe.each<{ field: Field; other: Field }>([
    { field: 'stopLoss', other: 'takeProfit' },
    { field: 'takeProfit', other: 'stopLoss' },
  ])('the $field', ({ field, other }) => {
    it('is reported once when it was cancelled while the app was closed, and not again after another restart', async () => {
      const { walletId, executionId, algoIdOf } = await openPositionWithBothOrders();
      await takeOffTheExchange(algoIdOf[field]);
      letTheExchangeReportTheMissingOrderAs('CANCELED', Date.now() - ONE_DAY_MS);

      const app = startTheApp();
      await syncOrders(app);
      await syncOrders(app);
      await syncOrders(startTheApp());

      expect(mockEmitNotification.mock.calls).toEqual([[walletId, NOTICE[field]]]);
      expect(await linkedAlgoIdOf(executionId, field)).toBeNull();
      expect(await linkedAlgoIdOf(executionId, other)).toBe(algoIdOf[other]);
    });

    it('is reported when the exchange no longer knows an order this process never saw open', async () => {
      const { walletId, algoIdOf } = await openPositionWithBothOrders();
      await takeOffTheExchange(algoIdOf[field]);
      exchange.getAlgoOrder.mockRejectedValue(Object.assign(new Error('Order does not exist.'), { code: -2013 }));

      await syncOrders(startTheApp());

      expect(mockEmitNotification.mock.calls).toEqual([[walletId, NOTICE[field]]]);
    });

    it('is cleared without a notice when the exchange no longer knows an order this process saw open', async () => {
      const { executionId, algoIdOf } = await openPositionWithBothOrders();
      const app = startTheApp();
      await syncOrders(app);
      await takeOffTheExchange(algoIdOf[field]);
      exchange.getAlgoOrder.mockRejectedValue(Object.assign(new Error('Order does not exist.'), { code: -2013 }));

      await syncOrders(app);

      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(await linkedAlgoIdOf(executionId, field)).toBeNull();
    });

    it.each([
      { ending: 'cancelled while the app was open', algoStatus: 'CANCELED', age: 0 },
      { ending: 'triggered while the app was closed', algoStatus: 'TRIGGERED', age: ONE_DAY_MS },
      { ending: 'filled while the app was closed', algoStatus: 'FINISHED', age: ONE_DAY_MS },
    ])('is cleared without a notice when it was $ending', async ({ algoStatus, age }) => {
      const { executionId, algoIdOf } = await openPositionWithBothOrders();
      await takeOffTheExchange(algoIdOf[field]);
      letTheExchangeReportTheMissingOrderAs(algoStatus, Date.now() - age);

      await syncOrders(startTheApp());

      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(await linkedAlgoIdOf(executionId, field)).toBeNull();
    });

    it('is cleared without a notice when the position is not on the exchange either', async () => {
      const { executionId, algoIdOf } = await openPositionWithBothOrders();
      await takeOffTheExchange(algoIdOf[field]);
      exchange.getPositionsV3.mockResolvedValue([]);
      letTheExchangeReportTheMissingOrderAs('CANCELED', Date.now() - ONE_DAY_MS);

      await syncOrders(startTheApp());

      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(await linkedAlgoIdOf(executionId, field)).toBeNull();
    });

    it('stays linked without a notice when the open orders came incomplete and the order is still open', async () => {
      const { executionId, algoIdOf } = await openPositionWithBothOrders();
      exchange.getOpenAlgoOrders.mockResolvedValue([]);
      letTheExchangeReportTheMissingOrderAs('NEW', Date.now() - ONE_DAY_MS);

      await syncOrders(startTheApp());

      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(await linkedAlgoIdOf(executionId, field)).toBe(algoIdOf[field]);
    });

    it('stays linked while the order cannot be read, and is reported by the sync that reads it', async () => {
      const { walletId, executionId, algoIdOf } = await openPositionWithBothOrders();
      await takeOffTheExchange(algoIdOf[field]);
      exchange.getAlgoOrder.mockRejectedValue(new Error('socket hang up'));
      const app = startTheApp();

      await syncOrders(app);
      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(await linkedAlgoIdOf(executionId, field)).toBe(algoIdOf[field]);

      letTheExchangeReportTheMissingOrderAs('CANCELED', Date.now() - ONE_DAY_MS);
      await syncOrders(app);
      expect(mockEmitNotification.mock.calls).toEqual([[walletId, NOTICE[field]]]);
    });

    it('stays linked through the startup audit when order sync could not read it, and is reported by the next sync', async () => {
      const { walletId, executionId, algoIdOf } = await openPositionWithBothOrders();
      await takeOffTheExchange(algoIdOf[field]);
      exchange.getAlgoOrder.mockRejectedValue(new Error('socket hang up'));
      const app = startTheApp();

      await syncOrders(app);
      await auditProtectionOf(walletId);
      expect(await linkedAlgoIdOf(executionId, field)).toBe(algoIdOf[field]);

      letTheExchangeReportTheMissingOrderAs('CANCELED', Date.now() - ONE_DAY_MS);
      await auditProtectionOf(walletId);
      expect(await linkedAlgoIdOf(executionId, field)).toBe(algoIdOf[field]);

      await syncOrders(app);
      expect(mockEmitNotification.mock.calls).toEqual([[walletId, NOTICE[field]]]);
      expect(await linkedAlgoIdOf(executionId, field)).toBeNull();
    });

    it.each([
      { ending: 'cancelled while the app was open', algoStatus: 'CANCELED' },
      { ending: 'filled', algoStatus: 'FINISHED' },
    ])('is cleared by the startup audit without a notice when it was $ending', async ({ algoStatus }) => {
      const { walletId, executionId, algoIdOf } = await openPositionWithBothOrders();
      await takeOffTheExchange(algoIdOf[field]);
      letTheExchangeReportTheMissingOrderAs(algoStatus, Date.now());

      await auditProtectionOf(walletId);

      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(await linkedAlgoIdOf(executionId, field)).toBeNull();
      expect(await linkedAlgoIdOf(executionId, other)).toBe(algoIdOf[other]);
    });

    it('stays linked without a notice when the open orders could not be read', async () => {
      const { executionId, algoIdOf } = await openPositionWithBothOrders();
      exchange.getOpenAlgoOrders.mockRejectedValue(new Error('socket hang up'));
      letTheExchangeReportTheMissingOrderAs('CANCELED', Date.now() - ONE_DAY_MS);

      await syncOrders(startTheApp());

      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(await linkedAlgoIdOf(executionId, field)).toBe(algoIdOf[field]);
    });

    it('is not reported when another order already took its place on the exchange', async () => {
      const { executionId, algoIdOf } = await openPositionWithBothOrders();
      await takeOffTheExchange(algoIdOf[field]);
      const replacement = algoOrderBook.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: field === 'stopLoss' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET', triggerPrice: field === 'stopLoss' ? '47000' : '53000', quantity: QUANTITY, reduceOnly: true });
      letTheExchangeReportTheMissingOrderAs('CANCELED', Date.now() - ONE_DAY_MS);

      await syncOrders(startTheApp());

      expect(mockEmitNotification).not.toHaveBeenCalled();
      expect(await linkedAlgoIdOf(executionId, field)).toBe(replacement.algoId);
    });
  });

  it('compares the cancellation with the start of the app in exchange time when the local clock is an hour behind', async () => {
    const { algoIdOf } = await openPositionWithBothOrders();
    await takeOffTheExchange(algoIdOf.stopLoss);
    vi.mocked(getBinanceTimeOffset).mockReturnValue(ONE_HOUR_MS);
    letTheExchangeReportTheMissingOrderAs('CANCELED', Date.now() + ONE_HOUR_MS - ONE_HOUR_MS / 2);

    await syncOrders(startTheApp());

    expect(mockEmitNotification).toHaveBeenCalledTimes(1);
  });
});
