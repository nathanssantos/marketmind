import { getBinanceTimeOffset } from './binance-time-sync';

const FILL_LEFT_TO_THE_STREAM_MS = 15_000;

export const isFillLeftToTheStream = (lastChangedAt: number): boolean =>
  Date.now() + getBinanceTimeOffset() - lastChangedAt < FILL_LEFT_TO_THE_STREAM_MS;
