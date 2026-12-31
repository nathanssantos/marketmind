import type { Kline } from '@marketmind/types';

export const EXTERNAL_KLINES_NEEDED = 500;

interface ClosedKlinesRequest {
  closeTime: number;
  limit: number;
}

export const klinesClosedBy = (klines: Kline[], { closeTime, limit }: ClosedKlinesRequest): Kline[] => {
  let closed = 0;
  let end = klines.length;
  while (closed < end) {
    const middle = Math.floor((closed + end) / 2);
    if ((klines[middle]?.closeTime ?? Infinity) <= closeTime) closed = middle + 1;
    else end = middle;
  }
  return klines.slice(Math.max(0, closed - limit), closed);
};
