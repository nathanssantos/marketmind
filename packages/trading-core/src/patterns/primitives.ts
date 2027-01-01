import type { Kline } from '@marketmind/types';

const finite = (value: number | string | undefined): number => {
  const parsed = value === '' || value === undefined ? NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
};

const topOfBody = (kline: Kline): number => Math.max(finite(kline.open), finite(kline.close));
const bottomOfBody = (kline: Kline): number => Math.min(finite(kline.open), finite(kline.close));

const directionOf = (kline: Kline): 'up' | 'down' | 'flat' => {
  const change = finite(kline.close) - finite(kline.open);
  if (change > 0) return 'up';
  return change < 0 ? 'down' : 'flat';
};

export const PRIMITIVE_FNS = {
  open: (kline: Kline) => finite(kline.open),
  high: (kline: Kline) => finite(kline.high),
  low: (kline: Kline) => finite(kline.low),
  close: (kline: Kline) => finite(kline.close),
  volume: (kline: Kline) => finite(kline.volume),
  body: (kline: Kline) => topOfBody(kline) - bottomOfBody(kline),
  range: (kline: Kline) => finite(kline.high) - finite(kline.low),
  upperWick: (kline: Kline) => finite(kline.high) - topOfBody(kline),
  lowerWick: (kline: Kline) => bottomOfBody(kline) - finite(kline.low),
  topBody: topOfBody,
  bottomBody: bottomOfBody,
  midBody: (kline: Kline) => (finite(kline.open) + finite(kline.close)) / 2,
  direction: directionOf,
} as const;

export type PrimitiveFnName = keyof typeof PRIMITIVE_FNS;
