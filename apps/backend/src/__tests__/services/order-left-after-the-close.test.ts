import type { AppNotificationPayload } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeExecution } from '../../db/schema';
import { PROTECTION_RETRY_DELAYS_MS } from '../../services/protection/protection-retry';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeFuturesStreamApi } from '../helpers/fake-futures-stream-api';

const SYMBOL = 'BTCUSDT';
const EXCHANGE_UNREACHABLE = 'Network timeout';
const QUICK_ATTEMPTS_MS = 300;
const WELL_AFTER_THE_LAST_RETRY_MS = 600_000;
const [FIRST_RETRY_MS] = PROTECTION_RETRY_DELAYS_MS;

const exchange = createFakeFuturesExchange();
const api = createFakeFuturesStreamApi({ exchange, symbol: SYMBOL, entryPrice: '100', leverage: 1 });
const notices = vi.hoisted(() => [] as AppNotificationPayload[]);
const aliveEntries = vi.hoisted(() => ({ linked: [] as Array<{ id: string }>, readable: true }));

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({
    emitNotification: (_walletId: string, notice: AppNotificationPayload) => {
      notices.push(notice);
    },
  }),
}));

vi.mock('../../db', () => ({
  db: { select: () => ({ from: () => ({ where: async () => {
    if (!aliveEntries.readable) throw new Error('Connection terminated');
    return aliveEntries.linked;
  } }) }) },
}));

import { cancelOrdersAfterClose, cancelStoredProtectionOrders } from '../../services/user-stream/orders-after-close';

const openOrderIds = (): string[] => [...exchange.openAlgoOrders('STOP_MARKET'), ...exchange.openAlgoOrders('TAKE_PROFIT_MARKET')].map((order) => order.algoId);

const closedEntry = () => {
  const place = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: string) =>
    api.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice, quantity: '0.003', reduceOnly: true });
  return {
    id: 'execution-1', walletId: 'wallet-1', symbol: SYMBOL, stopLoss: '95.00000000', takeProfit: '120.00000000',
    stopLossAlgoId: place('STOP_MARKET', '95'), takeProfitAlgoId: place('TAKE_PROFIT_MARKET', '120'), stopLossOrderId: null, takeProfitOrderId: null,
  } as TradeExecution;
};

const cancelUntilTheQuickAttemptsEnd = async (entry: TradeExecution): Promise<void> => {
  const cancelled = cancelStoredProtectionOrders(api.apiClient, entry);
  await vi.advanceTimersByTimeAsync(QUICK_ATTEMPTS_MS);
  await cancelled;
};

describe('stop and target of a closed entry that could not be cancelled', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    exchange.reset();
    api.reset();
    notices.length = 0;
    aliveEntries.linked = [];
    aliveEntries.readable = true;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('are cancelled after 5 s without any notice when the exchange answers again', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    await cancelUntilTheQuickAttemptsEnd(closedEntry());
    expect(openOrderIds()).toHaveLength(2);
    exchange.acceptCancels();

    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS);
    expect(openOrderIds()).toEqual([]);

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);
    expect(notices).toEqual([]);
  });

  it('are announced one by one when the 5 s retry fails too', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    const entry = closedEntry();
    await cancelUntilTheQuickAttemptsEnd(entry);

    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS - 1);
    expect(notices).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(notices).toEqual([
      {
        type: 'error',
        title: 'Order left after the close',
        message: `BTCUSDT: the position is closed, but its stop loss order at 95 (id ${entry.stopLossAlgoId}) could not be cancelled. The app will keep trying for a few minutes. Do not open another position on BTCUSDT before it is gone.`,
        translation: { key: 'stopLeftAfterClose', params: { symbol: SYMBOL, orderId: entry.stopLossAlgoId, price: '95' } },
      },
      {
        type: 'error',
        title: 'Order left after the close',
        message: `BTCUSDT: the position is closed, but its take profit order at 120 (id ${entry.takeProfitAlgoId}) could not be cancelled. The app will keep trying for a few minutes. Do not open another position on BTCUSDT before it is gone.`,
        translation: { key: 'targetLeftAfterClose', params: { symbol: SYMBOL, orderId: entry.takeProfitAlgoId, price: '120' } },
      },
    ]);
  });

  it('are announced once more, with the reason, after the last retry', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    await cancelUntilTheQuickAttemptsEnd(closedEntry());

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(notices.map(({ translation }) => translation?.key)).toEqual(['stopLeftAfterClose', 'targetLeftAfterClose', 'oldStopNotCancelled', 'oldTargetNotCancelled']);
    expect(notices.at(-1)?.message).toContain(EXCHANGE_UNREACHABLE);
  });

  it('are left alone when the exchange no longer has them', async () => {
    const entry = closedEntry();
    for (const orderId of openOrderIds()) await exchange.client.cancelAlgoOrder(orderId);
    await cancelUntilTheQuickAttemptsEnd(entry);

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(api.cancelRequestsReceived()).toHaveLength(2);
    expect(notices).toEqual([]);
  });

  it('never take the stop of another entry with them', async () => {
    const other = closedEntry();
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    await cancelUntilTheQuickAttemptsEnd(closedEntry());
    exchange.acceptCancels();

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(openOrderIds()).toEqual([other.stopLossAlgoId, other.takeProfitAlgoId]);
  });

  it('are announced once per order when two closes try to cancel the same ones', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    const entry = closedEntry();
    await cancelUntilTheQuickAttemptsEnd(entry);
    await cancelUntilTheQuickAttemptsEnd(entry);

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(notices).toHaveLength(4);
  });

  it('are not touched while another open entry uses the same ones', async () => {
    aliveEntries.linked = [{ id: 'entry-that-stays-open' }];

    await cancelUntilTheQuickAttemptsEnd(closedEntry());
    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(openOrderIds()).toHaveLength(2);
    expect(exchange.cancelRequests()).toBe(0);
  });

  it('are cancelled at the retry when the entries could not be read at first', async () => {
    aliveEntries.readable = false;
    await cancelUntilTheQuickAttemptsEnd(closedEntry());
    expect(openOrderIds()).toHaveLength(2);
    aliveEntries.readable = true;

    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS);

    expect(openOrderIds()).toEqual([]);
    expect(notices).toEqual([]);
  });

  it('are left alone once they protect a newer entry', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    await cancelUntilTheQuickAttemptsEnd(closedEntry());
    exchange.acceptCancels();
    aliveEntries.linked = [{ id: 'newer-entry' }];

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(openOrderIds()).toHaveLength(2);
    expect(notices).toEqual([]);
  });

  it('are read once when a retry finds them gone, and nothing is announced', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    const entry = closedEntry();
    await cancelUntilTheQuickAttemptsEnd(entry);
    exchange.acceptCancels();
    await api.fireAlgoOrder(entry.stopLossAlgoId ?? '', '0.003');
    const stateRead = vi.spyOn(api.apiClient, 'getAlgoOrder');

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(stateRead.mock.calls).toEqual([[{ algoId: Number(entry.stopLossAlgoId) }]]);
    expect(notices).toEqual([]);
  });

  describe('orders that are neither stop nor target', () => {
    const orderLeft = (price: string | null) => ({ symbol: SYMBOL, orderId: api.placeRegularOrder({ issuedBy: 'hand' }), isAlgo: false, leg: null, price });

    const announceAll = async (price: string | null) => {
      const order = orderLeft(price);
      exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
      const cancelled = cancelOrdersAfterClose({ apiClient: api.apiClient, walletId: 'wallet-1', symbol: SYMBOL, orders: [order], closedEntryIds: [], isCloseConfirmed: true });
      await vi.advanceTimersByTimeAsync(QUICK_ATTEMPTS_MS + WELL_AFTER_THE_LAST_RETRY_MS);
      await cancelled;
      return order.orderId;
    };

    it('are announced as an order, with the price', async () => {
      const orderId = await announceAll('88.50000000');

      expect(notices).toEqual([
        {
          type: 'error',
          title: 'Order left after the close',
          message: `BTCUSDT: the position is closed, but an order at 88.5 (id ${orderId}) could not be cancelled. The app will keep trying for a few minutes. Do not open another position on BTCUSDT before it is gone.`,
          translation: { key: 'orderLeftAfterClose', params: { symbol: SYMBOL, orderId, price: '88.5' } },
        },
        {
          type: 'error',
          title: 'Order not cancelled',
          message: `BTCUSDT: the order ${orderId} at 88.5 is still on the exchange after the last attempt. Cancel it on the exchange. Reason: ${EXCHANGE_UNREACHABLE}`,
          translation: { key: 'orderNotCancelled', params: { symbol: SYMBOL, orderId, price: '88.5', reason: EXCHANGE_UNREACHABLE } },
        },
      ]);
    });

    it('are announced without any price when they have none', async () => {
      const orderId = await announceAll(null);

      expect(notices.map(({ translation }) => translation)).toEqual([
        { key: 'orderLeftAfterCloseUnpriced', params: { symbol: SYMBOL, orderId } },
        { key: 'orderNotCancelledUnpriced', params: { symbol: SYMBOL, orderId, reason: EXCHANGE_UNREACHABLE } },
      ]);
      expect(notices.map(({ message }) => message).join()).not.toContain(' at ');
    });
  });
});
