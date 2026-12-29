import type { Kline } from '@marketmind/types';
import { LIVE_STRATEGY } from './constants';

export type AppendOutcome = 'appended' | 'known' | 'gap';

export class LiveCandleSeries {
  private klines: Kline[] = [];
  private seeds = 0;

  get seedCount(): number {
    return this.seeds;
  }

  get closed(): readonly Kline[] {
    return this.klines;
  }

  get last(): Kline | undefined {
    return this.klines.at(-1);
  }

  seed(klines: Kline[]): void {
    this.klines = klines.slice(-LIVE_STRATEGY.SERIES_CANDLES);
    this.seeds++;
  }

  append(kline: Kline): AppendOutcome {
    const last = this.last;
    if (!last) return 'gap';
    if (kline.openTime <= last.openTime) return 'known';
    if (kline.openTime !== last.closeTime + 1) return 'gap';

    this.klines.push(kline);
    if (this.klines.length > LIVE_STRATEGY.SERIES_CANDLES + LIVE_STRATEGY.SERIES_TRIM_SLACK)
      {this.klines = this.klines.slice(-LIVE_STRATEGY.SERIES_CANDLES);}
    return 'appended';
  }

  since(openTime: number): Kline[] {
    let from = this.klines.length;
    while (from > 0 && this.klines[from - 1]!.openTime >= openTime) from--;
    return this.klines.slice(from);
  }
}
