import type { Kline } from '@marketmind/types';
import type { KlineIndex } from './types';

export class GranularPriceIndex implements KlineIndex {
  private readonly klines: Kline[];
  private readonly byOpenTime: Map<number, Kline>;
  public readonly size: number;
  public readonly firstTimestamp: number;
  public readonly lastTimestamp: number;

  constructor(klines: Kline[]) {
    this.byOpenTime = new Map(klines.map((kline) => [kline.openTime, kline]));
    this.klines = [...this.byOpenTime.values()].sort((a, b) => a.openTime - b.openTime);
    this.size = this.klines.length;
    this.firstTimestamp = this.klines[0]?.openTime ?? 0;
    this.lastTimestamp = this.klines.at(-1)?.openTime ?? 0;
  }

  get(timestamp: number): Kline | undefined {
    return this.byOpenTime.get(timestamp);
  }

  getRange(startTs: number, endTs: number): Kline[] {
    return [...this.iterate(startTs, endTs)];
  }

  *iterate(startTs: number, endTs: number): Generator<Kline> {
    for (let index = this.countBefore(startTs); index < this.klines.length; index++) {
      const kline = this.klines[index];
      if (!kline || kline.openTime > endTs) return;
      yield kline;
    }
  }

  getKlineBefore(timestamp: number): Kline | undefined {
    return this.klines[this.countBefore(timestamp) - 1];
  }

  private countBefore(timestamp: number): number {
    let low = 0;
    let high = this.klines.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((this.klines[middle]?.openTime ?? Infinity) < timestamp) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}

export const createGranularPriceIndex = (klines: Kline[]): GranularPriceIndex => new GranularPriceIndex(klines);
