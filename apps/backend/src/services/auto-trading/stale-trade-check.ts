import type { TradeExecution } from '../../db/schema';
import { OPPORTUNITY_COST_CONFIG } from '@marketmind/types';
import { isOpenedByHand, isStopBehindPrice, raiseStopPastFees } from '@marketmind/utils';
import {
  calculatePriceMovementPercent,
  calculateProfitPercent,
  parseNumeric,
  type OpportunityCostConfig,
  type StaleTradeCheck,
} from './opportunity-cost-types';

type Recommendation = Pick<StaleTradeCheck, 'recommendedAction' | 'newStopLoss' | 'reason'>;

interface MeasuredTrade {
  execution: TradeExecution;
  config: OpportunityCostConfig;
  currentPrice: number;
  barsInTrade: number;
  priceMovementPercent: number;
  profitPercent: number;
}

const calculateTightenedStop = ({ execution, config, currentPrice, barsInTrade }: MeasuredTrade): number | null => {
  const { side } = execution;
  const entryPrice = parseNumeric(execution.entryPrice);
  const currentStopLoss = parseNumeric(execution.stopLoss);

  const barsOverThreshold = Math.max(0, barsInTrade - config.timeTightenAfterBars);
  const lockPercent = Math.min(barsOverThreshold * config.timeTightenPercentPerBar, OPPORTUNITY_COST_CONFIG.MAX_LOCK_PERCENT);
  const lockAmount = Math.abs(currentPrice - entryPrice) * (lockPercent / 100);

  const newStopLoss = side === 'LONG'
    ? Math.max(entryPrice + lockAmount, currentStopLoss)
    : Math.min(entryPrice - lockAmount, currentStopLoss);
  if (isOpenedByHand(execution)) return newStopLoss;

  const fees = { marketType: execution.marketType ?? 'FUTURES' };
  const stop = raiseStopPastFees({ stop: newStopLoss, entryPrice, side, fees });
  return isStopBehindPrice({ stop, price: currentPrice, side }) ? stop : null;
};

const alertInsteadOfTightening = (reason: string): Recommendation => ({ recommendedAction: 'ALERT', reason });

const recommendTighterStop = (trade: MeasuredTrade): Recommendation => {
  if (trade.profitPercent <= 0) return alertInsteadOfTightening('Trade stale but in loss - alerting only');
  const newStopLoss = calculateTightenedStop(trade);
  if (newStopLoss === null) return alertInsteadOfTightening('Trade stale but its profit does not cover the fees - alerting only');
  return {
    recommendedAction: 'TIGHTEN',
    newStopLoss,
    reason: `Tightening stop due to stale trade (${trade.barsInTrade} bars, ${trade.priceMovementPercent.toFixed(2)}% movement)`,
  };
};

const RECOMMENDATIONS_WHEN_STALE: Record<OpportunityCostConfig['staleTradeAction'], (trade: MeasuredTrade) => Recommendation> = {
  ALERT_ONLY: ({ barsInTrade, priceMovementPercent }) => ({
    recommendedAction: 'ALERT',
    reason: `Trade stale after ${barsInTrade} bars with only ${priceMovementPercent.toFixed(2)}% movement`,
  }),
  TIGHTEN_STOP: recommendTighterStop,
  AUTO_CLOSE: ({ barsInTrade }) => ({ recommendedAction: 'CLOSE', reason: `Auto-closing stale trade after ${barsInTrade} bars` }),
};

const recommendByTime = (trade: MeasuredTrade): Recommendation => {
  const { config, barsInTrade, profitPercent, execution } = trade;
  const isTimeToTighten = config.timeBasedStopTighteningEnabled && barsInTrade >= config.timeTightenAfterBars && profitPercent > 0;
  const newStopLoss = isTimeToTighten ? calculateTightenedStop(trade) : null;
  if (!newStopLoss || newStopLoss === parseNumeric(execution.stopLoss)) return { recommendedAction: 'NONE' };
  return { recommendedAction: 'TIGHTEN', newStopLoss, reason: `Time-based stop tightening after ${barsInTrade} bars` };
};

export const checkStaleTrade = (execution: TradeExecution, config: OpportunityCostConfig, currentPrice: number): StaleTradeCheck => {
  const entryPrice = parseNumeric(execution.entryPrice);
  const barsInTrade = execution.barsInTrade ?? 0;
  const highestPrice = parseNumeric(execution.highestPriceSinceEntry) || entryPrice;
  const lowestPrice = parseNumeric(execution.lowestPriceSinceEntry) || entryPrice;
  const priceMovementPercent = calculatePriceMovementPercent(entryPrice, highestPrice, lowestPrice, execution.side);
  const profitPercent = calculateProfitPercent(entryPrice, currentPrice, execution.side);
  const isStale = barsInTrade >= config.maxHoldingPeriodBars && priceMovementPercent < config.stalePriceThresholdPercent;

  const trade: MeasuredTrade = { execution, config, currentPrice, barsInTrade, priceMovementPercent, profitPercent };
  const recommendation = isStale ? RECOMMENDATIONS_WHEN_STALE[config.staleTradeAction](trade) : recommendByTime(trade);

  return {
    executionId: execution.id,
    symbol: execution.symbol,
    side: execution.side,
    barsInTrade,
    priceMovementPercent,
    isStale,
    profitPercent,
    currentPrice,
    ...recommendation,
  };
};
