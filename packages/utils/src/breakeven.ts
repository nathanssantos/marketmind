import type { PositionSide } from '@marketmind/types';
import { getFeeRateForVipLevel } from '@marketmind/types';

export interface BreakevenParams {
  entryPrice: number;
  side: PositionSide;
  takerRate?: number;
}

const DEFAULT_TAKER_RATE = getFeeRateForVipLevel('FUTURES', 0, 'TAKER');

export const calculateBreakevenPrice = ({
  entryPrice,
  side,
  takerRate = DEFAULT_TAKER_RATE,
}: BreakevenParams): number => {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return entryPrice;
  if (!Number.isFinite(takerRate) || takerRate <= 0) return entryPrice;
  if (takerRate >= 1) return entryPrice;

  if (side === 'LONG') {
    return entryPrice * (1 + takerRate) / (1 - takerRate);
  }
  return entryPrice * (1 - takerRate) / (1 + takerRate);
};
