import type { PositionSide } from '@marketmind/types';

export type EntryLevelsRefusal = 'STOP_ALREADY_PASSED' | 'REWARD_TOO_SMALL';

export interface EntryLevels {
  side: PositionSide;
  entryPrice: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  minRewardToRisk: number;
}

export interface EntryLevelsCheck {
  rewardToRisk: number | null;
  refusal: EntryLevelsRefusal | null;
}

export const checkEntryLevels = ({ side, entryPrice, stopLoss, takeProfit, minRewardToRisk }: EntryLevels): EntryLevelsCheck => {
  if (stopLoss === undefined || stopLoss === null) return { rewardToRisk: null, refusal: null };

  const direction = side === 'LONG' ? 1 : -1;
  const risk = (entryPrice - stopLoss) * direction;
  if (Number.isNaN(risk) || risk <= 0) return { rewardToRisk: null, refusal: 'STOP_ALREADY_PASSED' };
  if (takeProfit === undefined || takeProfit === null) return { rewardToRisk: null, refusal: null };

  const rewardToRisk = ((takeProfit - entryPrice) * direction) / risk;
  return { rewardToRisk, refusal: rewardToRisk < minRewardToRisk ? 'REWARD_TOO_SMALL' : null };
};
