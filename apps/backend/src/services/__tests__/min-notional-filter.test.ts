import { beforeEach, describe, expect, it, vi } from 'vitest';

const withRetryFetch = vi.fn();

vi.mock('../binance/retry', () => ({ withRetryFetch }));
vi.mock('../../logging/logger', () => ({ logger: { trace: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const { MinNotionalFilterService } = await import('../auto-trading/min-notional-filter');

const filtersOf = (symbol: string, minQty: string, notional: string) => ({
  symbol,
  status: 'TRADING',
  contractType: 'PERPETUAL',
  quoteAsset: 'USDT',
  filters: [
    { filterType: 'LOT_SIZE', minQty, stepSize: minQty },
    { filterType: 'MIN_NOTIONAL', notional },
    { filterType: 'PRICE_FILTER', tickSize: '0.01' },
  ],
});

const ANSWERS = {
  exchangeInfo: { symbols: [filtersOf('BTCUSDT', '0.001', '5'), filtersOf('CHEAPUSDT', '1', '5')] },
  ticker: [{ symbol: 'BTCUSDT', price: '50000' }, { symbol: 'CHEAPUSDT', price: '0.5' }],
};

const affordableWith = (walletBalance: number, positionSizePercent: number) =>
  new MinNotionalFilterService().affordableSymbols({
    symbols: ['BTCUSDT', 'CHEAPUSDT'], walletBalance, positionSizePercent, marketType: 'FUTURES',
  });

describe('affordableSymbols', () => {
  beforeEach(() => {
    withRetryFetch.mockImplementation((url: string) => Promise.resolve({
      ok: true,
      json: () => Promise.resolve(url.includes('exchangeInfo') ? ANSWERS.exchangeInfo : ANSWERS.ticker),
    }));
  });

  it('leaves out a coin whose smallest order costs more than the robot puts in one order', async () => {
    await expect(affordableWith(100, 10)).resolves.toEqual({
      eligibleSymbols: ['CHEAPUSDT'], excludedSymbols: ['BTCUSDT'], orderValue: 10,
    });
  });

  it('keeps every coin when one order covers the largest minimum', async () => {
    await expect(affordableWith(1000, 10)).resolves.toMatchObject({ excludedSymbols: [], orderValue: 100 });
  });

  it('leaves out every coin when one order is below the smallest minimum', async () => {
    await expect(affordableWith(40, 10)).resolves.toMatchObject({ eligibleSymbols: [], orderValue: 4 });
  });
});
