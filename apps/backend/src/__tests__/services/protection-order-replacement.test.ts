import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Wallet } from '../../db/schema';
import { createFakeSpotExchange } from '../helpers/fake-spot-exchange';

const SYMBOL = 'BTCUSDT';
const HELD_QUANTITY = 0.5;
const CURRENT_STOP = 95;
const MOVED_STOP = 97;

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

import { updateStopLossOrder } from '../../services/protection-orders';

const spotWallet = { id: 'wallet-spot', userId: 'user-1', walletType: 'live', marketType: 'SPOT', exchange: 'BINANCE' } as Wallet;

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
  });
});
