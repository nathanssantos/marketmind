const CLEANUP_INTERVAL_MS = 30_000;
const MAX_PERFORMANCE_ENTRIES = 1000;

const clearExcessPerformanceEntries = (): void => {
  if (performance.getEntries().length <= MAX_PERFORMANCE_ENTRIES) return;
  performance.clearMarks();
  performance.clearMeasures();
  performance.clearResourceTimings();
};

export const startPerformanceEntriesCleanup = (): (() => void) => {
  const intervalId = setInterval(clearExcessPerformanceEntries, CLEANUP_INTERVAL_MS);
  return () => clearInterval(intervalId);
};
