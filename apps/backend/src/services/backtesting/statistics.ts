export const clampToUnit = (value: number): number => Math.max(0, Math.min(value, 1));

export const mean = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

export const standardDeviation = (values: number[]): number => {
  const average = mean(values);
  return Math.sqrt(mean(values.map((value) => Math.pow(value - average, 2))));
};

export const ascending = (values: number[]): number[] => [...values].sort((a, b) => a - b);

export const median = (values: number[]): number => {
  const sorted = ascending(values);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  const lower = sorted[middle - 1] ?? upper;
  return sorted.length % 2 === 0 ? (lower + upper) / 2 : upper;
};

export const percentile = (sortedValues: number[], fraction: number): number => {
  const index = Math.floor(sortedValues.length * fraction);
  return sortedValues[Math.min(index, sortedValues.length - 1)] ?? 0;
};
