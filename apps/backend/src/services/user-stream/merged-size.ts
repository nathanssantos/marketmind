import { roundToDecimals } from '../../utils/formatters';
import { coverageOfFill, type FillCoverage, type TrackedFill } from './fill-reports';

export interface PositionSize {
  quantity: number;
  entryPrice: number;
}

export interface PositionMerge {
  stored: PositionSize;
  added: PositionSize;
  onTheExchange: PositionSize | null;
  isTheOnlyEntry: boolean;
  trackedFill: TrackedFill | undefined;
  mayBeCountedAlready: boolean;
}

export interface MergedSize extends PositionSize {
  isConfirmed: boolean;
}

const addSizes = (stored: PositionSize, added: PositionSize): PositionSize => {
  const quantity = roundToDecimals(stored.quantity + added.quantity);
  const entryPrice = stored.entryPrice > 0 && quantity > 0
    ? (stored.quantity * stored.entryPrice + added.quantity * added.entryPrice) / quantity
    : added.entryPrice;
  return { quantity, entryPrice };
};

const coverageOfAdd = ({ added, trackedFill, mayBeCountedAlready }: PositionMerge): FillCoverage => {
  if (trackedFill) return coverageOfFill(trackedFill, added.quantity);
  return mayBeCountedAlready ? 'UNKNOWN' : 'NOT_COVERED';
};

export const mergeSizes = (merge: PositionMerge): MergedSize => {
  const { stored, added, onTheExchange, isTheOnlyEntry } = merge;
  if (!isTheOnlyEntry) return { ...addSizes(stored, added), isConfirmed: true };
  if (onTheExchange) return { ...onTheExchange, isConfirmed: true };

  const coverage = coverageOfAdd(merge);
  if (coverage === 'NOT_COVERED') return { ...addSizes(stored, added), isConfirmed: true };
  return { ...stored, isConfirmed: coverage === 'COVERED' };
};
