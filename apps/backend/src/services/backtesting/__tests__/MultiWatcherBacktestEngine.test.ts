import type { Kline, MultiWatcherBacktestConfig, MultiWatcherBacktestResult } from '@marketmind/types';
import { TIME_MS } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PineStrategyLoader } from '../../pine/PineStrategyLoader';
import type { PineStrategy, StrategyPlots } from '../../pine/types';

const { loadBacktestStrategies, loadCandles } = vi.hoisted(() => ({ loadBacktestStrategies: vi.fn(), loadCandles: vi.fn() }));
vi.mock('../backtest-strategies', () => ({ loadBacktestStrategies }));
vi.mock('../backtest-candles', () => ({ loadCandles, loadRequiredTimeframes: () => Promise.resolve(new Map()) }));

import { MultiWatcherBacktestEngine } from '../MultiWatcherBacktestEngine';

type Interval = '1h' | '4h';
type Range = Partial<Record<'high' | 'low', number>>;

const HOURS: Record<Interval, number> = { '1h': 1, '4h': 4 };
const FIRST_CANDLE = Date.UTC(2024, 0, 1);
const TRADING_START = FIRST_CANDLE + 60 * TIME_MS.DAY;
const LAST_HOUR = 72;
const PRICE = 100;
const TARGET = 104;
const STOP = 98;
const NO_SIGNAL: StrategyPlots = { signal: 0, stopLoss: null, takeProfit: null, confidence: null, exitSignal: null };

const atHour = (hour: number): number => TRADING_START + hour * TIME_MS.HOUR;
const closeOf = (hour: number, interval: Interval): string => new Date(atHour(hour + HOURS[interval]) - 1).toISOString();

let signals: Record<Interval, Record<number, 1 | -1>>;
let ranges: Record<Interval, Record<number, Range>>;

const candlesOf = (interval: Interval): Kline[] => {
  const duration = HOURS[interval] * TIME_MS.HOUR;
  const count = (atHour(LAST_HOUR) - FIRST_CANDLE) / duration;
  return Array.from({ length: count }, (_, index) => {
    const openTime = FIRST_CANDLE + index * duration;
    const { high = PRICE + 0.5, low = PRICE - 0.5 } = ranges[interval][(openTime - TRADING_START) / TIME_MS.HOUR] ?? {};
    return {
      openTime,
      closeTime: openTime + duration - 1,
      open: String(PRICE),
      high: String(high),
      low: String(low),
      close: String(PRICE),
      volume: '1000',
      quoteVolume: '100000',
      trades: 10,
      takerBuyBaseVolume: '500',
      takerBuyQuoteVolume: '50000',
    };
  });
};

const strategy: PineStrategy = {
  ...new PineStrategyLoader([]).loadFromString("//@version=5\nindicator('Timed')\nplot(0, 'signal')", 'timed'),
  plotsOf: (klines) => {
    const interval: Interval = (klines[1]?.openTime ?? 0) - (klines[0]?.openTime ?? 0) === TIME_MS.HOUR ? '1h' : '4h';
    return klines.map(({ openTime }) => {
      const signal = signals[interval][(openTime - TRADING_START) / TIME_MS.HOUR];
      if (!signal) return NO_SIGNAL;
      const isLong = signal === 1;
      return { signal, stopLoss: isLong ? STOP : 2 * PRICE - STOP, takeProfit: isLong ? TARGET : 2 * PRICE - TARGET, confidence: 90, exitSignal: null };
    });
  },
};

const run = (config: Partial<MultiWatcherBacktestConfig> = {}): Promise<MultiWatcherBacktestResult> =>
  new MultiWatcherBacktestEngine({
    watchers: [
      { symbol: 'BTCUSDT', interval: '1h', setupTypes: ['timed'] },
      { symbol: 'ETHUSDT', interval: '4h', setupTypes: ['timed'] },
    ],
    startDate: new Date(TRADING_START).toISOString(),
    endDate: new Date(atHour(LAST_HOUR)).toISOString(),
    initialCapital: 10_000,
    minRiskRewardRatio: 1,
    maxConcurrentPositions: 1,
    useMtfFilter: false,
    useBtcCorrelationFilter: false,
    useMarketRegimeFilter: false,
    useFundingFilter: false,
    useConfluenceScoring: false,
    useMomentumTimingFilter: false,
    useTrendFilter: false,
    useAdxFilter: false,
    useStochasticFilter: false,
    ...config,
  }).run();

const summaryOf = ({ trades }: MultiWatcherBacktestResult) => trades.map(({ entryTime, exitTime, exitReason }) => ({ entryTime, exitTime, exitReason }));
const isoAt = (hour: number): string => new Date(atHour(hour)).toISOString();

describe('MultiWatcherBacktestEngine', () => {
  beforeEach(() => {
    signals = { '1h': {}, '4h': {} };
    ranges = { '1h': {}, '4h': {} };
    loadBacktestStrategies.mockResolvedValue([strategy]);
    loadCandles.mockImplementation(({ interval }: { interval: Interval }) => Promise.resolve(candlesOf(interval)));
  });

  it('closes a 1h position on its own candles before a 4h setup asks for the place', async () => {
    signals = { '1h': { 0: 1 }, '4h': { 8: 1 } };
    ranges['1h'][3] = { high: TARGET + 1 };

    expect(summaryOf(await run())).toEqual([
      { entryTime: isoAt(0), exitTime: closeOf(3, '1h'), exitReason: 'TAKE_PROFIT' },
      { entryTime: isoAt(8), exitTime: closeOf(LAST_HOUR - 4, '4h'), exitReason: 'END_OF_PERIOD' },
    ]);
  });

  it('does not use a 4h candle that is still open when a 1h setup arrives', async () => {
    signals = { '1h': { 9: 1 }, '4h': { 0: 1 } };
    ranges['4h'][8] = { high: TARGET + 1 };

    const { trades, watcherStats } = await run();

    expect(trades).toHaveLength(1);
    expect(watcherStats[0]?.skippedReasons).toEqual({ maxPositions: 1 });
  });

  it('follows the positions after the last setup and measures the drawdown of their losses', async () => {
    signals['1h'] = { 0: 1 };
    ranges['1h'][20] = { low: STOP - 1 };

    const { trades, metrics, equityCurve } = await run();

    expect(trades).toMatchObject([{ exitReason: 'STOP_LOSS', exitPrice: STOP, exitTime: closeOf(20, '1h') }]);
    const loss = -(trades[0]?.netPnl ?? 0);
    expect(loss).toBeGreaterThan(0);
    expect(metrics.maxDrawdown).toBeCloseTo(loss, 8);
    expect(metrics.maxDrawdownPercent).toBeCloseTo(loss / 100, 8);
    expect(equityCurve).toHaveLength(2);
    expect(equityCurve[1]).toMatchObject({ time: closeOf(20, '1h'), drawdown: metrics.maxDrawdown });
  });

  it('records one equity point for each trade, in the order they closed', async () => {
    signals = { '1h': { 0: 1 }, '4h': { 0: 1 } };
    ranges['1h'][30] = { high: TARGET + 1 };
    ranges['4h'][12] = { low: STOP - 1 };

    const { trades, metrics, equityCurve } = await run({ maxConcurrentPositions: 2 });

    expect(trades).toHaveLength(2);
    expect(equityCurve.map(({ time }) => time)).toEqual([isoAt(0), closeOf(12, '4h'), closeOf(30, '1h')]);
    expect(equityCurve.at(-1)?.equity).toBeCloseTo(10_000 + metrics.totalPnl, 8);
  });

  it('counts the setups refused because another position is in the way, by watcher', async () => {
    signals = { '1h': { 0: 1, 10: 1, 20: 1 }, '4h': { 24: -1 } };

    const { conflictStats } = await run({
      maxConcurrentPositions: 5,
      watchers: [
        { symbol: 'BTCUSDT', interval: '1h', setupTypes: ['timed'] },
        { symbol: 'BTCUSDT', interval: '4h', setupTypes: ['timed'] },
      ],
    });

    expect(conflictStats).toEqual({
      totalConflicts: 3,
      resolvedBy: { watcherLimit: 2, oppositeDirection: 1 },
      conflictsPerWatcher: { 'BTCUSDT-1h': 2, 'BTCUSDT-4h': 1 },
    });
  });
});
