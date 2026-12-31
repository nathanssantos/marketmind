import { BYTES_PER_MB } from '../shared/constants/units';

const HIGH_HEAP_USAGE_MB = 500;
const CHECK_INTERVAL_MS = 60_000;
const MB_DECIMAL_PLACES = 2;

let monitorInterval: ReturnType<typeof setInterval> | null = null;

const formatMegabytes = (bytes: number): string => (bytes / BYTES_PER_MB).toFixed(MB_DECIMAL_PLACES);

const warnOnHighHeapUsage = (): void => {
  const { heapUsed, heapTotal, rss } = process.memoryUsage();
  if (heapUsed <= HIGH_HEAP_USAGE_MB * BYTES_PER_MB) return;
  console.warn(`[Main] High memory usage detected: Heap ${formatMegabytes(heapUsed)}MB / ${formatMegabytes(heapTotal)}MB, RSS ${formatMegabytes(rss)}MB`);
};

export const startMemoryMonitor = (): void => {
  monitorInterval ??= setInterval(warnOnHighHeapUsage, CHECK_INTERVAL_MS);
};

export const stopMemoryMonitor = (): void => {
  if (!monitorInterval) return;
  clearInterval(monitorInterval);
  monitorInterval = null;
};
