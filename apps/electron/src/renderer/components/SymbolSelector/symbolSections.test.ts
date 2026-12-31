import { describe, expect, it } from 'vitest';
import { POPULAR_SYMBOLS } from './popularSymbols';
import { describeSymbols } from './symbolSections';

describe('describeSymbols', () => {
  it('names a popular coin as it is listed', () => {
    const [coin] = POPULAR_SYMBOLS;
    if (!coin) throw new Error('no popular coin');
    expect(describeSymbols([coin.symbol])).toEqual([coin]);
  });

  it('falls back to the pair of a coin that is not listed', () => {
    expect(describeSymbols(['ZZZUSDT'])).toEqual([
      { symbol: 'ZZZUSDT', displayName: 'ZZZ / USDT', baseAsset: 'ZZZ', quoteAsset: 'USDT' },
    ]);
  });
});
