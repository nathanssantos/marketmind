import type { AppNotificationPayload } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Wallet } from '../../db/schema';
import { binanceApiCache } from '../../services/binance/binance-api-cache';
import { logger } from '../../logging/logger';
import { PROTECTION_RETRY_DELAYS_MS } from '../../services/protection/protection-retry';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';

const SYMBOL = 'BTCUSDT';
const QUANTITY = 0.01;
const EXCHANGE_UNREACHABLE = 'Network timeout';
const CANCELS_WHILE_REPLACING = 2;
const WELL_AFTER_THE_LAST_RETRY_MS = 600_000;
const BAN_MS = 60_000;
const [FIRST_RETRY_MS, SECOND_RETRY_MS, THIRD_RETRY_MS] = PROTECTION_RETRY_DELAYS_MS;

const LEGS = {
  'stop loss': { type: 'STOP_MARKET', oldPrice: 95, newPrice: 97, title: 'Old stop loss still on the exchange', stillOpenKey: 'oldStopStillOpen', notCancelledKey: 'oldStopNotCancelled' },
  'take profit': { type: 'TAKE_PROFIT_MARKET', oldPrice: 120, newPrice: 125, title: 'Old take profit still on the exchange', stillOpenKey: 'oldTargetStillOpen', notCancelledKey: 'oldTargetNotCancelled' },
} as const;

type LegName = keyof typeof LEGS;

const LEG_NAMES: LegName[] = ['stop loss', 'take profit'];

const exchange = createFakeFuturesExchange();
const stored = vi.hoisted(() => ({ status: 'open' }));
const notifications = vi.hoisted(() => [] as Array<{ walletId: string; notification: AppNotificationPayload }>);

vi.mock('../../services/websocket', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/websocket')>()),
  getWebSocketService: () => ({
    emitNotification: (walletId: string, notification: AppNotificationPayload) => {
      notifications.push({ walletId, notification });
    },
  }),
}));

vi.mock('../../db', () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ status: stored.status }] }) }) }) },
}));

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getFuturesClient: () => exchange.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([[SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }]]),
  }),
}));

import { updateStopLossOrder, updateTakeProfitOrder } from '../../services/protection/protection-orders';

const wallet = { id: 'wallet-futures', userId: 'user-1', walletType: 'live', marketType: 'FUTURES', exchange: 'BINANCE' } as Wallet;

const replaceLeg = async (name: LegName) => {
  const { type, oldPrice, newPrice } = LEGS[name];
  const oldOrder = exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type, triggerPrice: String(oldPrice), quantity: String(QUANTITY), reduceOnly: true });
  const update = name === 'stop loss' ? updateStopLossOrder : updateTakeProfitOrder;
  await update({
    wallet,
    symbol: SYMBOL,
    side: 'LONG',
    quantity: QUANTITY,
    triggerPrice: newPrice,
    marketType: 'FUTURES',
    currentAlgoId: oldOrder.algoId,
    currentTriggerPrice: `${oldPrice}.00000000`,
    executionId: 'execution-1',
  });
  return oldOrder.algoId;
};

const pricesOnTheBook = (name: LegName) => exchange.openAlgoOrders(LEGS[name].type).map((order) => order.triggerPrice);
const cancelRetries = () => exchange.cancelRequests() - CANCELS_WHILE_REPLACING;
const stillOpenNotice = (name: LegName, orderId: string) => ({
  walletId: wallet.id,
  notification: {
    type: 'error',
    title: LEGS[name].title,
    message: `BTCUSDT: the new ${name} is in place, but the old order at ${LEGS[name].oldPrice} (id ${orderId}) could not be cancelled. The app will try again 3 times over the next few minutes.`,
    translation: { key: LEGS[name].stillOpenKey, params: { symbol: SYMBOL, orderId, price: String(LEGS[name].oldPrice) } },
  },
});

describe('an old protection order that could not be cancelled', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    exchange.reset();
    notifications.length = 0;
    stored.status = 'open';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(LEG_NAMES)('is announced and cancelled again after 5 s when it is a %s', async (name) => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    const oldOrderId = await replaceLeg(name);
    expect(pricesOnTheBook(name)).toEqual([String(LEGS[name].oldPrice), String(LEGS[name].newPrice)]);
    expect(notifications).toEqual([stillOpenNotice(name, oldOrderId)]);

    exchange.acceptCancels();
    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS - 1);
    expect(cancelRetries()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(pricesOnTheBook(name)).toEqual([String(LEGS[name].newPrice)]);

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);
    expect(cancelRetries()).toBe(1);
    expect(notifications).toHaveLength(1);
  });

  it.each(LEG_NAMES)('is announced again with the reason after the third retry fails when it is a %s', async (name) => {
    const logged = vi.spyOn(logger, 'error');
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    const oldOrderId = await replaceLeg(name);

    await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS + SECOND_RETRY_MS + THIRD_RETRY_MS - 1);
    expect(cancelRetries()).toBe(2);
    expect(notifications).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);
    expect(cancelRetries()).toBe(3);
    expect(notifications).toEqual([stillOpenNotice(name, oldOrderId), {
      walletId: wallet.id,
      notification: {
        type: 'error',
        title: LEGS[name].title,
        message: `BTCUSDT: the old ${name} order at ${LEGS[name].oldPrice} (id ${oldOrderId}) is still on the exchange after 3 more attempts. Cancel it on Binance. Reason: ${EXCHANGE_UNREACHABLE}`,
        translation: { key: LEGS[name].notCancelledKey, params: { symbol: SYMBOL, orderId: oldOrderId, price: String(LEGS[name].oldPrice), reason: EXCHANGE_UNREACHABLE } },
      },
    }]);
    expect(logged).toHaveBeenLastCalledWith(expect.objectContaining({ orderId: oldOrderId, reason: EXCHANGE_UNREACHABLE }), expect.stringContaining('still on the exchange'));
  });

  it('is not announced when the exchange says it is already gone', async () => {
    exchange.rejectCancels(new Error('Unknown order sent.'));

    await replaceLeg('stop loss');
    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(exchange.cancelRequests()).toBe(1);
    expect(notifications).toEqual([]);
  });

  it('is left alone once a retry finds it gone', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    await replaceLeg('stop loss');
    exchange.rejectCancels(new Error('Unknown order sent.'));

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(cancelRetries()).toBe(1);
    expect(notifications).toHaveLength(1);
  });

  it('is still cancelled by its id after the position is closed, and the stop of another entry is left alone', async () => {
    const stopOfAnotherEntry = exchange.placeAlgoOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_MARKET', triggerPrice: String(LEGS['stop loss'].oldPrice), quantity: String(QUANTITY), reduceOnly: true });
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    const oldOrderId = await replaceLeg('stop loss');
    stored.status = 'closed';
    exchange.acceptCancels();

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    const openIds = exchange.openAlgoOrders('STOP_MARKET').map((order) => order.algoId);
    expect(openIds).not.toContain(oldOrderId);
    expect(openIds).toContain(stopOfAnotherEntry.algoId);
    expect(openIds).toHaveLength(2);
    expect(notifications).toHaveLength(1);
  });

  it('is announced again after the last retry when the position closed in between', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    await replaceLeg('stop loss');
    stored.status = 'closed';

    await vi.advanceTimersByTimeAsync(WELL_AFTER_THE_LAST_RETRY_MS);

    expect(cancelRetries()).toBe(3);
    expect(notifications.map(({ notification }) => notification.translation?.key)).toEqual(['oldStopStillOpen', 'oldStopNotCancelled']);
  });

  it('is not cancelled again before a ban has ended', async () => {
    exchange.rejectCancels(new Error(EXCHANGE_UNREACHABLE));
    await replaceLeg('stop loss');
    const banEndsAt = Date.now() + BAN_MS;
    vi.spyOn(binanceApiCache, 'getBanExpiresIn').mockImplementation(() => Math.max(0, banEndsAt - Date.now()));

    await vi.advanceTimersByTimeAsync(BAN_MS - 1);
    expect(cancelRetries()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(cancelRetries()).toBe(1);
  });
});
