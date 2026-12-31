export interface KlineWithTime {
  openTime: number;
}

const STEP_SAMPLE_SIZE = 10;

const lastKlineAtOrBefore = (klines: readonly KlineWithTime[], time: number): number => {
  let low = 0;
  let high = klines.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (klines[middle]!.openTime <= time) low = middle;
    else high = middle - 1;
  }
  return low;
};

const timeStepOf = (klines: readonly KlineWithTime[]): number | undefined => {
  let step = Infinity;
  for (let i = Math.max(1, klines.length - STEP_SAMPLE_SIZE); i < klines.length; i++) {
    step = Math.min(step, klines[i]!.openTime - klines[i - 1]!.openTime);
  }
  return Number.isFinite(step) && step > 0 ? step : undefined;
};

export const klineIndexAt = (klines: readonly KlineWithTime[], time: number): number | undefined => {
  const first = klines[0];
  const last = klines[klines.length - 1];
  if (!first || !last) return undefined;
  if (time >= first.openTime && time <= last.openTime) return lastKlineAtOrBefore(klines, time);

  const step = timeStepOf(klines);
  if (step === undefined) return undefined;
  return time < first.openTime
    ? Math.floor((time - first.openTime) / step)
    : klines.length - 1 + Math.floor((time - last.openTime) / step);
};

export const klineTimeAt = (klines: readonly KlineWithTime[], index: number): number | undefined => {
  const first = klines[0];
  const last = klines[klines.length - 1];
  if (!first || !last) return undefined;
  const bar = Math.floor(index);
  const loaded = klines[bar];
  if (loaded) return loaded.openTime;

  const step = timeStepOf(klines);
  if (step === undefined) return undefined;
  return bar < 0 ? first.openTime + bar * step : last.openTime + (bar - (klines.length - 1)) * step;
};
