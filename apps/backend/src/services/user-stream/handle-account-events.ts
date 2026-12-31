import { eq } from 'drizzle-orm';
import { isTransferReason } from '../../constants/income-types';
import { db } from '../../db';
import { tradeExecutions, wallets } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { logHandlerAction } from '../binance/binance-event-logger';
import { futuresExecutionsOfSymbol } from '../executions/futures-executions';
import { applyTransferDelta } from '../wallet-balance';
import { getWebSocketService } from '../websocket';
import { endConditionalOrder } from './ended-order';
import { rememberPositionReports } from './fill-reports';
import { syncPositionsFromAccountUpdate } from './position-report-sync';
import {
  announceEntryNotFilled,
  announceRefusedConditionalOrder,
  announceRefusedLeg,
  findOpenTradeHoldingOrder,
  hasTradeJustClosed,
} from './refused-order-notice';
import type {
  UserStreamContext,
  FuturesAccountUpdate,
  FuturesMarginCall,
  FuturesAccountConfigUpdate,
  FuturesConditionalOrderReject,
} from './types';

export async function handleAccountUpdate(
  ctx: UserStreamContext,
  walletId: string,
  event: FuturesAccountUpdate
): Promise<void> {
  try {
    rememberPositionReports(walletId, event);

    const { E: eventTime, a: accountData } = event;
    const { m: reason, B: balances, P: positionUpdates } = accountData;

    logger.info(
      {
        walletId,
        reason,
        balanceCount: balances.length,
        positionCount: positionUpdates.length,
      },
      '[FuturesUserStream] Account update received'
    );
    logHandlerAction({
      handler: 'account-update',
      walletId,
      action: 'received',
      extra: { reason, balanceCount: balances.length, positionCount: positionUpdates.length },
    });

    const usdtBalance = balances.find((b) => b.a === 'USDT');
    const wallet = usdtBalance ? await ctx.getCachedWallet(walletId) : null;

    if (usdtBalance && wallet) {
      const newBalance = parseFloat(usdtBalance.wb);
      const previousBalance = wallet.currentBalance ? parseFloat(wallet.currentBalance) : 0;
      const delta = newBalance - previousBalance;

      ctx.invalidateWalletCache(walletId);

      if (isTransferReason(reason) && delta !== 0) {
        await applyTransferDelta({
          walletId,
          userId: wallet.userId,
          asset: 'USDT',
          deltaAmount: delta,
          eventTime: eventTime ?? Date.now(),
          reason,
          newBalance,
        });
      } else {
        await db
          .update(wallets)
          .set({
            currentBalance: newBalance.toString(),
            totalWalletBalance: newBalance.toString(),
            updatedAt: new Date(),
          })
          .where(eq(wallets.id, walletId));

        logger.trace(
          { walletId, newBalance, reason },
          '[FuturesUserStream] Wallet balance synced from account update'
        );
      }
    }

    const wsService = getWebSocketService();
    if (wsService) {
      wsService.emitWalletUpdate(walletId, { reason, balances, positions: positionUpdates });
    }

    if (positionUpdates.length > 0 && !!ctx.connections.get(walletId)) {
      await syncPositionsFromAccountUpdate({ ctx, walletId, reportTime: event.T }, positionUpdates);
    }
  } catch (error) {
    logger.error(
      {
        walletId,
        error: serializeError(error),
      },
      '[FuturesUserStream] Error handling account update'
    );
  }
}

export function handleMarginCall(
  _ctx: UserStreamContext,
  walletId: string,
  event: FuturesMarginCall
): void {
  try {
    const { cw: crossWalletBalance, p: positionsAtRisk } = event;

    logger.warn(
      {
        walletId,
        crossWalletBalance,
        positionsAtRiskCount: positionsAtRisk.length,
      },
      '[FuturesUserStream] ! MARGIN CALL received'
    );

    const wsService = getWebSocketService();
    if (wsService) {
      for (const pos of positionsAtRisk) {
        wsService.emitRiskAlert(walletId, {
          type: 'LIQUIDATION_RISK',
          level: 'critical',
          positionId: undefined,
          symbol: pos.s,
          message: `Margin call: ${pos.s} at risk. Maintenance margin: ${pos.mm}, Mark price: ${pos.mp}`,
          data: {
            symbol: pos.s,
            positionSide: pos.ps,
            positionAmount: pos.pa,
            marginType: pos.mt,
            isolatedWallet: pos.iw,
            markPrice: pos.mp,
            unrealizedPnl: pos.up,
            maintenanceMargin: pos.mm,
          },
          timestamp: Date.now(),
        });
      }
    }
  } catch (error) {
    logger.error(
      {
        walletId,
        error: serializeError(error),
      },
      '[FuturesUserStream] Error handling margin call'
    );
  }
}

export function handleConfigUpdate(
  _ctx: UserStreamContext,
  walletId: string,
  event: FuturesAccountConfigUpdate
): void {
  if (event.ac) {
    const newLeverage = event.ac.l;
    const symbol = event.ac.s;
    logger.info(
      { walletId, symbol, leverage: newLeverage },
      '[FuturesUserStream] Leverage updated'
    );

    void db.update(tradeExecutions)
      .set({ leverage: newLeverage })
      .where(futuresExecutionsOfSymbol({ walletId, symbol, status: 'open' }))
      .returning()
      .then((updatedRows) => {
        logger.info({ walletId, symbol, newLeverage, rowsUpdated: updatedRows.length }, '[FuturesUserStream] Updated leverage on open executions');
        const wsService = getWebSocketService();
        if (wsService) {
          for (const row of updatedRows) {
            wsService.emitPositionUpdate(walletId, row);
          }
        }
      })
      .catch((err: unknown) => {
        logger.error({ walletId, symbol, error: serializeError(err) }, '[FuturesUserStream] Failed to update leverage on open executions');
      });
  }

  if (event.ai) {
    logger.info(
      {
        walletId,
        multiAssetMode: event.ai.j,
      },
      '[FuturesUserStream] Multi-asset mode updated'
    );
  }
}

export async function handleConditionalOrderReject(
  _ctx: UserStreamContext,
  walletId: string,
  event: FuturesConditionalOrderReject
): Promise<void> {
  const { s: symbol, i, r: reason } = event.or;
  const orderId = String(i);

  try {
    const cancelledEntry = await endConditionalOrder({ walletId, orderId, status: 'REJECTED', executedQuantity: 0 });
    if (cancelledEntry) {
      logger.warn(
        { walletId, symbol, orderId, reason },
        '[FuturesUserStream] Entry conditional order rejected — pending execution cancelled'
      );
      announceEntryNotFilled({ walletId, symbol, side: cancelledEntry.side, orderId, outcome: 'REJECTED' });
      return;
    }
  } catch (error) {
    logger.error({ walletId, orderId, error: serializeError(error) }, '[FuturesUserStream] Error checking entry execution for conditional reject');
  }

  logger.error({ walletId, symbol, orderId, reason }, '[FuturesUserStream] ! CRITICAL: Conditional order was REJECTED');

  try {
    const holder = await findOpenTradeHoldingOrder({ walletId, symbol, orderId });
    if (holder) {
      const { execution, field } = holder;
      announceRefusedLeg({ walletId, execution, field, orderId, reason });
      logger.error(
        { executionId: execution.id, symbol, orderId, reason, field },
        '[FuturesUserStream] ! CRITICAL: Position protection order REJECTED'
      );
      return;
    }

    if (await hasTradeJustClosed(walletId, symbol)) return;
    announceRefusedConditionalOrder({ walletId, symbol, orderId, reason });
  } catch (error) {
    logger.error(
      { walletId, orderId, error: serializeError(error) },
      '[FuturesUserStream] Error handling conditional order reject'
    );
  }
}
