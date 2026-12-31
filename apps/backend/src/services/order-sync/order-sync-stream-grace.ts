import { getBinanceTimeOffset } from '../binance/binance-time-sync';

const CHANGE_LEFT_TO_THE_STREAM_MS = 15_000;

export const isChangeLeftToTheStream = (lastChangedAt: number): boolean =>
  Date.now() + getBinanceTimeOffset() - lastChangedAt < CHANGE_LEFT_TO_THE_STREAM_MS;
