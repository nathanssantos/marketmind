import { UNIT_MS } from '../../constants';

const FALLBACK_INTERVAL_MS = 14_400_000;

export const getIntervalMs = (interval: string): number => {
  const match = /^(\d+)([mhdw])$/.exec(interval);
  if (!match?.[1] || !match[2]) return FALLBACK_INTERVAL_MS;
  const unitMs = UNIT_MS[match[2]];
  return unitMs ? parseInt(match[1]) * unitMs : FALLBACK_INTERVAL_MS;
};
