import type { Interval } from '@marketmind/types';
import { AUTO_TRADING_ROTATION, INTERVAL_MS, TIME_MS } from '../../constants';
import { getIntervalMs } from '../dynamic-symbol-rotation';
import { logger, serializeError } from '../logger';
import { appendToTradingEngineLog } from '../logging/trading-engine-log';

export const log = (message: string, data?: Record<string, unknown>): void => {
  const timestamp = new Date().toISOString();
  const logLine = data
    ? `[${timestamp}] ${message} ${JSON.stringify(data)}`
    : `[${timestamp}] ${message}`;

  logger.info(data ?? {}, `[Auto-Trading] ${message}`);

  try {
    appendToTradingEngineLog(`${logLine}\n`);
  } catch (error) {
    logger.error({ error: serializeError(error) }, '[Auto-Trading] Failed to write to log file');
  }
};

export const yieldToEventLoop = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

export const getPollingIntervalForTimeframe = (interval: string): number => {
  const intervalMs = INTERVAL_MS[interval as Interval];
  if (!intervalMs) {
    log(`! Unknown interval ${interval}, defaulting to 1 minute polling`);
    return TIME_MS.MINUTE;
  }
  return Math.max(intervalMs, TIME_MS.MINUTE);
};

const MIN_ROTATION_ANTICIPATION_MS = AUTO_TRADING_ROTATION.MIN_ANTICIPATION_MS;
const MAX_ROTATION_ANTICIPATION_MS = AUTO_TRADING_ROTATION.MAX_ANTICIPATION_MS;

export const getRotationAnticipationMs = (interval: string): number => {
  const intervalMs = INTERVAL_MS[interval as Interval] ?? TIME_MS.HOUR;
  const anticipation = Math.floor(intervalMs * 0.05);
  return Math.max(MIN_ROTATION_ANTICIPATION_MS, Math.min(anticipation, MAX_ROTATION_ANTICIPATION_MS));
};

export const getCandleCloseTime = (interval: string, timestamp: number = Date.now()): number => {
  const intervalMs = getIntervalMs(interval);
  const candleOpenTime = Math.floor(timestamp / intervalMs) * intervalMs;
  return candleOpenTime + intervalMs;
};

export const getNextCandleCloseTime = (interval: string, timestamp: number = Date.now()): number => {
  return getCandleCloseTime(interval, timestamp) + getIntervalMs(interval);
};
