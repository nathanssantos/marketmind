import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { smaSeries, withNulls } from './series';

export const calculateSMA = (klines: Kline[], period: number): (number | null)[] =>
  period <= 0 ? [] : withNulls(smaSeries(klines.map(getKlineClose), period));
