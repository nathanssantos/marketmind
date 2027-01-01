export const MIN_SIZE_PERCENT = 0.1;
export const MAX_SIZE_PERCENT = 100;

const SIZE_STEP_PERCENT = 5;

export const roundedSizePercent = (percent: number): number => Math.round(percent * 10) / 10;

export const previousSizeStep = (percent: number): number =>
  Math.max(MIN_SIZE_PERCENT, Math.ceil(percent / SIZE_STEP_PERCENT) * SIZE_STEP_PERCENT - SIZE_STEP_PERCENT);

export const nextSizeStep = (percent: number): number =>
  Math.min(MAX_SIZE_PERCENT, Math.floor(percent / SIZE_STEP_PERCENT) * SIZE_STEP_PERCENT + SIZE_STEP_PERCENT);
