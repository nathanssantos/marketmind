import type { Kline } from '@marketmind/types';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import { PineStrategyLoader } from '../../pine/PineStrategyLoader';
import { PineStrategyRunner } from '../../pine/PineStrategyRunner';
import { detectionOf } from '../../pine/strategy-plots';
import { LiveCandleSeries } from '../live-candle-series';
import { LivePineStrategy } from '../live-pine-strategy';

const BUILTIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../strategies/builtin');
const INTERVAL_MS = 900_000;
const SEEDED = 600;
const STEPS = 200;
const THRESHOLDS = { minConfidence: 50, minRiskReward: 1 };

const randomFrom = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};

const candles = (count: number, seed = 7): Kline[] => {
  const random = randomFrom(seed);
  let price = 100;
  return Array.from({ length: count }, (_, i) => {
    const open = price;
    const close = open * (1 + (random() - 0.5) * 0.03 + Math.sin(i / 40) * 0.002);
    price = close;
    return {
      openTime: i * INTERVAL_MS,
      closeTime: (i + 1) * INTERVAL_MS - 1,
      open: String(open),
      high: String(Math.max(open, close) * (1 + random() * 0.01)),
      low: String(Math.min(open, close) * (1 - random() * 0.01)),
      close: String(close),
      volume: String(100 + random() * 900),
      quoteVolume: '0',
      trades: 1,
      takerBuyBaseVolume: '0',
      takerBuyQuoteVolume: '0',
    };
  });
};

const comparable = (setup: { direction: string; entryPrice: number; stopLoss?: number; takeProfit?: number; confidence: number } | null | undefined) =>
  setup && [setup.direction, setup.entryPrice, setup.stopLoss?.toFixed(6), setup.takeProfit?.toFixed(6), setup.confidence];

describe('LivePineStrategy', () => {
  it('finds, one candle at a time, the same setups as a full run in every built-in strategy', async () => {
    const all = candles(SEEDED + STEPS);
    const strategies = await new PineStrategyLoader([BUILTIN_DIR]).loadAllCached();
    let compared = 0;

    for (const strategy of strategies) {
      const series = new LiveCandleSeries();
      series.seed(all.slice(0, SEEDED));
      const live = new LivePineStrategy(strategy, series, '15m');
      await live.evaluateLastCandle();

      const full = await new PineStrategyRunner().detectSignals(strategy, all, { ...THRESHOLDS, primaryTimeframe: '15m' });
      for (let i = SEEDED; i < all.length; i++) {
        expect(series.append(all[i]!)).toBe('appended');
        const plots = await live.evaluateLastCandle();
        const found = detectionOf({ strategy, kline: all[i]!, klineIndex: i, plots, thresholds: THRESHOLDS });
        const expected = full.find((result) => result.triggerKlineIndex === i);
        expect(comparable(found?.setup), `${strategy.metadata.id} candle ${i}`).toEqual(comparable(expected?.setup));
        if (expected?.setup) compared++;
      }
    }

    expect(strategies.length).toBeGreaterThan(0);
    expect(compared).toBeGreaterThan(100);
  });

  it('finds the same on a candle when the next one is already in the series', async () => {
    const all = candles(SEEDED + STEPS);
    const strategies = await new PineStrategyLoader([BUILTIN_DIR]).loadAllCached();
    const strategy = strategies.find(({ metadata }) => metadata.id === 'momentum-25day-crypto')!;
    const plotsWith = async (candlesAhead: number) => {
      const series = new LiveCandleSeries();
      series.seed(all.slice(0, SEEDED));
      const live = new LivePineStrategy(strategy, series, '15m');
      const plots = [];
      for (let i = SEEDED; i < all.length - candlesAhead; i++) {
        series.append(all[i]!);
        if (candlesAhead > 0) series.append(all[i + candlesAhead]!);
        plots.push(await live.evaluateLastCandle(all[i]!.openTime));
      }
      return plots;
    };

    expect(await plotsWith(1)).toEqual((await plotsWith(0)).slice(0, -1));
  });

  it('evaluates a candle once when two wallets ask at the same time', async () => {
    const [strategy] = await new PineStrategyLoader([BUILTIN_DIR]).loadAllCached();
    const series = new LiveCandleSeries();
    series.seed(candles(SEEDED));
    const live = new LivePineStrategy(strategy!, series, '15m');

    expect(live.evaluateLastCandle()).toBe(live.evaluateLastCandle());
  });

  it('starts over when the series is loaded again', async () => {
    const all = candles(SEEDED + 50);
    const other = candles(SEEDED + 50, 99);
    const strategies = await new PineStrategyLoader([BUILTIN_DIR]).loadAllCached();
    const strategy = strategies.find((s) => s.metadata.id === 'momentum-25day-crypto')!;
    const series = new LiveCandleSeries();
    series.seed(all);
    const live = new LivePineStrategy(strategy, series, '15m');
    await live.evaluateLastCandle();

    series.seed(other.slice(0, -1));
    series.append(other.at(-1)!);

    const fresh = new LiveCandleSeries();
    fresh.seed(other);
    expect(await live.evaluateLastCandle()).toEqual(await new LivePineStrategy(strategy, fresh, '15m').evaluateLastCandle());
  });
});

describe('LiveCandleSeries', () => {
  it('reports a missing candle instead of joining two candles that are not neighbours', () => {
    const all = candles(12);
    const series = new LiveCandleSeries();
    series.seed(all.slice(0, 10));

    expect(series.append(all[11]!)).toBe('gap');
    expect(series.append(all[9]!)).toBe('known');
    expect(series.append(all[10]!)).toBe('appended');
    expect(series.last).toBe(all[10]);
  });
});
