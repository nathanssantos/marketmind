import { describe, expect, it } from 'vitest';
import { isEntryFeeInQuoteAsset } from './entryFeeInQuoteAsset';

describe('isEntryFeeInQuoteAsset', () => {
  it.each([
    ['BTCUSDT', 'USDT', true],
    ['BTCUSDC', 'USDC', true],
    ['BTCUSDT_260327', 'USDT', true],
    ['BNBBTC', 'BTC', true],
    ['BTCBRL', 'BRL', true],
    ['BTCUSDT', 'BNB', false],
    ['BNBUSDT', 'BNB', false],
    ['BTCUSDC', 'USDT', false],
    ['BTCUSDT', null, true],
    ['BTCUSDT', undefined, true],
  ])('of %s paid in %s is %s', (symbol, commissionAsset, expected) => {
    expect(isEntryFeeInQuoteAsset({ symbol, commissionAsset })).toBe(expected);
  });
});
