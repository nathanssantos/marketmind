import { INTERVAL_MS, type Kline } from '@marketmind/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { candlesOf, line } from '../../../__tests__/helpers/candles';
import { evaluateEntryFilters, type EntryFilterInput } from '../entry-filters';
import { buildFilterConfigFromDb, FILTER_REGISTRY } from '../filter-registry';

const RISING = candlesOf(line({ count: 300, from: 100, step: 1 }), { interval: '1h' });
const FALLING = candlesOf(line({ count: 300, from: 500, step: -1 }), { interval: '1h' });

const entry = (overrides: Partial<EntryFilterInput> = {}): EntryFilterInput => ({
  config: {},
  klines: RISING,
  direction: 'LONG',
  setupType: 'test-setup',
  symbol: 'ETHUSDT',
  interval: '1h',
  marketType: 'FUTURES',
  exchange: 'BINANCE',
  sources: {
    getBtcKlines: async (): Promise<Kline[]> => RISING,
    getHigherKlines: async (): Promise<Kline[]> => RISING,
    getFundingRate: async () => 0.01,
  },
  ...overrides,
});

describe('evaluateEntryFilters', () => {
  it('lets the entry through when no filter is on', async () => {
    expect(await evaluateEntryFilters(entry())).toEqual({ passed: true, checks: [], filterResults: {} });
  });

  it('runs only the filters that are on', async () => {
    const { passed, checks } = await evaluateEntryFilters(entry({ config: { useTrendFilter: true, useAdxFilter: true } }));

    expect(passed).toBe(true);
    expect(checks.map(({ id, status }) => [id, status])).toEqual([['trend', 'passed'], ['adx', 'passed']]);
  });

  it('stops at the first filter that blocks and names it', async () => {
    const getHigherKlines = vi.fn(async () => RISING);
    const { passed, rejection, rejectionReason } = await evaluateEntryFilters(entry({
      config: { useTrendFilter: true, useMtfFilter: true },
      klines: FALLING,
      sources: { ...entry().sources, getHigherKlines },
    }));

    expect(passed).toBe(false);
    expect(rejection?.id).toBe('trend');
    expect(rejectionReason).toBe('Trend (EMA21) filter failed');
    expect(getHigherKlines).not.toHaveBeenCalled();
  });

  it('blocks when there is no candle to judge', async () => {
    const { passed } = await evaluateEntryFilters(entry({ config: { useTrendFilter: true }, klines: [] }));

    expect(passed).toBe(false);
  });

  it('scores the filters that ran, the trend included', async () => {
    const { checks, filterResults } = await evaluateEntryFilters(entry({
      config: { useTrendFilter: true, useBtcCorrelationFilter: true, useConfluenceScoring: true, confluenceMinScore: 0 },
    }));

    expect(checks[checks.length - 1]?.id).toBe('confluence');
    expect(filterResults).toMatchObject({ trendAllowed: true, btcCorrelation: { isAllowed: true } });
  });

  it.each([
    ['spot', { marketType: 'SPOT' as const }],
    ['a backtest, which has no funding history', { sources: { getBtcKlines: async () => RISING, getHigherKlines: async () => RISING } }],
  ])('says the funding filter does not apply to %s', async (_, overrides) => {
    const { passed, checks } = await evaluateEntryFilters(entry({ config: { useFundingFilter: true }, ...overrides }));

    expect(passed).toBe(true);
    expect(checks).toMatchObject([{ id: 'funding', status: 'notApplicable', reason: expect.stringContaining('not applied') }]);
  });

  it('blocks a LONG at an extreme positive funding rate', async () => {
    const { rejection } = await evaluateEntryFilters(entry({
      config: { useFundingFilter: true },
      sources: { ...entry().sources, getFundingRate: async () => 0.2 },
    }));

    expect(rejection?.id).toBe('funding');
  });

  describe('trend and direction judge the signal candle', () => {
    const lastClose = (close: number): Kline[] =>
      candlesOf([...line({ count: 299, from: 100, step: 0.1 }), close], { interval: '1h' }).map((kline, index) =>
        index === 299 ? { ...kline, open: String(close), high: String(close + 1), low: String(close - 1) } : kline);

    it.each([
      ['useTrendFilter', 'LONG', 60, false],
      ['useTrendFilter', 'SHORT', 60, true],
      ['useDirectionFilter', 'LONG', 60, false],
      ['useTrendFilter', 'LONG', 200, true],
      ['useDirectionFilter', 'LONG', 200, true],
    ] as const)('%s %s after a signal candle at %i: allowed %s', async (enableKey, direction, close, allowed) => {
      const { passed } = await evaluateEntryFilters(entry({ config: { [enableKey]: true }, klines: lastClose(close), direction }));

      expect(passed).toBe(allowed);
    });

    it('blocks a trend entry whose signal candle opened on the other side of the average', async () => {
      const klines = lastClose(200).map((kline, index) => (index === 299 ? { ...kline, open: '60' } : kline));

      expect((await evaluateEntryFilters(entry({ config: { useTrendFilter: true }, klines }))).passed).toBe(false);
    });
  });

  it('decides the higher timeframe trend without the candles that close after the signal', async () => {
    const risingThenCrashing = candlesOf(
      [...line({ count: 300, from: 100, step: 1 }), ...line({ count: 200, from: 50, step: -0.1 })], { interval: '4h' },
    );
    const signalOpenTime = risingThenCrashing[299]!.closeTime + 1 - INTERVAL_MS['1h'];
    const klines = candlesOf([100, 101], { interval: '1h', firstOpenTime: signalOpenTime - INTERVAL_MS['1h'] });
    const decide = (direction: 'LONG' | 'SHORT') => evaluateEntryFilters(entry({
      config: { useMtfFilter: true },
      klines,
      direction,
      sources: { ...entry().sources, getHigherKlines: async () => risingThenCrashing },
    }));

    expect((await decide('LONG')).filterResults.mtf).toMatchObject({ htfTrend: 'BULLISH', price: 399 });
    expect((await decide('SHORT')).passed).toBe(false);
  });

  it.each(['useStochasticHtfFilter', 'useStochasticRecoveryHtfFilter'] as const)(
    '%s ignores the higher candle still open when the signal closes',
    async (enableKey) => {
      const higher = candlesOf([...line({ count: 60, from: 100, step: 1 }), 60], { interval: '2h' });
      const klines = candlesOf([100, 101], { interval: '1h', firstOpenTime: higher[60]!.openTime - INTERVAL_MS['1h'] });
      const decide = (higherKlines: Kline[]) => evaluateEntryFilters(entry({
        config: { [enableKey]: true },
        klines,
        direction: 'SHORT',
        sources: { ...entry().sources, getHigherKlines: async () => higherKlines },
      }));

      const withOpenCandle = await decide(higher);

      expect(withOpenCandle).toEqual(await decide(higher.slice(0, 60)));
      expect(withOpenCandle.passed).toBe(true);
    },
  );

  describe('session', () => {
    const HALF_HOURS = candlesOf(line({ count: 48, from: 100, step: 1 }), { interval: '30m' });
    const closingAt = (hour: number, minute: number): Kline[] => HALF_HOURS.slice(0, hour * 2 + minute / 30);

    afterEach(() => vi.useRealTimers());

    it.each([
      [12, 30, false],
      [13, 0, true],
      [15, 30, true],
      [16, 0, false],
    ])('judges a candle closing at %i:%i UTC by its own hour, whatever the clock says: allowed %s', async (hour, minute, allowed) => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 1, allowed ? 3 : 14) });

      const { passed } = await evaluateEntryFilters(entry({
        config: { useSessionFilter: true, sessionStartUtc: 13, sessionEndUtc: 16 },
        klines: closingAt(hour, minute),
        interval: '30m',
      }));

      expect(passed).toBe(allowed);
    });

    it.each([
      ['2h', 'blocked'],
      ['4h', 'notApplicable'],
      ['1d', 'notApplicable'],
    ] as const)('on %s outside the hours: %s', async (interval, status) => {
      const { checks } = await evaluateEntryFilters(entry({
        config: { useSessionFilter: true, sessionStartUtc: 13, sessionEndUtc: 16 },
        interval,
        klines: candlesOf([100], { interval }),
      }));

      expect(checks).toMatchObject([{ id: 'session', status }]);
    });
  });

  describe('BTC correlation', () => {
    const decide = (overrides: Partial<EntryFilterInput>) =>
      evaluateEntryFilters(entry({ config: { useBtcCorrelationFilter: true }, ...overrides }));

    it('reads the BTC candles of the same time, however many more or fewer than the traded symbol there are', async () => {
      const btc = candlesOf([...line({ count: 400, from: 100, step: 1 }), ...line({ count: 100, from: 400, step: -3 })], { interval: '1h' });
      const klines = candlesOf(line({ count: 50, from: 10, step: 1 }), { interval: '1h', firstOpenTime: btc[350]!.openTime });

      const { filterResults } = await decide({ klines, sources: { ...entry().sources, getBtcKlines: async () => btc } });

      expect(filterResults.btcCorrelation).toMatchObject({ btcPrice: 499, btcTrend: 'BULLISH' });
    });

    it.each([
      ['a BTC pair', { symbol: 'BTCUSDT' }],
      ['a BTC delivery contract', { symbol: 'BTCUSDT_260327' }],
      ['a stock', { exchange: 'INTERACTIVE_BROKERS' as const }],
      ['a robot that only buys', { config: { useBtcCorrelationFilter: true, directionMode: 'long_only' as const } }],
      ['a backtest that only buys', { config: { useBtcCorrelationFilter: true, onlyLong: true } }],
      ['a robot that only sells', { config: { useBtcCorrelationFilter: true, directionMode: 'short_only' as const } }],
    ])('says it does not apply to %s', async (_, overrides) => {
      expect((await decide(overrides)).checks).toMatchObject([{ id: 'btcCorrelation', status: 'notApplicable' }]);
    });

    it('applies to an index named after BTC', async () => {
      expect((await decide({ symbol: 'BTCDOMUSDT' })).checks).toMatchObject([{ id: 'btcCorrelation', status: 'passed' }]);
    });

    it('still says it does not apply when the robot turned it off for a single direction', async () => {
      const config = {
        ...buildFilterConfigFromDb({ useBtcCorrelationFilter: true, directionMode: 'long_only' }),
        useBtcCorrelationFilter: false,
      };

      expect((await decide({ config })).checks).toMatchObject([
        { id: 'btcCorrelation', status: 'notApplicable', reason: 'not applied: only longs are allowed' },
      ]);
    });
  });

  it.each([
    ['1m', 'passed'],
    ['12h', 'passed'],
    ['1d', 'notApplicable'],
    ['1w', 'notApplicable'],
  ] as const)('VWAP on %s: %s', async (interval, status) => {
    const { passed, checks } = await evaluateEntryFilters(entry({
      config: { useVwapFilter: true }, interval, klines: candlesOf(line({ count: 50, from: 100, step: 1 }), { interval }),
    }));

    expect(passed).toBe(true);
    expect(checks).toMatchObject([{ id: 'vwap', status }]);
  });

  describe('a filter with nothing to decide on', () => {
    const TWO_CANDLES = RISING.slice(0, 2);
    const withoutHistory = {
      getBtcKlines: async () => TWO_CANDLES,
      getHigherKlines: async () => TWO_CANDLES,
      getFundingRate: async () => null,
    };
    const needingData = FILTER_REGISTRY.filter(({ id }) => id !== 'session').map(({ id, enableKey }) => [id, enableKey] as const);

    it.each(needingData)('%s blocks and says there is no data', async (id, enableKey) => {
      const { passed, rejection } = await evaluateEntryFilters(entry({ config: { [enableKey]: true }, klines: TWO_CANDLES, sources: withoutHistory }));

      expect(passed).toBe(false);
      expect(rejection).toMatchObject({ id, status: 'blocked', reason: expect.stringMatching(/^No data: /) });
    });

    it('blocks when the funding rate could not be read', async () => {
      const { rejection } = await evaluateEntryFilters(entry({
        config: { useFundingFilter: true },
        sources: { ...entry().sources, getFundingRate: () => Promise.reject(new Error('offline')) },
      }));

      expect(rejection?.reason).toBe('No data: Funding rate not available');
    });

    it.each(['useMtfFilter', 'useStochasticHtfFilter', 'useStochasticRecoveryHtfFilter'] as const)(
      '%s blocks when there is no higher timeframe',
      async (enableKey) => {
        const { rejection } = await evaluateEntryFilters(entry({ config: { [enableKey]: true }, interval: '1M' }));

        expect(rejection?.reason).toBe('No data: no timeframe above 1M');
      },
    );

    it.each([[199, false], [200, true]])('the higher timeframe trend decides with %i candles: %s', async (count, decided) => {
      const higher = candlesOf(line({ count, from: 100, step: 1 }), { interval: '1w' });
      const klines = candlesOf([100], { interval: '1d', firstOpenTime: higher[count - 1]!.closeTime + 1 });
      const { passed } = await evaluateEntryFilters(entry({
        config: { useMtfFilter: true }, interval: '1d', klines, sources: { ...entry().sources, getHigherKlines: async () => higher },
      }));

      expect(passed).toBe(decided);
    });
  });
});
