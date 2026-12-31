import type { ScreenerIndicatorId } from '@marketmind/types';

export const indicatorValueKey = (indicator: ScreenerIndicatorId, params: Record<string, number> = {}): string => {
  const names = Object.keys(params).sort((left, right) => left.localeCompare(right));
  return [indicator, ...names.map((name) => `${name}=${params[name]}`)].join(':');
};
