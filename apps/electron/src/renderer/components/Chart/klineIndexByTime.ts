export const findKlineIndexByTime = (klines: { openTime: number }[], targetTime: number): number => {
  let low = 0;
  let high = klines.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const openTime = klines[middle]?.openTime ?? Infinity;
    if (openTime === targetTime) return middle;
    if (openTime < targetTime) low = middle + 1;
    else high = middle - 1;
  }
  return Math.max(0, high);
};
