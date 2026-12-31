import { describe, expect, it } from 'vitest';
import { POPULAR_STOCK_SYMBOLS } from './popularSymbols';
import { describeSymbols } from './symbolSections';

describe('describeSymbols', () => {
  it.each([true, false])('names a listed stock by its company, futures chart: %s', (isFutures) => {
    const [stock] = POPULAR_STOCK_SYMBOLS;
    if (!stock) throw new Error('no popular stock');
    expect(describeSymbols([stock.symbol], { isFutures, isStocks: true })).toEqual([stock]);
  });

  it('falls back to the pair of a coin that is not listed', () => {
    expect(describeSymbols(['ZZZUSDT'], { isFutures: true, isStocks: false })).toEqual([
      { symbol: 'ZZZUSDT', displayName: 'ZZZ / USDT', baseAsset: 'ZZZ', quoteAsset: 'USDT' },
    ]);
  });
});
