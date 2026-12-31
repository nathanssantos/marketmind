import { INTERVAL_MS } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf } from '../../../__tests__/helpers/candles';

const { fetchKlines, prefetch } = vi.hoisted(() => ({ fetchKlines: vi.fn(), prefetch: vi.fn() }));
vi.mock('../kline-fetcher', async () => {
  const { INTERVAL_MS: intervals } = await vi.importActual<typeof import('@marketmind/types')>('@marketmind/types');
  return {
    fetchKlinesFromDbWithBackfill: fetchKlines,
    getIntervalMs: (interval: keyof typeof intervals) => intervals[interval],
  };
});
vi.mock('../../klines/kline-prefetch', () => ({ prefetchKlines: prefetch }));

import { EntryFilterCandles } from '../entry-filter-candles';

const START = Date.UTC(2024, 0, 1);
const WARMUP_START = START - 500 * INTERVAL_MS['4h'];
const PERIOD = { startDate: '2024-01-01', endDate: '2024-02-01' };
const ETH_1H = { symbol: 'ETHUSDT', interval: '1h', marketType: 'FUTURES' as const };
const reachingBackTo = (firstOpenTime: number) => candlesOf([1, 2, 3], { interval: '4h', firstOpenTime });

describe('EntryFilterCandles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    fetchKlines.mockResolvedValue(reachingBackTo(WARMUP_START));
  });

  it('reads the higher timeframe far enough back to warm up its own averages', async () => {
    await new EntryFilterCandles(PERIOD).sourcesFor(ETH_1H).getHigherKlines('4h');

    expect(fetchKlines).toHaveBeenCalledWith(
      'ETHUSDT', '4h', 'FUTURES', new Date(WARMUP_START), new Date('2024-02-01'), undefined,
    );
    expect(prefetch).not.toHaveBeenCalled();
  });

  it('fills the stored candles when they do not reach the warmup', async () => {
    fetchKlines.mockResolvedValueOnce(reachingBackTo(START));

    const klines = await new EntryFilterCandles(PERIOD).sourcesFor(ETH_1H).getHigherKlines('4h');

    expect(prefetch).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'ETHUSDT', interval: '4h', endTime: Date.UTC(2024, 1, 1) }));
    expect(klines[0]?.openTime).toBe(WARMUP_START);
  });

  it('never asks Binance for the candles of an Interactive Brokers backtest', async () => {
    fetchKlines.mockResolvedValue(reachingBackTo(START));

    await new EntryFilterCandles({ ...PERIOD, exchange: 'INTERACTIVE_BROKERS' }).sourcesFor(ETH_1H).getHigherKlines('4h');

    expect(prefetch).not.toHaveBeenCalled();
  });

  it('reads each series once for every watcher and setup', async () => {
    const candles = new EntryFilterCandles(PERIOD);

    await Promise.all([candles.sourcesFor(ETH_1H).getBtcKlines(), candles.sourcesFor(ETH_1H).getBtcKlines()]);
    await candles.sourcesFor({ ...ETH_1H, symbol: 'SOLUSDT' }).getBtcKlines();

    expect(fetchKlines).toHaveBeenCalledTimes(1);
    expect(fetchKlines).toHaveBeenCalledWith('BTCUSDT', '1h', expect.anything(), expect.anything(), expect.anything(), undefined);
  });
});
