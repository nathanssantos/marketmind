import type { FeeParams, PositionSide, TrailingDistanceMode } from '@marketmind/types';
import { getRoundTripFee } from '@marketmind/types';
import { calculateBreakevenPrice } from './breakeven';

const MIN_STOP_CHANGE_RATIO = 0.001;
const OFFSET_REFERENCE_ATR_RATIO = 0.005;

const AUTO_OFFSETS_CALMEST_FIRST = [
  { belowAtrRatio: 0.005, offset: 0 },
  { belowAtrRatio: 0.01, offset: 0.0025 },
  { belowAtrRatio: 0.02, offset: 0.005 },
  { belowAtrRatio: 0.03, offset: 0.0075 },
  { belowAtrRatio: 0.04, offset: 0.01 },
];
const WIDEST_AUTO_OFFSET = 0.015;

export interface StopPastFeesParams {
  entryPrice: number;
  side: PositionSide;
  fees: FeeParams;
}

export interface TrailingOffsetParams {
  configuredOffset: number;
  distanceMode: TrailingDistanceMode | undefined;
  atr: number | undefined;
  price: number;
}

export interface PlaceTrailingStopParams extends StopPastFeesParams {
  candidateStop: number;
  currentStop: number | null;
  currentPrice: number;
  offset: number;
  minChangeRatio?: number;
}

export const calculateAutoStopOffset = (atrRatio: number): number =>
  AUTO_OFFSETS_CALMEST_FIRST.find(({ belowAtrRatio }) => atrRatio < belowAtrRatio)?.offset ?? WIDEST_AUTO_OFFSET;

export const resolveTrailingOffset = ({ configuredOffset, distanceMode, atr, price }: TrailingOffsetParams): number => {
  if (!atr || atr <= 0 || price <= 0) return configuredOffset;

  const atrRatio = atr / price;
  if (distanceMode === 'auto') return calculateAutoStopOffset(atrRatio);
  return configuredOffset * (atrRatio / OFFSET_REFERENCE_ATR_RATIO);
};

interface StopChange {
  newStopLoss: number;
  currentStopLoss: number | null;
  isLong: boolean;
  minChangeRatio?: number;
}

export const shouldUpdateStopLoss = ({ newStopLoss, currentStopLoss, isLong, minChangeRatio = MIN_STOP_CHANGE_RATIO }: StopChange): boolean => {
  if (currentStopLoss === null) return true;

  const changeRatio = Math.abs(newStopLoss - currentStopLoss) / currentStopLoss;
  if (changeRatio < minChangeRatio) return false;

  return isLong ? newStopLoss > currentStopLoss : newStopLoss < currentStopLoss;
};

export const calculateStopPastFees = ({ entryPrice, side, fees }: StopPastFeesParams): number =>
  calculateBreakevenPrice({ entryPrice, side, takerRate: getRoundTripFee(fees) / 2 });

export const raiseStopPastFees = ({ stop, ...position }: StopPastFeesParams & { stop: number }): number => {
  const stopPastFees = calculateStopPastFees(position);
  return position.side === 'LONG' ? Math.max(stop, stopPastFees) : Math.min(stop, stopPastFees);
};

export const isStopBehindPrice = ({ stop, price, side }: { stop: number; price: number; side: PositionSide }): boolean =>
  side === 'LONG' ? stop < price : stop > price;

export const placeTrailingStop = ({
  candidateStop,
  currentStop,
  currentPrice,
  offset,
  minChangeRatio,
  ...position
}: PlaceTrailingStopParams): number | null => {
  const isLong = position.side === 'LONG';
  const offsetStop = candidateStop * (isLong ? 1 - offset : 1 + offset);
  const stop = raiseStopPastFees({ ...position, stop: offsetStop });

  if (!isStopBehindPrice({ stop, price: currentPrice, side: position.side })) return null;
  return shouldUpdateStopLoss({ newStopLoss: stop, currentStopLoss: currentStop, isLong, minChangeRatio }) ? stop : null;
};
