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
    if (this.klines.length > LIVE_STRATEGY.SERIES_CANDLES + LIVE_STRATEGY.SERIES_TRIM_SLACK) {
      this.klines = this.klines.slice(-LIVE_STRATEGY.SERIES_CANDLES);
    }
    return 'appended';
  }

  between(first: number, last: number): Kline[] {
    let to = this.klines.length;
    while (this.openTimeAt(to - 1) > last) to--;
    let from = to;
    while (this.openTimeAt(from - 1) >= first) from--;
    return this.klines.slice(from, to);
  }

  private openTimeAt(index: number): number {
    return this.klines[index]?.openTime ?? NaN;
  }
}
