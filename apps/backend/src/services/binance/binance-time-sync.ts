import { USDMClient } from 'binance';
import { TIME_MS } from '../../constants';
import { logger, serializeError } from '../../logging/logger';

const REFRESH_INTERVAL_MS = 5 * TIME_MS.MINUTE;

let currentOffset = 0;
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let timeClient: USDMClient | null = null;
const getTimeClient = (): USDMClient => {
  timeClient ??= new USDMClient({ disableTimeSync: true });
  return timeClient;
};

export const getBinanceTimeOffset = (): number => currentOffset;

export const binanceNow = (): number => Date.now() + currentOffset;

interface OffsetAwareClient {
  setTimeOffset: (v: number) => void;
  getTimeOffset: () => number;
}

export const applyBinanceTimeOffset = (client: OffsetAwareClient): void => {
  client.setTimeOffset(currentOffset);
  client.getTimeOffset = () => currentOffset;
};

const fetchOffset = async (): Promise<number> => {
  const start = Date.now();
  const serverTime = await getTimeClient().getServerTime();
  const end = Date.now();
  const avgDrift = (end - start) / 2;
  return Math.ceil(serverTime - end + avgDrift);
};

const refresh = async (): Promise<void> => {
  try {
    const next = await fetchOffset();
    const previous = currentOffset;
    currentOffset = next;
    if (Math.abs(next - previous) > 500) {
      logger.warn(
        { previousOffsetMs: previous, newOffsetMs: next },
        '[binance-time-sync] Clock offset shifted >500ms — local clock drifting vs Binance',
      );
    } else {
      logger.trace({ offsetMs: next }, '[binance-time-sync] Offset refreshed');
    }
  } catch (error) {
    logger.warn({ error: serializeError(error) }, '[binance-time-sync] Offset refresh failed — keeping last value');
  }
};

let inFlightResync: Promise<void> | null = null;

export const refreshBinanceTimeOffset = async (): Promise<void> => {
  inFlightResync ??= refresh().finally(() => {
    inFlightResync = null;
  });
  return inFlightResync;
};

export const startBinanceTimeSync = async (): Promise<void> => {
  if (refreshTimer) return;
  await refresh();
  refreshTimer = setInterval(() => {
    void refresh();
  }, REFRESH_INTERVAL_MS);
  refreshTimer.unref();
  logger.trace({ offsetMs: currentOffset, refreshIntervalMs: REFRESH_INTERVAL_MS }, '[binance-time-sync] Started');
};

export const stopBinanceTimeSync = (): void => {
  if (refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
};
