import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import type { TradeExecution, Wallet } from '../../db/schema';
import { tradeExecutions, wallets } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { formatPrice } from '../../utils/formatters';
import { logger } from '../../logging/logger';
import { BinanceIpBannedError } from '../binance/binance-api-cache';
import { isPaperWallet } from '../binance/binance-client';
import type { ProtectionOrderResult } from '../protection/protection-orders';
import { updateStopLossOrder } from '../protection/protection-orders';
import { changeSpotProtection } from '../spot/spot-protection';
import { isLiveBinanceSpotWallet } from '../wallets/wallet-snapshot';
import { withProtectionTurn } from '../protection/protection-turn';
import { hasStopOrder, warnOnceOfAMissingStop } from './trailing-stop-missing-order';
import { linkedOrderOf, placedLegOf } from '../user-stream/placed-protection-leg';
import { finishPendingLinkWrite, hasPendingLinkWrite, linkPlacedLegs } from '../user-stream/protection-link-write';
import { buildTrailingStopNotMovedToast } from '../user-stream/emit-position-toast';
import { getWebSocketService } from '../websocket';

const executionsWarnedOfAFailedMove = new Set<string>();

const warnOnceOfAFailedMove = ({ id, walletId, symbol, stopLoss }: TradeExecution, error: unknown): void => {
  if (!stopLoss || executionsWarnedOfAFailedMove.has(id)) return;
  executionsWarnedOfAFailedMove.add(id);
  getWebSocketService()?.emitNotification(walletId, buildTrailingStopNotMovedToast({ symbol, stopLoss, reason: serializeError(error) }));
};

const readWalletOnTheExchange = async ({ walletId }: TradeExecution): Promise<Wallet | null> => {
  const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
  return wallet && !isPaperWallet(wallet) ? wallet : null;
};

const COLUMNS_THE_MOVE_WAS_COMPUTED_FROM = ['side', 'entryPrice', 'quantity', 'stopLoss', 'stopLossAlgoId', 'stopLossOrderId'] as const;

const readUnlessItChanged = async (computedFrom: TradeExecution): Promise<TradeExecution | null> => {
  const [current] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, computedFrom.id), eq(tradeExecutions.status, 'open')))
    .limit(1);
  if (!current) return null;
  return COLUMNS_THE_MOVE_WAS_COMPUTED_FROM.every((column) => current[column] === computedFrom[column]) ? current : null;
};

interface StopMove {
  newStopLoss: number;
  oldStopLoss: number | null;
  isFirstActivation?: boolean;
  currentExtremePrice?: number;
}

interface StopInPlace {
  execution: TradeExecution;
  stopLoss: string;
  replacement: { wallet: Wallet; result: ProtectionOrderResult } | null;
}

const moveOnTheExchange = async (execution: TradeExecution, wallet: Wallet, newStopLoss: number): Promise<StopInPlace> => {
  if (isLiveBinanceSpotWallet(wallet)) {
    const moved = await changeSpotProtection({ wallet, executionId: execution.id, levels: { stopLoss: newStopLoss } });
    return { execution: moved, stopLoss: moved.stopLoss ?? newStopLoss.toString(), replacement: null };
  }

  const result = await updateStopLossOrder({
    wallet,
    symbol: execution.symbol,
    side: execution.side,
    quantity: parseFloat(execution.quantity),
    triggerPrice: newStopLoss,
    marketType: 'FUTURES',
    currentAlgoId: execution.stopLossAlgoId,
    currentOrderId: execution.stopLossOrderId,
    currentTriggerPrice: execution.stopLoss,
    executionId: execution.id,
  });
  logger.info({ algoId: result.algoId, executionId: execution.id }, '[TrailingStop] SL order updated via protection-orders service');
  return { execution, stopLoss: newStopLoss.toString(), replacement: { wallet, result } };
};

const putStopInPlace = async (execution: TradeExecution, newStopLoss: number): Promise<StopInPlace | null> => {
  const wallet = await readWalletOnTheExchange(execution);
  if (!wallet || (!isLiveBinanceSpotWallet(wallet) && execution.marketType !== 'FUTURES')) {
    return { execution, stopLoss: newStopLoss.toString(), replacement: null };
  }
  if (!hasStopOrder(execution)) {
    await warnOnceOfAMissingStop(execution);
    return null;
  }

  try {
    const inPlace = await moveOnTheExchange(execution, wallet, newStopLoss);
    executionsWarnedOfAFailedMove.delete(execution.id);
    return inPlace;
  } catch (error) {
    warnOnceOfAFailedMove(execution, error);
    if (error instanceof BinanceIpBannedError) throw error;
    logger.error({ error: serializeError(error), executionId: execution.id }, '[TrailingStop] Failed to update SL order on Binance');
    return null;
  }
};

const extremeToStore = (execution: TradeExecution, { isFirstActivation, currentExtremePrice }: StopMove): Partial<TradeExecution> => {
  if (currentExtremePrice === undefined) return {};
  const { side, highestPriceSinceTrailingActivation: highest, lowestPriceSinceTrailingActivation: lowest } = execution;

  if (side === 'LONG') {
    const isNewHigh = isFirstActivation === true || currentExtremePrice > (highest ? parseFloat(highest) : 0);
    return isNewHigh ? { highestPriceSinceTrailingActivation: currentExtremePrice.toString() } : {};
  }
  const isNewLow = isFirstActivation === true || currentExtremePrice < (lowest ? parseFloat(lowest) : Infinity);
  return isNewLow ? { lowestPriceSinceTrailingActivation: currentExtremePrice.toString() } : {};
};

const announceMove = ({ id, walletId, symbol, side }: TradeExecution, { oldStopLoss, newStopLoss }: StopMove): void => {
  getWebSocketService()?.emitTradeNotification(walletId, {
    type: 'TRAILING_STOP_UPDATED',
    title: 'Trailing Stop',
    body: `${side === 'LONG' ? 'Long' : 'Short'} ${symbol}: ${oldStopLoss ? formatPrice(oldStopLoss) : '-'} → ${formatPrice(newStopLoss)}`,
    urgency: 'low',
    data: {
      executionId: id,
      symbol,
      side,
      oldStopLoss: oldStopLoss?.toString(),
      newStopLoss: newStopLoss.toString(),
    },
  });
};

const applyInItsTurn = async (computedFrom: TradeExecution, move: StopMove): Promise<boolean> => {
  if (hasPendingLinkWrite(computedFrom.id)) {
    await finishPendingLinkWrite(computedFrom.id).catch((error: unknown) => {
      logger.warn({ executionId: computedFrom.id, error: serializeError(error) }, '[TrailingStop] Move left for the next pass, the ids of the resized orders are not written yet');
    });
    return false;
  }

  const current = await readUnlessItChanged(computedFrom);
  if (!current) {
    logger.info({ executionId: computedFrom.id, newStopLoss: move.newStopLoss }, '[TrailingStop] Move dropped, the trade closed or changed after it was computed');
    return false;
  }

  const inPlace = await putStopInPlace(current, move.newStopLoss);
  if (!inPlace) return false;

  const { execution, replacement } = inPlace;
  if (move.isFirstActivation) {
    logger.info({ executionId: execution.id, currentExtremePrice: move.currentExtremePrice }, '[TrailingStop] First activation - saving activation data');
  }
  const update: Partial<TradeExecution> = {
    stopLoss: inPlace.stopLoss,
    ...(move.isFirstActivation && { trailingActivatedAt: new Date() }),
    ...extremeToStore(execution, move),
  };

  const leg = replacement
    ? placedLegOf({ ...replacement, execution, field: 'stopLoss', update })
    : { field: 'stopLoss' as const, replaced: linkedOrderOf(execution, 'stopLoss'), update };
  const { missed } = await linkPlacedLegs({ executionId: execution.id, symbol: execution.symbol, legs: [leg] });
  if (missed.length > 0) return false;

  announceMove(execution, move);
  return true;
};

interface StopLossUpdate {
  execution: TradeExecution;
  newStopLoss: number;
  oldStopLoss: number | null;
  isFirstActivation?: boolean;
  currentExtremePrice?: number;
}

export const applyStopLossUpdate = ({ execution, newStopLoss, oldStopLoss, isFirstActivation, currentExtremePrice }: StopLossUpdate): Promise<boolean> =>
  withProtectionTurn(execution.id, () =>
    applyInItsTurn(execution, { newStopLoss, oldStopLoss, isFirstActivation, currentExtremePrice }));
