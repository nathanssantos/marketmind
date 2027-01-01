import { getKlineClose, getKlineHigh, getKlineLow, getKlineVolume, getNextOpenTime, type Kline, type TimeInterval } from '@marketmind/types';

export interface KlineSource {
  getKlines: () => Kline[];
  subscribe: (onChange: () => void) => () => void;
}

interface LiveKlineChange {
  appended: boolean;
  leftHole: boolean;
}

const NO_CHANGE: LiveKlineChange = { appended: false, leftHole: false };

export const mergeKlines = (history: Kline[] | undefined, live: Kline[]): Kline[] => {
  const lastOfHistory = history?.at(-1);
  if (!history || !lastOfHistory) return [];
  const newer = live.filter(({ openTime }) => openTime >= lastOfHistory.openTime);
  if (newer.length === 0) return history;
  const continuesLastOfHistory = newer[0]?.openTime === lastOfHistory.openTime;
  return [...(continuesLastOfHistory ? history.slice(0, -1) : history), ...newer];
};

const hasSameValues = (one: Kline, other: Kline): boolean =>
  getKlineClose(one) === getKlineClose(other) &&
  getKlineHigh(one) === getKlineHigh(other) &&
  getKlineLow(one) === getKlineLow(other) &&
  getKlineVolume(one) === getKlineVolume(other);

export class LiveKlineSeries implements KlineSource {
  private history: Kline[] | undefined;
  private live: Kline[] = [];
  private merged: Kline[] = [];
  private readonly subscribers = new Set<() => void>();

  readonly getKlines = (): Kline[] => this.merged;

  readonly subscribe = (onChange: () => void): (() => void) => {
    this.subscribers.add(onChange);
    return () => { this.subscribers.delete(onChange); };
  };

  getLiveKlines(): Kline[] {
    return this.live;
  }

  dropLiveKlines(): void {
    this.live = [];
    this.merged = mergeKlines(this.history, this.live);
  }

  setHistory(history: Kline[] | undefined): void {
    this.history = history;
    this.merged = mergeKlines(history, this.live);
    this.notify();
  }

  apply(kline: Kline, interval: TimeInterval): LiveKlineChange {
    const last = this.live.at(-1);
    if (last && kline.openTime < last.openTime) return NO_CHANGE;
    if (last?.openTime === kline.openTime) {
      if (!hasSameValues(kline, last)) this.replaceLive([...this.live.slice(0, -1), kline]);
      return NO_CHANGE;
    }

    this.replaceLive([...this.live, kline]);
    return { appended: true, leftHole: last !== undefined && kline.openTime > getNextOpenTime(last.openTime, interval) };
  }

  private replaceLive(live: Kline[]): void {
    this.live = live;
    this.merged = mergeKlines(this.history, live);
    this.notify();
  }

  private notify(): void {
    for (const onChange of this.subscribers) {
      try {
        onChange();
      } catch (error) {
        console.warn('[klines] a subscriber failed to draw the tick', error);
      }
    }
  }
}
