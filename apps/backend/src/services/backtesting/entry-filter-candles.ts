import type { BacktestConfig, Interval, Kline, MarketType } from '@marketmind/types';
import { BACKTEST_ENGINE } from '../../constants';
import type { EntryFilterSources } from '../../utils/filters';
import { fetchKlinesFromDbWithBackfill, getIntervalMs } from './kline-fetcher';

const BTC_SYMBOL = 'BTCUSDT';

interface FilteredSeries {
  symbol: string;
  interval: string;
  marketType: MarketType;
}

export class EntryFilterCandles {
  private series = new Map<string, Promise<Kline[]>>();

  constructor(private readonly period: Pick<BacktestConfig, 'startDate' | 'endDate' | 'exchange'>) {}

  sourcesFor({ symbol, interval, marketType }: FilteredSeries): EntryFilterSources {
    return {
      getBtcKlines: () => this.read({ symbol: BTC_SYMBOL, interval, marketType }, interval),
      getHigherKlines: (higherInterval) => this.read({ symbol, interval: higherInterval, marketType }, interval),
    };
  }

  private read(series: FilteredSeries, warmupInterval: string): Promise<Kline[]> {
    const key = `${series.symbol}:${series.interval}:${series.marketType}`;
    const loaded = this.series.get(key);
    if (loaded) return loaded;

    const loading = this.fetch(series, warmupInterval);
    this.series.set(key, loading);
    return loading;
  }

  private async fetch({ symbol, interval, marketType }: FilteredSeries, warmupInterval: string): Promise<Kline[]> {
    const { startDate, endDate, exchange } = this.period;
    const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * getIntervalMs(warmupInterval);
    const from = new Date(new Date(startDate).getTime() - warmupMs);
    const klines = await fetchKlinesFromDbWithBackfill(symbol, interval as Interval, marketType, from, new Date(endDate), exchange);
    console.log(`[Backtest] Loaded ${klines.length} ${symbol} ${interval} candles for the entry filters`);
    return klines;
  }
}
