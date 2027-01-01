import type { PositionSide } from '@marketmind/types';
import { roundToDecimals } from '../../utils/formatters';
import { sizeOnSide } from './fill-reports';
import type { PositionAfterFill } from './position-after-fill';

export interface EntryOnSide {
  id: string;
  side: PositionSide;
  quantity: string;
}

export interface ExitFillShare<Entry extends EntryOnSide> {
  execution: Entry;
  closedQuantity: number;
  quantityLeft: number;
}

export interface ExitFillOnSide<Entry extends EntryOnSide> {
  execution: Entry;
  otherEntriesOnSide: Entry[];
  filledQuantity: number;
  closesTheWholeEntry: boolean;
  position: PositionAfterFill;
}

export const OPPOSITE_SIDE: Record<PositionSide, PositionSide> = { LONG: 'SHORT', SHORT: 'LONG' };

export const quantityOpenedByAFlip = (
  { execution, filledQuantity, position }: Pick<ExitFillOnSide<EntryOnSide>, 'execution' | 'filledQuantity' | 'position'>,
  quantityClosed: number,
): number => {
  const heldOnTheOtherSide = sizeOnSide(position.positionAmt, OPPOSITE_SIDE[execution.side]);
  return Math.max(0, roundToDecimals(Math.min(heldOnTheOtherSide, filledQuantity - quantityClosed)));
};

export const shareExitFill = <Entry extends EntryOnSide>({
  execution,
  otherEntriesOnSide,
  filledQuantity,
  closesTheWholeEntry,
  position,
}: ExitFillOnSide<Entry>): ExitFillShare<Entry>[] => {
  const openedByAFlip = sizeOnSide(position.positionAmt, OPPOSITE_SIDE[execution.side]);
  const closedQuantity = roundToDecimals(openedByAFlip < filledQuantity ? filledQuantity - openedByAFlip : filledQuantity);

  if (otherEntriesOnSide.length === 0) {
    const sizeLeft = sizeOnSide(position.positionAmt, execution.side);
    const isANewerPosition = !position.isExactlyAtTheFill && closesTheWholeEntry && sizeLeft >= parseFloat(execution.quantity);
    return [{ execution, closedQuantity, quantityLeft: isANewerPosition ? 0 : sizeLeft }];
  }

  let toShare = closedQuantity;
  return [execution, ...otherEntriesOnSide].flatMap((entry) => {
    const quantity = parseFloat(entry.quantity);
    const share = Math.min(quantity, toShare);
    toShare = roundToDecimals(toShare - share);
    return share > 0 ? [{ execution: entry, closedQuantity: share, quantityLeft: roundToDecimals(quantity - share) }] : [];
  });
};
