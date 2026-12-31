import type { Drawing, KlineWithTime } from '@marketmind/chart-studies';
import { resolveDrawingIndices, translateDrawing } from '@marketmind/chart-studies';

export interface DuplicateOptions {
  offsetIndex?: number;
  offsetPrice?: number;
  targetSymbol?: string;
  targetInterval?: string;
  klines?: readonly KlineWithTime[];
}

let nextCloneSeq = 1;
const generateCloneId = (): string => `drawing-${Date.now()}-clone-${nextCloneSeq++}`;

export const duplicateDrawing = (source: Drawing, options: DuplicateOptions = {}): Drawing => {
  const { offsetIndex = 0, offsetPrice = 0, targetSymbol, targetInterval, klines = [] } = options;
  const now = Date.now();
  const clone: Drawing = {
    ...structuredClone(source),
    id: generateCloneId(),
    symbol: targetSymbol ?? source.symbol,
    interval: targetInterval ?? source.interval,
    createdAt: now,
    updatedAt: now,
  };
  return translateDrawing(resolveDrawingIndices(clone, klines), { index: offsetIndex, price: offsetPrice }, klines);
};
