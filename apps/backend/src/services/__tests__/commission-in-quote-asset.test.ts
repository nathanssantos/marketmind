import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  feeInQuoteAsset,
  forgetCommissionPrices,
  PRICE_READ_TIMEOUT_MS,
  PRICE_RETRY_AFTER_FAILURE_MS,
  quoteAssetOfFuturesSymbol,
  storedEntryFeeInQuoteAsset,
  sumCommissionsAsPaid,
  sumCommissionsInQuoteAsset,
} from '../wallets/commission-in-quote-asset';

const NOW = Date.UTC(2026, 0, 15, 12, 10, 30);
const FILL_TIME = Date.UTC(2026, 0, 15, 12, 5, 42);
const FILL_MINUTE = Date.UTC(2026, 0, 15, 12, 5);
const DECIMALS = 10;

const getKlines = vi.fn();
const client = { getKlines } as unknown as Parameters<typeof sumCommissionsInQuoteAsset>[0]['client'];
const candle = (openTime: number, close: string) => [openTime, '1', '2', '0.5', close];
const bnb = (amount: number, time = FILL_TIME) => ({ amount, asset: 'BNB', time });

const convert = (commissions: Parameters<typeof sumCommissionsInQuoteAsset>[0]['commissions'], symbol = 'BTCUSDT') =>
  sumCommissionsInQuoteAsset({ client, symbol, commissions });

describe('commissions in the quote asset of the symbol', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    forgetCommissionPrices();
    getKlines.mockReset().mockResolvedValue([candle(FILL_MINUTE, '600')]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['BTCUSDT', 'USDT'],
    ['BTCUSDC', 'USDC'],
    ['ETHBTC', 'BTC'],
    ['BTCUSDT_260327', 'USDT'],
  ])('%s is quoted in %s', (symbol, asset) => {
    expect(quoteAssetOfFuturesSymbol(symbol)).toBe(asset);
  });

  it('are summed without reading a price when they were paid in the quote asset', async () => {
    const total = await convert([{ amount: 0.1, asset: 'USDT', time: FILL_TIME }, { amount: 0.2, asset: 'USDT', time: FILL_TIME }]);

    expect(total.amount).toBeCloseTo(0.3, DECIMALS);
    expect(total).toMatchObject({ asset: 'USDT', unconverted: null });
    expect(getKlines).not.toHaveBeenCalled();
  });

  it.each([['BTCUSDT', 'BNBUSDT', 'USDT'], ['BTCUSDC', 'BNBUSDC', 'USDC']])('of %s paid in BNB use the close of the fill minute of %s', async (symbol, pair, asset) => {
    const total = await convert([bnb(0.001)], symbol);

    expect(getKlines).toHaveBeenCalledWith({ symbol: pair, interval: '1m', startTime: FILL_MINUTE, limit: 1 });
    expect(total.amount).toBeCloseTo(0.6, DECIMALS);
    expect(total).toMatchObject({ asset, unconverted: null });
  });

  it('add up when one order paid part in BNB and part in the quote asset', async () => {
    const total = await convert([bnb(0.001), { amount: 0.4, asset: 'USDT', time: FILL_TIME }]);

    expect(total.amount).toBeCloseTo(1, DECIMALS);
  });

  it('read the price of one minute once for trades filled together', async () => {
    await Promise.all([convert([bnb(0.001), bnb(0.002)]), convert([bnb(0.003)])]);

    expect(getKlines).toHaveBeenCalledTimes(1);
  });

  it('read the price again after the minute of the fill is over', async () => {
    vi.setSystemTime(FILL_TIME);
    await convert([bnb(0.001)]);
    vi.setSystemTime(NOW);
    await convert([bnb(0.001)]);

    expect(getKlines).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['the read fails', () => getKlines.mockRejectedValue(new Error('exchange unavailable'))],
    ['the exchange has no candle', () => getKlines.mockResolvedValue([])],
    ['the exchange answers with a later candle', () => getKlines.mockResolvedValue([candle(FILL_MINUTE + 60_000, '600')])],
  ])('stay out of the sum and are reported as paid when %s', async (_reason, arrange) => {
    arrange();

    const total = await convert([bnb(0.001), bnb(0.002), { amount: 0.4, asset: 'USDT', time: FILL_TIME }]);

    expect(total.amount).toBeCloseTo(0.4, DECIMALS);
    expect(total.unconverted?.asset).toBe('BNB');
    expect(total.unconverted?.amount).toBeCloseTo(0.003, DECIMALS);
  });

  it('give up on a price that does not arrive in time', async () => {
    getKlines.mockReturnValue(new Promise(() => undefined));
    const total = convert([bnb(0.001)]);

    await vi.advanceTimersByTimeAsync(PRICE_READ_TIMEOUT_MS);

    expect((await total).unconverted).toEqual({ amount: 0.001, asset: 'BNB' });
  });

  it('ask for a price that failed only after a pause', async () => {
    getKlines.mockRejectedValueOnce(new Error('exchange unavailable'));
    await convert([bnb(0.001)]);
    await convert([bnb(0.001)]);
    expect(getKlines).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW + PRICE_RETRY_AFTER_FAILURE_MS);

    expect((await convert([bnb(0.001)])).unconverted).toBeNull();
    expect(getKlines).toHaveBeenCalledTimes(2);
  });

  it('stay out of the sum when paid in an asset the app does not convert', async () => {
    const total = await convert([{ amount: 5, asset: 'BFUSD', time: FILL_TIME }]);

    expect(total).toEqual({ amount: 0, asset: 'USDT', unconverted: { amount: 5, asset: 'BFUSD' } });
    expect(getKlines).not.toHaveBeenCalled();
  });

  it.each([
    [{ amount: 2, asset: 'USDT' }, 2],
    [{ amount: 2, asset: null }, 2],
    [{ amount: 2, asset: 'BNB' }, 0],
  ])('a stored fee of %o counts as %d', (fee, counted) => {
    expect(feeInQuoteAsset('BTCUSDT', fee)).toBe(counted);
    expect(storedEntryFeeInQuoteAsset({ symbol: 'BTCUSDT', entryFee: String(fee.amount), commissionAsset: fee.asset })).toBe(counted);
  });

  it('as paid never mix two assets in one amount', () => {
    expect(sumCommissionsAsPaid('BTCUSDT', [{ amount: 0.25, asset: 'USDT' }, { amount: 0.5, asset: 'BNB' }, { amount: 0.5, asset: 'BNB' }]))
      .toEqual({ amount: 1, asset: 'BNB' });
    expect(sumCommissionsAsPaid('BTCUSDT', [{ amount: 0.25, asset: 'USDT' }])).toEqual({ amount: 0.25, asset: 'USDT' });
  });
});
