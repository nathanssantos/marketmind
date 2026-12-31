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

const applyInItsTurn = async (
  computedFrom: TradeExecution,
  newStopLoss: number,
  oldStopLoss: number | null,
  isFirstActivation?: boolean,
  currentExtremePrice?: number
): Promise<boolean> => {
  if (hasPendingLinkWrite(computedFrom.id)) {
    await finishPendingLinkWrite(computedFrom.id).catch((error: unknown) => {
      logger.warn({ executionId: computedFrom.id, error: serializeError(error) }, '[TrailingStop] Move left for the next pass, the ids of the resized orders are not written yet');
    });
    return false;
  }

  let execution = await readUnlessItChanged(computedFrom);
  if (!execution) {
    logger.info({ executionId: computedFrom.id, newStopLoss }, '[TrailingStop] Move dropped, the trade closed or changed after it was computed');
    return false;
  }

  let replacement: { wallet: Wallet; result: ProtectionOrderResult } | null = null;
  let stopLossInPlace = newStopLoss.toString();
  const wallet = await readWalletOnTheExchange(execution);
  const isLiveSpot = wallet !== null && isLiveBinanceSpotWallet(wallet);
  const hasItsStopOnTheExchange = wallet !== null && (isLiveSpot || execution.marketType === 'FUTURES');

  if (hasItsStopOnTheExchange && !hasStopOrder(execution)) {
    await warnOnceOfAMissingStop(execution);
    return false;
  }

  if (hasItsStopOnTheExchange) {
    try {
      if (isLiveSpot) {
        execution = await changeSpotProtection({ wallet, executionId: execution.id, levels: { stopLoss: newStopLoss } });
        stopLossInPlace = execution.stopLoss ?? stopLossInPlace;
        executionsWarnedOfAFailedMove.delete(execution.id);
      } else {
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
        replacement = { wallet, result };
        executionsWarnedOfAFailedMove.delete(execution.id);
        logger.info({ algoId: result.algoId, executionId: execution.id }, '[TrailingStop] SL order updated via protection-orders service');
      }
    } catch (error) {
      warnOnceOfAFailedMove(execution, error);
      if (error instanceof BinanceIpBannedError) throw error;
      logger.error({ error: serializeError(error), executionId: execution.id }, '[TrailingStop] Failed to update SL order on Binance');
      return false;
    }
  }

  const isLong = execution.side === 'LONG';

  const updateData: Partial<TradeExecution> = { stopLoss: stopLossInPlace };

  if (isFirstActivation) {
    updateData.trailingActivatedAt = new Date();
    if (currentExtremePrice !== undefined) {
      if (isLong) {
        updateData.highestPriceSinceTrailingActivation = currentExtremePrice.toString();
      } else {
        updateData.lowestPriceSinceTrailingActivation = currentExtremePrice.toString();
      }
    }
    logger.info({ executionId: execution.id, currentExtremePrice }, '[TrailingStop] First activation - saving activation data');
  } else if (currentExtremePrice !== undefined) {
    if (isLong) {
      const currentHighest = execution.highestPriceSinceTrailingActivation
        ? parseFloat(execution.highestPriceSinceTrailingActivation)
        : 0;
      if (currentExtremePrice > currentHighest) {
        updateData.highestPriceSinceTrailingActivation = currentExtremePrice.toString();
      }
    } else {
      const currentLowest = execution.lowestPriceSinceTrailingActivation
        ? parseFloat(execution.lowestPriceSinceTrailingActivation)
        : Infinity;
      if (currentExtremePrice < currentLowest) {
        updateData.lowestPriceSinceTrailingActivation = currentExtremePrice.toString();
      }
    }
  }

  const leg = replacement
    ? placedLegOf({ ...replacement, execution, field: 'stopLoss', update: updateData })
    : { field: 'stopLoss' as const, replaced: linkedOrderOf(execution, 'stopLoss'), update: updateData };
  const { missed } = await linkPlacedLegs({ executionId: execution.id, symbol: execution.symbol, legs: [leg] });
  if (missed.length > 0) return false;

  const wsService = getWebSocketService();
  if (wsService) {
    const side = execution.side;
    const sideLabel = side === 'LONG' ? 'Long' : 'Short';

    wsService.emitTradeNotification(execution.walletId, {
      type: 'TRAILING_STOP_UPDATED',
      title: 'Trailing Stop',
      body: `${sideLabel} ${execution.symbol}: ${oldStopLoss ? formatPrice(oldStopLoss) : '-'} → ${formatPrice(newStopLoss)}`,
      urgency: 'low',
      data: {
        executionId: execution.id,
        symbol: execution.symbol,
        side,
        oldStopLoss: oldStopLoss?.toString(),
        newStopLoss: newStopLoss.toString(),
      },
    });
  }

  return true;
};

export const applyStopLossUpdate = (
  execution: TradeExecution,
  ...move: [newStopLoss: number, oldStopLoss: number | null, isFirstActivation?: boolean, currentExtremePrice?: number]
): Promise<boolean> => withProtectionTurn(execution.id, () => applyInItsTurn(execution, ...move));
