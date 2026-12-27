import { describe, expect, it } from 'vitest';
import { entriesClosedTogether, totalQuantityOf, type ClosableEntry } from './entriesClosedTogether';

const entry = (id: string, overrides: Partial<ClosableEntry> = {}): ClosableEntry => ({
  id,
  symbol: 'BTCUSDT',
  side: 'LONG',
  status: 'open',
  quantity: '0.10000000',
  marketType: 'FUTURES',
  ...overrides,
});

const LIVE = { walletType: 'live', exchange: 'BINANCE' };

const idsClosedWithTheFirst = (entries: ClosableEntry[], wallet: Parameters<typeof entriesClosedTogether>[2]) =>
  entriesClosedTogether(entries, entries[0]!.id, wallet).map(({ id }) => id);

describe('entriesClosedTogether', () => {
  it('returns only the open futures entries on the same symbol and side', () => {
    const entries = [
      entry('a'),
      entry('b'),
      entry('other-side', { side: 'SHORT' }),
      entry('other-symbol', { symbol: 'ETHUSDT' }),
      entry('resting', { status: 'pending' }),
      entry('done', { status: 'closed' }),
      entry('spot', { marketType: 'SPOT' }),
    ];

    expect(idsClosedWithTheFirst(entries, LIVE)).toEqual(['a', 'b']);
  });

  it.each([
    ['a paper wallet', { walletType: 'paper', exchange: 'BINANCE' }],
    ['a wallet without a type', { walletType: null, exchange: 'BINANCE' }],
    ['an Interactive Brokers wallet', { walletType: 'live', exchange: 'INTERACTIVE_BROKERS' }],
    ['no wallet', null],
  ])('returns only the entry itself on %s', (_name, wallet) => {
    expect(idsClosedWithTheFirst([entry('a'), entry('b')], wallet)).toEqual(['a']);
  });

  it('returns only the entry itself on spot', () => {
    expect(idsClosedWithTheFirst([entry('a', { marketType: 'SPOT' }), entry('b', { marketType: 'SPOT' })], LIVE)).toEqual(['a']);
  });

  it('returns nothing for an entry that is not in the list', () => {
    expect(entriesClosedTogether([entry('a')], 'missing', LIVE)).toEqual([]);
  });
});

describe('totalQuantityOf', () => {
  it('adds the quantities without the float noise', () => {
    expect(totalQuantityOf([entry('a'), entry('b', { quantity: '0.20000000' })])).toBe('0.3');
  });

  it('keeps the stored text of a single entry', () => {
    expect(totalQuantityOf([entry('a')])).toBe('0.10000000');
  });
});
