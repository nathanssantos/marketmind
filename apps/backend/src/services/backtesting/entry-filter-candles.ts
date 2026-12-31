import type { BacktestConfig, TimeInterval, Kline, MarketType } from '@marketmind/types';
import { EXTERNAL_KLINES_NEEDED, type EntryFilterSources } from '../filters';
import { prefetchKlines } from '../klines/kline-prefetch';
import { getIntervalMs } from '../../utils/interval-ms';
import { fetchKlinesFromDbWithBackfill } from './kline-fetcher';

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
      getBtcKlines: () => this.read({ symbol: BTC_SYMBOL, interval, marketType }),
      getHigherKlines: (higherInterval) => this.read({ symbol, interval: higherInterval, marketType }),
    };
  }

  private read(series: FilteredSeries): Promise<Kline[]> {
    const key = `${series.symbol}:${series.interval}:${series.marketType}`;
    const loaded = this.series.get(key);
    if (loaded) return loaded;

    const loading = this.load(series);
    this.series.set(key, loading);
    return loading;
  }

  private async load(series: FilteredSeries): Promise<Kline[]> {
    const intervalMs = getIntervalMs(series.interval);
    const from = new Date(this.period.startDate).getTime() - EXTERNAL_KLINES_NEEDED * intervalMs;
    const stored = await this.fetch(series, from);
    const reachesWarmup = stored[0] !== undefined && stored[0].openTime < from + intervalMs;
    if (reachesWarmup || this.period.exchange === 'INTERACTIVE_BROKERS') return stored;

    const endTime = new Date(this.period.endDate).getTime();
    await prefetchKlines({ ...series, targetCount: Math.ceil((endTime - from) / intervalMs), endTime, silent: true });
    return this.fetch(series, from);
  }

  private async fetch({ symbol, interval, marketType }: FilteredSeries, from: number): Promise<Kline[]> {
    const { endDate, exchange } = this.period;
    const klines = await fetchKlinesFromDbWithBackfill(symbol, interval as TimeInterval, marketType, new Date(from), new Date(endDate), exchange);
    console.log(`[Backtest] Loaded ${klines.length} ${symbol} ${interval} candles for the entry filters`);
    return klines;
  }
}
