import type { WebsocketClient } from 'binance';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';
import { cleanupTables, getTestDatabase, setupTestDatabase, teardownTestDatabase } from '../helpers/test-db';
import { createAuthenticatedUser, createTestTradeExecution, createTestWallet } from '../helpers/test-fixtures';

const SYMBOL = 'BTCUSDT';
const QUANTITY = '0.01';
const ENTRY_PRICE = '50000';
const STOP_LOSS = '48000';
const TAKE_PROFIT = '52000';
const LEVERAGE = 1;
const EVENT_TIME = 1_782_000_000_000;
const EXCHANGE_UNREACHABLE = 'Network timeout';
const REFUSAL = Object.assign(new Error('Order cancel rejected.'), { code: -4000 });

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: ENTRY_PRICE, leverage: LEVERAGE });
const { emitNotification, emitPositionUpdate, emitRiskAlert, logInfo } = vi.hoisted(() => ({
  emitNotification: vi.fn(),
  emitPositionUpdate: vi.fn(),
  emitRiskAlert: vi.fn(),
  logInfo: vi.fn(),
}));

vi.mock('../../services/binance/binance-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/binance/binance-client')>()),
  createBinanceFuturesClient: () => api.apiClient,
  createBinanceFuturesClientFromCredentials: () => api.apiClient,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.1 }]]),
  }),
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: () => ({ emitNotification, emitPositionUpdate, emitRiskAlert, emitOrderCancelled: vi.fn(), emitOrderUpdate: vi.fn() }),
}));

vi.mock('../../logging/logger', () => ({
  logger: { info: logInfo, warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
  serializeError: (error: unknown) => String(error),
}));

import { __resetAppCancelledOrdersForTests } from '../../services/executions/app-cancelled-orders';
import { cancelAllFuturesAlgoOrders, cancelFuturesAlgoOrder } from '../../services/binance/binance-futures-client';
import { encryptApiKey } from '../../services/account/encryption';
import { OrderSyncService } from '../../services/order-sync/order-sync';
import { cancelProtectionOrder } from '../../services/protection/protection-orders';
import { cancelExchangeOrder } from '../../services/user-stream/cancel-exchange-orders';
import { CANCELLED_LEG_RECHECK_MS } from '../../services/user-stream/cancelled-protection';
import { handleAlgoOrderUpdate } from '../../services/user-stream/handle-algo-update';
import { handleOrderUpdate } from '../../services/user-stream/handle-order-update';
import { cancelStoredProtectionOrders } from '../../services/user-stream/orders-after-close';
import { REFUSED_LEG_RECHECK_MS } from '../../services/user-stream/refused-order-notice';
import type { FuturesAlgoOrderUpdate, FuturesOrderUpdate, UserStreamContext } from '../../services/user-stream/types';

type Field = 'stopLoss' | 'takeProfit';

const KEYS = { stopLoss: 'stopNoLongerOnExchange', takeProfit: 'targetNoLongerOnExchange' } as const;
const PRICES = { stopLoss: STOP_LOSS, takeProfit: TAKE_PROFIT } as const;
const LINKS = { stopLoss: 'stopLossAlgoId', takeProfit: 'takeProfitAlgoId' } as const;

const noticesSent = (): unknown[] => emitNotification.mock.calls.map(([walletId, notice]) => [walletId, (notice as { translation: unknown }).translation]);

const placeProtection = (field: Field, triggerPrice: string = PRICES[field]): string =>
  api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: field === 'stopLoss' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET', triggerPrice, quantity: QUANTITY, reduceOnly: true });

describe('notice of a stop or target that leaves the exchange', () => {
  let wallet: Wallet;
  let trade: TradeExecution;
  let ctx: UserStreamContext;

  const rowOfTheTrade = async (): Promise<TradeExecution> => {
    const [stored] = await getTestDatabase().select().from(tradeExecutions).where(eq(tradeExecutions.id, trade.id));
    if (!stored) throw new Error('Trade not found');
    return stored;
  };

  const change = async (values: Partial<TradeExecution>): Promise<void> => {
    await getTestDatabase().update(tradeExecutions).set(values).where(eq(tradeExecutions.id, trade.id));
  };

  const orderOf = (field: Field): string => {
    const orderId = trade[LINKS[field]];
    if (!orderId) throw new Error(`No ${field} order on the trade`);
    return orderId;
  };

  const reportAlgo = (orderId: string, status: 'CANCELED' | 'EXPIRED'): Promise<void> =>
    handleAlgoOrderUpdate(ctx, wallet.id, {
      e: 'ALGO_UPDATE',
      E: EVENT_TIME,
      T: EVENT_TIME,
      o: { s: SYMBOL, aid: Number(orderId), X: status, o: 'STOP_MARKET', ps: 'BOTH', aq: '0' },
    } as FuturesAlgoOrderUpdate);

  const reportRegularCancel = (orderId: string): Promise<void> =>
    handleOrderUpdate(ctx, wallet.id, {
      e: 'ORDER_TRADE_UPDATE',
      E: EVENT_TIME,
      T: EVENT_TIME,
      o: { s: SYMBOL, c: 'web_1', S: 'SELL', o: 'STOP_MARKET', q: QUANTITY, ap: '0', x: 'CANCELED', X: 'CANCELED', i: Number(orderId), l: '0', z: '0', L: '0', ps: 'BOTH' },
    } as FuturesOrderUpdate);

  const cancelOnTheSiteOfTheExchange = async (field: Field): Promise<void> => {
    await api.endAlgoOrderUnfilled(orderOf(field), 'CANCELED');
    await reportAlgo(orderOf(field), 'CANCELED');
  };

  const waitForTheRecheck = (): void => {
    vi.advanceTimersByTime(CANCELLED_LEG_RECHECK_MS);
  };

  const expectNoRecheck = (): void =>
    expect(setTimeout).not.toHaveBeenCalledWith(expect.anything(), CANCELLED_LEG_RECHECK_MS);

  const expectTheRecheckToNeedNoNotice = async (): Promise<void> => {
    await vi.waitFor(() => expect(logInfo).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('needs no notice')));
    expect(noticesSent()).toEqual([]);
  };

  const syncOrders = async (): Promise<void> => {
    const [result] = await new OrderSyncService().runOnce({ autoCancelOrphans: false, autoFixMismatches: true });
    expect(result?.errors).toEqual([]);
  };

  beforeAll(setupTestDatabase);
  afterAll(teardownTestDatabase);

  beforeEach(async () => {
    await cleanupTables();
    vi.clearAllMocks();
    __resetAppCancelledOrdersForTests();
    exchange.reset();
    api.reset();
    const { user } = await createAuthenticatedUser();
    wallet = await createTestWallet({ userId: user.id, walletType: 'live', marketType: 'FUTURES', apiKey: encryptApiKey('live-key'), apiSecret: encryptApiKey('live-secret') });
    ctx = {
      connections: new Map([[wallet.id, { wsClient: { closeAll: vi.fn() } as unknown as WebsocketClient, apiClient: api.apiClient }]]),
    } as unknown as UserStreamContext;
    trade = await createTestTradeExecution({
      userId: user.id,
      walletId: wallet.id,
      symbol: SYMBOL,
      side: 'LONG',
      entryPrice: ENTRY_PRICE,
      quantity: QUANTITY,
      leverage: LEVERAGE,
      stopLoss: STOP_LOSS,
      stopLossAlgoId: placeProtection('stopLoss'),
      takeProfit: TAKE_PROFIT,
      takeProfitAlgoId: placeProtection('takeProfit'),
    });
    api.leaveOnExchange(QUANTITY);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(globalThis, 'setTimeout');
  });

  afterEach(() => {
    vi.mocked(globalThis.setTimeout).mockRestore();
    vi.useRealTimers();
  });

  describe.each<{ field: Field; other: Field }>([
    { field: 'stopLoss', other: 'takeProfit' },
    { field: 'takeProfit', other: 'stopLoss' },
  ])('the $field cancelled on the site of the exchange', ({ field, other }) => {
    it('is told once, and leaves the trade and the screen without it', async () => {
      await cancelOnTheSiteOfTheExchange(field);
      expect(noticesSent()).toEqual([]);
      waitForTheRecheck();

      await vi.waitFor(() => expect(noticesSent()).toEqual([[wallet.id, { key: KEYS[field], params: { symbol: SYMBOL, price: PRICES[field] } }]]));
      const stored = await rowOfTheTrade();
      expect(stored).toMatchObject({ status: 'open', [field]: null, [LINKS[field]]: null, [LINKS[other]]: orderOf(other) });
      expect(emitPositionUpdate).toHaveBeenLastCalledWith(wallet.id, stored);

      await syncOrders();
      await reportAlgo(orderOf(field), 'CANCELED');
      expect(emitNotification).toHaveBeenCalledTimes(1);
    });

    it('is told once when order sync sees it before the stream finishes', async () => {
      await cancelOnTheSiteOfTheExchange(field);
      await syncOrders();
      expect(emitNotification).toHaveBeenCalledTimes(1);

      waitForTheRecheck();

      await vi.waitFor(() => expect(logInfo).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('needs no notice')));
      expect(noticesSent()).toEqual([[wallet.id, { key: KEYS[field], params: { symbol: SYMBOL, price: PRICES[field] } }]]);
    });
  });

  it('is told for a stop that is a regular order', async () => {
    const orderId = api.placeRegularOrder({ issuedBy: 'hand', reduceOnly: true });
    await change({ stopLossAlgoId: null, stopLossOrderId: orderId });
    await exchange.client.cancelAlgoOrder(orderOf('stopLoss'));
    await api.endRegularOrderUnfilled(orderId, 'CANCELED');

    await reportRegularCancel(orderId);
    waitForTheRecheck();

    await vi.waitFor(() => expect(noticesSent()).toEqual([[wallet.id, { key: KEYS.stopLoss, params: { symbol: SYMBOL, price: STOP_LOSS } }]]));
    expect(await rowOfTheTrade()).toMatchObject({ stopLoss: null, stopLossOrderId: null });
  });

  it.each<[string, () => Promise<unknown>]>([
    ['the cancel of one conditional order', () => cancelFuturesAlgoOrder(api.apiClient, orderOf('stopLoss'))],
    ['a move, a resize, a merge or a removal', () => cancelProtectionOrder({ wallet, symbol: SYMBOL, marketType: 'FUTURES', algoId: orderOf('stopLoss') })],
    ['the cancel of the other leg after a fill', () => cancelExchangeOrder(api.apiClient, { symbol: SYMBOL, orderId: orderOf('stopLoss'), isAlgo: true })],
    ['the cleanup after a close', () => cancelStoredProtectionOrders(api.apiClient, trade)],
    ['the cancel of every order of the symbol', () => cancelAllFuturesAlgoOrders(api.apiClient, SYMBOL)],
  ])('says nothing when the app cancelled it itself: %s', async (_name, cancelInTheApp) => {
    await cancelInTheApp();
    expect(exchange.openAlgoOrders('STOP_MARKET')).toEqual([]);
    await reportAlgo(orderOf('stopLoss'), 'CANCELED');

    expectNoRecheck();
    await syncOrders();
    expect(noticesSent()).toEqual([]);
  });

  it('is told when the exchange refused the cancel of the app and the order was cancelled there later', async () => {
    vi.spyOn(api.apiClient, 'cancelAlgoOrder').mockRejectedValueOnce(REFUSAL);
    await expect(cancelFuturesAlgoOrder(api.apiClient, orderOf('stopLoss'))).rejects.toThrow(REFUSAL.message);

    await cancelOnTheSiteOfTheExchange('stopLoss');
    waitForTheRecheck();

    await vi.waitFor(() => expect(emitNotification).toHaveBeenCalledTimes(1));
  });

  it('says nothing when the trade closed in the meantime', async () => {
    await cancelOnTheSiteOfTheExchange('stopLoss');
    await change({ status: 'closed', closedAt: new Date(), stopLossAlgoId: null, takeProfitAlgoId: null });
    waitForTheRecheck();

    await expectTheRecheckToNeedNoNotice();
  });

  it('says nothing when the order ended because the position closed on the exchange', async () => {
    api.leaveOnExchange('0');
    await cancelOnTheSiteOfTheExchange('stopLoss');
    waitForTheRecheck();

    await expectTheRecheckToNeedNoNotice();
    expect(await rowOfTheTrade()).toMatchObject({ stopLossAlgoId: orderOf('stopLoss') });
  });

  it('says nothing when another stop took its place, which order sync links', async () => {
    await cancelOnTheSiteOfTheExchange('stopLoss');
    const replacement = placeProtection('stopLoss', '47000');
    waitForTheRecheck();
    await expectTheRecheckToNeedNoNotice();

    await syncOrders();

    expect(noticesSent()).toEqual([]);
    expect((await rowOfTheTrade()).stopLossAlgoId).toBe(replacement);
  });

  it('is left to order sync when the exchange cannot be read at the recheck', async () => {
    const positionRead = vi.spyOn(api.apiClient, 'getPositionsV3').mockRejectedValue(new Error(EXCHANGE_UNREACHABLE));
    await cancelOnTheSiteOfTheExchange('stopLoss');
    waitForTheRecheck();
    await vi.waitFor(() => expect(positionRead).toHaveBeenCalled());
    positionRead.mockRestore();
    expect(await rowOfTheTrade()).toMatchObject({ stopLossAlgoId: orderOf('stopLoss') });

    await syncOrders();

    expect(emitNotification).toHaveBeenCalledTimes(1);
  });

  it('gives only the refusal when the exchange refused the order', async () => {
    await api.endAlgoOrderUnfilled(orderOf('stopLoss'), 'EXPIRED');
    await reportAlgo(orderOf('stopLoss'), 'EXPIRED');
    await syncOrders();
    vi.advanceTimersByTime(REFUSED_LEG_RECHECK_MS);

    await vi.waitFor(() => expect(emitRiskAlert).toHaveBeenCalledTimes(1));
    expect(noticesSent()).toEqual([]);
  });
});
