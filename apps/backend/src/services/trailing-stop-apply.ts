import { eq } from 'drizzle-orm';
import { db } from '../db';
import type { TradeExecution } from '../db/schema';
import { tradeExecutions, wallets } from '../db/schema';
import { serializeError } from '../utils/errors';
import { formatPrice } from '../utils/formatters';
import { logger } from './logger';
import { BinanceIpBannedError } from './binance-api-cache';
import { isPaperWallet } from './binance-client';
import type { ProtectionOrderResult } from './protection-orders';
import { updateStopLossOrder } from './protection-orders';
import { hasStopOrder, warnOnceOfAMissingStop } from './trailing-stop-missing-order';
import { finishPendingLinkWrite, hasPendingLinkWrite } from './user-stream/protection-link-write';
import { buildTrailingStopNotMovedToast } from './user-stream/emit-position-toast';
import { getWebSocketService } from './websocket';

const executionsWarnedOfAFailedMove = new Set<string>();

const warnOnceOfAFailedMove = ({ id, walletId, symbol, stopLoss }: TradeExecution, error: unknown): void => {
  if (!stopLoss || executionsWarnedOfAFailedMove.has(id)) return;
  executionsWarnedOfAFailedMove.add(id);
  getWebSocketService()?.emitNotification(walletId, buildTrailingStopNotMovedToast({ symbol, stopLoss, reason: serializeError(error) }));
};

const livesOnTheExchange = async ({ walletId }: TradeExecution): Promise<boolean> => {
  const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId));
  return wallet !== undefined && !isPaperWallet(wallet);
};

export const applyStopLossUpdate = async (
  execution: TradeExecution,
  newStopLoss: number,
  oldStopLoss: number | null,
  isFirstActivation?: boolean,
  currentExtremePrice?: number
): Promise<boolean> => {
  if (hasPendingLinkWrite(execution.id)) {
    await finishPendingLinkWrite(execution.id).catch((error: unknown) => {
      logger.warn({ executionId: execution.id, error: serializeError(error) }, '[TrailingStop] Move left for the next pass, the ids of the resized orders are not written yet');
    });
    return false;
  }

  let replacementOrder: ProtectionOrderResult | null = null;

  if (execution.marketType === 'FUTURES' && !hasStopOrder(execution) && (await livesOnTheExchange(execution))) {
    await warnOnceOfAMissingStop(execution);
    return false;
  }

  if (execution.marketType === 'FUTURES' && hasStopOrder(execution)) {
    try {
      const [wallet] = await db.select().from(wallets).where(eq(wallets.id, execution.walletId)).limit(1);

      if (wallet && !isPaperWallet(wallet)) {
        replacementOrder = await updateStopLossOrder({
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
        executionsWarnedOfAFailedMove.delete(execution.id);
        logger.info({ algoId: replacementOrder.algoId, executionId: execution.id }, '[TrailingStop] SL order updated via protection-orders service');
      }
    } catch (error) {
      warnOnceOfAFailedMove(execution, error);
      if (error instanceof BinanceIpBannedError) throw error;
      logger.error({ error: serializeError(error), executionId: execution.id }, '[TrailingStop] Failed to update SL order on Binance');
      return false;
    }
  }

  const isLong = execution.side === 'LONG';

  const updateData: Record<string, unknown> = {
    stopLoss: newStopLoss.toString(),
    ...(replacementOrder && {
      stopLossAlgoId: replacementOrder.algoId ?? null,
      stopLossOrderId: replacementOrder.orderId ?? null,
      stopLossIsAlgo: replacementOrder.isAlgoOrder,
    }),
    updatedAt: new Date(),
  };

  if (isFirstActivation) {
    updateData['trailingActivatedAt'] = new Date();
    if (currentExtremePrice !== undefined) {
      if (isLong) {
        updateData['highestPriceSinceTrailingActivation'] = currentExtremePrice.toString();
      } else {
        updateData['lowestPriceSinceTrailingActivation'] = currentExtremePrice.toString();
      }
    }
    logger.info({ executionId: execution.id, currentExtremePrice }, '[TrailingStop] First activation - saving activation data');
  } else if (currentExtremePrice !== undefined) {
    if (isLong) {
      const currentHighest = execution.highestPriceSinceTrailingActivation
        ? parseFloat(execution.highestPriceSinceTrailingActivation)
        : 0;
      if (currentExtremePrice > currentHighest) {
        updateData['highestPriceSinceTrailingActivation'] = currentExtremePrice.toString();
      }
    } else {
      const currentLowest = execution.lowestPriceSinceTrailingActivation
        ? parseFloat(execution.lowestPriceSinceTrailingActivation)
        : Infinity;
      if (currentExtremePrice < currentLowest) {
        updateData['lowestPriceSinceTrailingActivation'] = currentExtremePrice.toString();
      }
    }
  }

  await db
    .update(tradeExecutions)
    .set(updateData)
    .where(eq(tradeExecutions.id, execution.id));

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

    wsService.emitPositionUpdate(execution.walletId, {
      id: execution.id,
      status: 'open',
      stopLoss: newStopLoss.toString(),
    });
  }

  return true;
};
