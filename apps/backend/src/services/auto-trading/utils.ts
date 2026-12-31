import { AUTO_TRADING_ROTATION, INTERVAL_MS, TIME_MS } from '../../constants';
import { getIntervalMs } from './dynamic-symbol-rotation';
import { logger, serializeError } from '../../logging/logger';
import { appendToTradingEngineLog } from '../../logging/trading-engine-log';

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

const ANTICIPATION_OF_INTERVAL = 0.05;
const MIN_ROTATION_ANTICIPATION_MS = AUTO_TRADING_ROTATION.MIN_ANTICIPATION_MS;
const MAX_ROTATION_ANTICIPATION_MS = AUTO_TRADING_ROTATION.MAX_ANTICIPATION_MS;

export const getRotationAnticipationMs = (interval: string): number => {
  const intervalMs = (INTERVAL_MS as Partial<Record<string, number>>)[interval] ?? TIME_MS.HOUR;
  const anticipation = Math.floor(intervalMs * ANTICIPATION_OF_INTERVAL);
  return Math.max(MIN_ROTATION_ANTICIPATION_MS, Math.min(anticipation, MAX_ROTATION_ANTICIPATION_MS));
};

export const getCandleCloseTime = (interval: string, timestamp: number = Date.now()): number => {
  const intervalMs = getIntervalMs(interval);
  const candleOpenTime = Math.floor(timestamp / intervalMs) * intervalMs;
  return candleOpenTime + intervalMs;
};
