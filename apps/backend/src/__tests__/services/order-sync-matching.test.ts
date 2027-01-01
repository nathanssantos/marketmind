import { describe, expect, it } from 'vitest';
import {
  canOnlyClosePosition,
  collectPendingEntryOrderIds,
  collectProtectionAlgoOrderIds,
  collectTicketOrderIds,
  findPendingEntryOnExchange,
  isAppOwnAlgoOrder,
  isConditionalOrderType,
  protectionPriceMatchesExchange,
} from '../../services/order-sync/order-sync-matching';

const BTC_TICK_SIZE = 0.1;
const ALTCOIN_TICK_SIZE = 0.0001;

describe('collectPendingEntryOrderIds', () => {
  it('keeps every entry order id and drops executions without one', () => {
    const ids = collectPendingEntryOrderIds([
      { entryOrderId: '3000000411' },
      { entryOrderId: null },
      { entryOrderId: '8389765000123' },
    ]);

    expect([...ids]).toEqual(['3000000411', '8389765000123']);
  });

  it('is empty when no execution is pending', () => {
    expect(collectPendingEntryOrderIds([]).size).toBe(0);
  });
});

describe('protectionPriceMatchesExchange', () => {
  it('matches a stored price the exchange holds rounded to the same tick', () => {
    expect(protectionPriceMatchesExchange({ storedPrice: 49123.456789, exchangeTriggerPrice: 49123.5, tickSize: BTC_TICK_SIZE })).toBe(true);
    expect(protectionPriceMatchesExchange({ storedPrice: 49123.44, exchangeTriggerPrice: 49123.4, tickSize: BTC_TICK_SIZE })).toBe(true);
  });

  it('does not match when the exchange holds the neighbouring tick', () => {
    expect(protectionPriceMatchesExchange({ storedPrice: 49123.456789, exchangeTriggerPrice: 49123.4, tickSize: BTC_TICK_SIZE })).toBe(false);
    expect(protectionPriceMatchesExchange({ storedPrice: 49123.456789, exchangeTriggerPrice: 49123.6, tickSize: BTC_TICK_SIZE })).toBe(false);
  });

  it('does not match a trigger price moved to another level', () => {
    expect(protectionPriceMatchesExchange({ storedPrice: 49123.456789, exchangeTriggerPrice: 48000, tickSize: BTC_TICK_SIZE })).toBe(false);
  });

  it('does not match a missing stored price against a live trigger price', () => {
    expect(protectionPriceMatchesExchange({ storedPrice: 0, exchangeTriggerPrice: 48000, tickSize: BTC_TICK_SIZE })).toBe(false);
  });

  it('compares on the tick of a symbol with a small tick size', () => {
    expect(protectionPriceMatchesExchange({ storedPrice: 1.23456, exchangeTriggerPrice: 1.2346, tickSize: ALTCOIN_TICK_SIZE })).toBe(true);
    expect(protectionPriceMatchesExchange({ storedPrice: 1.23456, exchangeTriggerPrice: 1.2345, tickSize: ALTCOIN_TICK_SIZE })).toBe(false);
  });

  it.each([undefined, 0, Number.NaN, -0.1])('falls back to an exact comparison when the tick size is %s', (tickSize) => {
    expect(protectionPriceMatchesExchange({ storedPrice: 49123.456789, exchangeTriggerPrice: 49123.5, tickSize })).toBe(false);
    expect(protectionPriceMatchesExchange({ storedPrice: 49123.5, exchangeTriggerPrice: 49123.5, tickSize })).toBe(true);
  });
});

describe('findPendingEntryOnExchange', () => {
  const regularOrders = [{ orderId: '8389765000123', status: 'NEW' }];
  const algoOrders = [{ algoId: '3000000411', algoStatus: 'NEW' }];

  it('finds a limit entry among the regular orders', () => {
    expect(findPendingEntryOnExchange({ entryOrderId: '8389765000123', regularOrders, algoOrders })).toEqual({ source: 'regular', status: 'NEW' });
  });

  it('finds a conditional entry among the algo orders', () => {
    expect(findPendingEntryOnExchange({ entryOrderId: '3000000411', regularOrders, algoOrders })).toEqual({ source: 'algo', status: 'NEW' });
  });

  it('reports an entry that is on neither list as missing', () => {
    expect(findPendingEntryOnExchange({ entryOrderId: '555', regularOrders, algoOrders })).toBeNull();
  });
});

describe('isConditionalOrderType', () => {
  it.each(['STOP_MARKET', 'TAKE_PROFIT_MARKET'])('is true for %s', (type) => {
    expect(isConditionalOrderType(type)).toBe(true);
  });

  it.each(['LIMIT', 'MARKET', '', null, undefined])('is false for %s', (type) => {
    expect(isConditionalOrderType(type)).toBe(false);
  });
});

describe('collectProtectionAlgoOrderIds', () => {
  it('keeps the stop loss and take profit algo ids of every open execution', () => {
    const ids = collectProtectionAlgoOrderIds([
      { stopLossAlgoId: '501', takeProfitAlgoId: '502' },
      { stopLossAlgoId: null, takeProfitAlgoId: '602' },
      { stopLossAlgoId: null, takeProfitAlgoId: null },
    ]);

    expect([...ids]).toEqual(['501', '502', '602']);
  });
});

describe('collectTicketOrderIds', () => {
  it('keeps the conditional rows that are still NEW', () => {
    const ids = collectTicketOrderIds([
      { orderId: '801', type: 'STOP_MARKET', status: 'NEW' },
      { orderId: '802', type: 'TAKE_PROFIT_MARKET', status: 'NEW' },
      { orderId: '803', type: 'STOP_MARKET', status: 'CANCELED' },
      { orderId: '804', type: 'STOP_MARKET', status: 'FILLED' },
      { orderId: '805', type: 'LIMIT', status: 'NEW' },
      { orderId: '806', status: 'NEW' },
      { orderId: '807', type: 'STOP_MARKET' },
    ]);

    expect([...ids]).toEqual(['801', '802']);
  });
});

describe('isAppOwnAlgoOrder', () => {
  const own = {
    protectionAlgoOrderIds: new Set(['501']),
    pendingEntryOrderIds: new Set(['411']),
    ticketOrderIds: new Set(['801']),
    symbolsWithPosition: new Set(['BTCUSDT']),
  };

  it('owns the stop loss or take profit of an open execution with or without a position', () => {
    expect(isAppOwnAlgoOrder({ algoId: '501', symbol: 'BTCUSDT' }, own)).toBe(true);
    expect(isAppOwnAlgoOrder({ algoId: '501', symbol: 'ETHUSDT' }, own)).toBe(true);
  });

  it('owns the entry order of a pending execution with or without a position', () => {
    expect(isAppOwnAlgoOrder({ algoId: '411', symbol: 'BTCUSDT' }, own)).toBe(true);
    expect(isAppOwnAlgoOrder({ algoId: '411', symbol: 'ETHUSDT' }, own)).toBe(true);
  });

  it('owns a ticket order only while its symbol has a position', () => {
    expect(isAppOwnAlgoOrder({ algoId: '801', symbol: 'BTCUSDT' }, own)).toBe(true);
    expect(isAppOwnAlgoOrder({ algoId: '801', symbol: 'ETHUSDT' }, own)).toBe(false);
  });

  it('does not own an order no execution and no row refers to', () => {
    expect(isAppOwnAlgoOrder({ algoId: '999', symbol: 'BTCUSDT' }, own)).toBe(false);
  });
});

describe('canOnlyClosePosition', () => {
  const sellThatReduces = { side: 'SELL' as const, reduceOnly: true, closePosition: false };
  const buyThatReduces = { side: 'BUY' as const, reduceOnly: true, closePosition: false };
  const sellThatClosesAll = { side: 'SELL' as const, reduceOnly: false, closePosition: true };
  const sellThatCanOpen = { side: 'SELL' as const, reduceOnly: false, closePosition: false };

  it('accepts a reduce-only or close-position order on the side that closes the position', () => {
    expect(canOnlyClosePosition(sellThatReduces, 'LONG')).toBe(true);
    expect(canOnlyClosePosition(sellThatClosesAll, 'LONG')).toBe(true);
    expect(canOnlyClosePosition(buyThatReduces, 'SHORT')).toBe(true);
  });

  it('rejects an order on the side that opens the position', () => {
    expect(canOnlyClosePosition(buyThatReduces, 'LONG')).toBe(false);
    expect(canOnlyClosePosition(sellThatReduces, 'SHORT')).toBe(false);
    expect(canOnlyClosePosition(sellThatClosesAll, 'SHORT')).toBe(false);
  });

  it('rejects an order that is neither reduce-only nor close-position', () => {
    expect(canOnlyClosePosition(sellThatCanOpen, 'LONG')).toBe(false);
  });
});
