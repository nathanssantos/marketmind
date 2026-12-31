import { fractionOf } from './anchors';
import type { CoordinateMapper } from './types';

export const resolveDrawingIndex = (
  storedIndex: number,
  storedTime: number | undefined,
  mapper: CoordinateMapper,
): number => {
  if (storedTime === undefined) return storedIndex;
  const resolved = mapper.timeToIndex(storedTime);
  if (resolved < 0) return storedIndex;
  const resolvedTime = mapper.getKlineTime(resolved);
  if (resolvedTime !== storedTime) return storedIndex;
  return resolved + fractionOf(storedIndex);
};
