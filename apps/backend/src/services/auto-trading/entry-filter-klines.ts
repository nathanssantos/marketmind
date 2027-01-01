import { getPreviousOpenTime, type Kline, type TimeInterval } from '@marketmind/types';
import { KLINE_FILL_MAX_WAIT_MS } from '../../constants';
import { serializeError } from '../../utils/errors';
import { newestClosedOpenTimeOf } from '../klines/newest-closed-candle';
import { prefetchKlines } from '../klines/kline-prefetch';
import { logger } from '../../logging/logger';
import { StoredCandleRepair, type StoredSeries } from '../klines/stored-candle-repair';

const storedCandles = new StoredCandleRepair(Number.POSITIVE_INFINITY);

const fillFailure = async (series: StoredSeries, targetCount: number): Promise<string | null> => {
  let giveUpTimer: NodeJS.Timeout | undefined;
  const givenUp = new Promise<string>((resolve) => {
    giveUpTimer = setTimeout(() => resolve(`no answer in ${KLINE_FILL_MAX_WAIT_MS} ms`), KLINE_FILL_MAX_WAIT_MS);
  });
  const filled = prefetchKlines({ ...series, targetCount, silent: true })
    .then((result) => (result.success ? null : result.error ?? 'unknown error'))
    .catch((error: unknown) => serializeError(error));
  try {
    return await Promise.race([filled, givenUp]);
  } finally {
    clearTimeout(giveUpTimer);
  }
};

interface FilledRead {
  series: StoredSeries;
  targetCount: number;
  read: () => Promise<Kline[]>;
}

export const readFilledKlines = async ({ series, targetCount, read }: FilledRead): Promise<Kline[]> => {
  const failure = await fillFailure(series, targetCount);
  const stored = await read();
  storedCandles.startInBackground(series);
  if (failure === null) return stored;

  const newest = stored[stored.length - 1];
  logger.warn(
    { ...series, reason: failure, newestStoredCloseTime: newest ? new Date(newest.closeTime).toISOString() : null },
    'Could not fill the candles an entry filter reads',
  );
  const interval = series.interval as TimeInterval;
  const isRecent = newest !== undefined && newest.openTime >= getPreviousOpenTime(newestClosedOpenTimeOf(interval), interval);
  return isRecent ? stored : [];
};
