import { INTERVAL_MS, type Kline, type TimeInterval } from '@marketmind/types';

const FIRST_OPEN_TIME = Date.UTC(2024, 0, 1);
const LEHMER_MULTIPLIER = 16_807;
const LEHMER_MODULUS = 2_147_483_647;
const START_PRICE = 100;

interface CandleShape {
  interval: TimeInterval;
  firstOpenTime?: number;
  volumes?: number[];
}

export const candlesOf = (closes: number[], { interval, firstOpenTime = FIRST_OPEN_TIME, volumes = [] }: CandleShape): Kline[] =>
  closes.map((close, index) => {
    const open = closes[index - 1] ?? close;
    const openTime = firstOpenTime + index * INTERVAL_MS[interval];
    return {
      openTime,
      closeTime: openTime + INTERVAL_MS[interval] - 1,
      open: String(open),
      high: String(Math.max(open, close) * 1.0005),
      low: String(Math.min(open, close) * 0.9995),
      close: String(close),
      volume: String(volumes[index] ?? 100),
      quoteVolume: '1',
      trades: 1,
      takerBuyBaseVolume: '50',
      takerBuyQuoteVolume: '1',
    };
  });

export const randomNumbers = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * LEHMER_MULTIPLIER) % LEHMER_MODULUS;
    return state / LEHMER_MODULUS;
  };
};

export const randomWalk = ({ count, seed, step }: { count: number; seed: number; step: number }): number[] => {
  const random = randomNumbers(seed);
  let price = START_PRICE;
  return Array.from({ length: count }, () => (price *= 1 + (random() - 0.5) * step));
};

export const line = ({ count, from, step }: { count: number; from: number; step: number }): number[] =>
  Array.from({ length: count }, (_, index) => from + index * step);

export const groupedCandles = (klines: Kline[], interval: TimeInterval): Kline[] => {
  const intervalMs = INTERVAL_MS[interval];
  const groups = new Map<number, Kline[]>();
  for (const kline of klines) {
    const openTime = Math.floor(kline.openTime / intervalMs) * intervalMs;
    groups.set(openTime, [...(groups.get(openTime) ?? []), kline]);
  }
  return [...groups].map(([openTime, group]) => ({
    ...group[0]!,
    openTime,
    closeTime: openTime + intervalMs - 1,
    high: String(Math.max(...group.map(({ high }) => parseFloat(high)))),
    low: String(Math.min(...group.map(({ low }) => parseFloat(low)))),
    close: group[group.length - 1]!.close,
    volume: String(group.reduce((sum, { volume }) => sum + parseFloat(volume), 0)),
  }));
};
