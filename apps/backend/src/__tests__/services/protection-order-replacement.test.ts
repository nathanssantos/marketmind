import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Wallet } from '../../db/schema';
import { createFakeFuturesExchange } from '../helpers/fake-futures-exchange';
import { createFakeSpotExchange } from '../helpers/fake-spot-exchange';

const SYMBOL = 'BTCUSDT';
const HELD_QUANTITY = 0.5;
const CURRENT_STOP = 95;
const MOVED_STOP = 97;
const CURRENT_TARGET = 120;
const MOVED_TARGET = 125;
const SMALL_TICK_SYMBOL = '1000PEPEUSDT';
const SMALL_TICK = 0.0000001;
const SMALL_TICK_STOP = 0.0098765;
const SMALL_TICK_QUANTITY = 1500;

const spot = createFakeSpotExchange();
const futures = createFakeFuturesExchange();

vi.mock('../../exchange', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../exchange')>()),
  getSpotClient: () => spot.client,
  getFuturesClient: () => futures.client,
}));

vi.mock('../../services/auto-trading/min-notional-filter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/auto-trading/min-notional-filter')>()),
  getMinNotionalFilterService: () => ({
    getSymbolFilters: async () => new Map([
      [SYMBOL, { minNotional: 5, minQty: 0.001, stepSize: 0.001, tickSize: 0.001 }],
      [SMALL_TICK_SYMBOL, { minNotional: 5, minQty: 1, stepSize: 1, tickSize: SMALL_TICK }],
    ]),
  }),
}));

import { createStopLossOrder, updateStopLossOrder, updateTakeProfitOrder } from '../../services/protection/protection-orders';

const spotWallet = { id: 'wallet-spot', userId: 'user-1', walletType: 'live', marketType: 'SPOT', exchange: 'BINANCE' } as Wallet;
const futuresWallet = { id: 'wallet-futures', userId: 'user-1', walletType: 'live', marketType: 'FUTURES', exchange: 'BINANCE' } as Wallet;

const settleWithTimers = async <T>(operation: Promise<T>): Promise<T> => {
  const settled = operation.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  const outcome = await settled;
  if ('error' in outcome) throw outcome.error;
  return outcome.value;
};

describe('replacing a protection order', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    spot.reset();
    futures.reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('on spot, where a resting stop locks the coins it would sell', () => {
    it('moves a stop whose coins are all locked by the current stop', async () => {
      spot.holdBaseAsset(HELD_QUANTITY);
      const currentStop = spot.placeOrder({ symbol: SYMBOL, side: 'SELL', type: 'STOP_LOSS_LIMIT', quantity: HELD_QUANTITY, stopPrice: CURRENT_STOP, price: CURRENT_STOP });

      const moved = await settleWithTimers(updateStopLossOrder({
        wallet: spotWallet,
        symbol: SYMBOL,
        side: 'LONG',
        quantity: HELD_QUANTITY,
        triggerPrice: MOVED_STOP,
        marketType: 'SPOT',
        currentOrderId: currentStop.orderId,
      }));

      const restingStops = spot.openOrders('STOP_LOSS_LIMIT');
      expect(restingStops.map((order) => order.stopPrice)).toEqual([MOVED_STOP]);
      expect(moved.orderId).toBe(restingStops[0]?.orderId);
      expect(moved.orderId).not.toBe(currentStop.orderId);
      expect(moved.isAlgoOrder).toBe(false);
    });

    it('moves a target whose coins are all locked by the current target', async () => {
      spot.holdBaseAsset(HELD_QUANTITY);
      const currentTarget = spot.placeOrder({ symbol: SYMBOL, side: 'SELL', type: 'TAKE_PROFIT_LIMIT', quantity: HELD_QUANTITY, stopPrice: CURRENT_TARGET, price: CURRENT_TARGET });

      const moved = await settleWithTimers(updateTakeProfitOrder({
        wallet: spotWallet,
        symbol: SYMBOL,
        side: 'LONG',
        quantity: HELD_QUANTITY,
        triggerPrice: MOVED_TARGET,
        marketType: 'SPOT',
        currentOrderId: currentTarget.orderId,
      }));

      const restingTargets = spot.openOrders('TAKE_PROFIT_LIMIT');
      expect(restingTargets.map((order) => order.stopPrice)).toEqual([MOVED_TARGET]);
      expect(moved.orderId).toBe(restingTargets[0]?.orderId);
      expect(moved.orderId).not.toBe(currentTarget.orderId);
      expect(moved.isAlgoOrder).toBe(false);
    });
  });

  describe('on a futures symbol whose tick is below 0.000001', () => {
    it('sends the stop price with its decimals', async () => {
      await settleWithTimers(createStopLossOrder({
        wallet: futuresWallet,
        symbol: SMALL_TICK_SYMBOL,
        side: 'LONG',
        quantity: SMALL_TICK_QUANTITY,
        triggerPrice: SMALL_TICK_STOP,
        marketType: 'FUTURES',
      }));

      expect(futures.openAlgoOrders('STOP_MARKET').map((order) => [order.triggerPrice, order.quantity])).toEqual([['0.0098765', '1500']]);
    });
  });
});
