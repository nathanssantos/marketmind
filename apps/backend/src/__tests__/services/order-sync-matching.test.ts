import { describe, expect, it } from 'vitest';
import {
  collectPendingEntryOrderIds,
  findPendingEntryOnExchange,
  protectionPriceMatchesExchange,
} from '../../services/order-sync-matching';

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
