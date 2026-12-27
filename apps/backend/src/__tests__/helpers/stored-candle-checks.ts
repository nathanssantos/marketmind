export const storedCandleChecksStarted = async (): Promise<void> => {
  await import('../../services/kline-maintenance');
  await new Promise((resolve) => setImmediate(resolve));
};
