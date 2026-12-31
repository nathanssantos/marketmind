import { countOpenTimesBetween, type Kline, type TimeInterval } from '@marketmind/types';
import type { StrategyPlots } from '../pine/strategy-plots';
import type { PineStrategy } from '../pine/types';
import { candleSeriesId, type CandleSeriesKey } from '../klines/candle-series-key';
import { LIVE_STRATEGY } from './constants';
import { LiveCandleSeries } from './live-candle-series';
import { LivePineStrategy } from './live-pine-strategy';

type ReadClosedCandles = (key: CandleSeriesKey, range: { limit: number; lastOpenTime: number }) => Promise<Kline[]>;

interface TrackedStrategy {
  strategy: PineStrategy;
  live: LivePineStrategy;
}

interface TrackedSeries {
  candles: LiveCandleSeries;
  strategies: Map<string, TrackedStrategy>;
  catchingUp: Promise<void> | null;
  streamedOpenTime: number | null;
}

export class LiveStrategyHub {
  private readonly tracked = new Map<string, TrackedSeries>();

  constructor(private readonly readClosedCandles: ReadClosedCandles) {}

  async open(key: CandleSeriesKey, lastClosedOpenTime: number): Promise<Kline[]> {
    const series = this.seriesOf(key);
    const isBehind = (): boolean => (series.candles.last?.openTime ?? -Infinity) < lastClosedOpenTime;

    if (isBehind()) {
      series.catchingUp ??= this.catchUp(key, series.candles, lastClosedOpenTime).finally(() => {
        series.catchingUp = null;
      });
      await series.catchingUp;
    }
    return series.candles.closed.filter(({ openTime }) => openTime <= lastClosedOpenTime);
  }

  candleClosed(key: CandleSeriesKey, candle: Kline): void {
    const series = this.tracked.get(candleSeriesId(key));
    if (series?.candles.append(candle) === 'appended') series.streamedOpenTime = candle.openTime;
  }

  streamedOpenTime(key: CandleSeriesKey): number | null {
    return this.tracked.get(candleSeriesId(key))?.streamedOpenTime ?? null;
  }

  evaluateCandle(key: CandleSeriesKey, strategy: PineStrategy, openTime: number): Promise<StrategyPlots> {
    const { candles, strategies } = this.seriesOf(key);
    if (strategy.plotsOf) {
      const plots = strategy.plotsOf(candles.between(-Infinity, openTime)).at(-1);
      return plots ? Promise.resolve(plots) : Promise.reject(new Error(`No closed candle to evaluate ${strategy.metadata.id}`));
    }
    const { id } = strategy.metadata;
    const known = strategies.get(id);
    if (known?.strategy.source === strategy.source) return known.live.evaluateLastCandle(openTime);

    const live = new LivePineStrategy(strategy, candles, key.interval);
    strategies.set(id, { strategy, live });
    return live.evaluateLastCandle(openTime);
  }

  release(key: CandleSeriesKey): void {
    this.tracked.delete(candleSeriesId(key));
  }

  clear(): void {
    this.tracked.clear();
  }

  private seriesOf(key: CandleSeriesKey): TrackedSeries {
    const id = candleSeriesId(key);
    const known = this.tracked.get(id);
    if (known) return known;

    const series: TrackedSeries = { candles: new LiveCandleSeries(), strategies: new Map(), catchingUp: null, streamedOpenTime: null };
    this.tracked.set(id, series);
    return series;
  }

  private async catchUp(key: CandleSeriesKey, candles: LiveCandleSeries, lastOpenTime: number): Promise<void> {
    const { last } = candles;
    const missing = last ? countOpenTimesBetween(last.openTime, lastOpenTime, key.interval as TimeInterval) : Infinity;
    if (missing <= LIVE_STRATEGY.CANDLES_TO_JOIN) {
      const newest = await this.readClosedCandles(key, { limit: missing, lastOpenTime });
      if (!newest.some((candle) => candles.append(candle) === 'gap')) return;
    }
    candles.seed(await this.readClosedCandles(key, { limit: LIVE_STRATEGY.SERIES_CANDLES, lastOpenTime }));
  }
}
