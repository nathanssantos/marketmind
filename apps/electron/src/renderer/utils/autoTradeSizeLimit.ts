const WHOLE_BALANCE_PERCENT = 100;

export const getAutoTradeSizeLimit = (maxPositionSize: string | number | null | undefined): number =>
  Math.min(Number(maxPositionSize ?? WHOLE_BALANCE_PERCENT), WHOLE_BALANCE_PERCENT);
