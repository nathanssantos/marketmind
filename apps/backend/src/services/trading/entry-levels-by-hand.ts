import { checkEntryLevels } from '@marketmind/risk';
import type { PositionSide } from '@marketmind/types';
import { TRADING_CONFIG } from '../../constants';
import { badRequest } from '../../utils/trpc-errors';

interface EntryLevelsByHand {
  side: PositionSide;
  entryPrice: string;
  stopLoss?: string;
  takeProfit?: string;
}

export const rewardToRiskOrRefuse = ({ side, entryPrice, stopLoss, takeProfit }: EntryLevelsByHand): string | null => {
  if (!stopLoss || !takeProfit) return null;

  const { rewardToRisk, refusal } = checkEntryLevels({
    side,
    entryPrice: parseFloat(entryPrice),
    stopLoss: parseFloat(stopLoss),
    takeProfit: parseFloat(takeProfit),
    minRewardToRisk: TRADING_CONFIG.MIN_RISK_REWARD_RATIO,
  });
  if (rewardToRisk === null) {
    throw badRequest('Invalid stop loss - stop loss must be below entry for LONG or above entry for SHORT');
  }

  const ratio = rewardToRisk.toFixed(2);
  if (refusal) throw badRequest(`Risk/reward ratio (${ratio}:1) is below minimum required (${TRADING_CONFIG.MIN_RISK_REWARD_RATIO}:1)`);
  return ratio;
};
