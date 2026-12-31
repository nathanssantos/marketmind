import type { PositionSide } from '@marketmind/types';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { closeEntryAsRead, isSideStillFlat } from '../position-sync/entry-on-the-exchange';
import { logger } from '../../logging/logger';
import { resolveOrphanedExecutionExit } from '../executions/orphaned-execution-exit';
import { assignProtectionOrders } from '../order-sync/order-sync-matching';
import { findEntriesExplainingPosition } from '../position-sync/position-sync-pending-entries';
import { cancelStoredProtectionOrders } from '../user-stream/orders-after-close';
import type { AuditContext } from './audit-types';
import { generateExecutionId } from './audit-types';
import { readTicketOrderIds } from './ticket-orders';

export async function auditPositions(ctx: AuditContext): Promise<void> {
  const { wallet, dryRun, summary, client, readStartedAt, dbOpenExecutions, dbPendingExecutions, exchangePositionsBySymbol, openAlgoOrders, linkedAlgoIds } = ctx;

  for (const dbExec of dbOpenExecutions) {
    const exchangePos = exchangePositionsBySymbol.get(dbExec.symbol);

    if (!exchangePos) {
      if (dbExec.openedAt.getTime() >= readStartedAt) continue;

      logger.info(
        { walletId: wallet.id, symbol: dbExec.symbol, executionId: dbExec.id },
        '[startup-audit] Open execution with no position on the exchange'
      );

      const { exitPrice, pnl, pnlPercent, totalFees, entryFee, entryFeeAsset, exitFee } = await resolveOrphanedExecutionExit(client, dbExec);
      const exitReason = exitPrice > 0 ? 'AUDIT_SYNC' : 'SYNC_INCOMPLETE';

      if (!(await isSideStillFlat(client, dbExec))) {
        logger.info(
          { walletId: wallet.id, symbol: dbExec.symbol, executionId: dbExec.id },
          '[startup-audit] Position not confirmed as gone — left as it is'
        );
        continue;
      }

      if (!dryRun) {
        const closedNow = await closeEntryAsRead(dbExec, {
          status: 'closed',
          exitSource: 'AUDIT',
          exitReason,
          exitPrice: exitPrice > 0 ? exitPrice.toString() : null,
          pnl: pnl !== 0 ? pnl.toString() : null,
          pnlPercent: pnlPercent !== 0 ? pnlPercent.toString() : null,
          fees: totalFees > 0 ? totalFees.toString() : null,
          entryFee: entryFee > 0 ? entryFee.toString() : null,
          commissionAsset: entryFeeAsset,
          exitFee: exitFee > 0 ? exitFee.toString() : null,
          stopLossAlgoId: null,
          stopLossOrderId: null,
          takeProfitAlgoId: null,
          takeProfitOrderId: null,
          closedAt: new Date(),
          updatedAt: new Date(),
        });

        if (!closedNow) {
          logger.info(
            { walletId: wallet.id, symbol: dbExec.symbol, executionId: dbExec.id },
            '[startup-audit] Orphaned execution was closed or changed by another path meanwhile — left as it is'
          );
          continue;
        }

        await cancelStoredProtectionOrders(client, closedNow);
      }

      logger.info(
        { walletId: wallet.id, symbol: dbExec.symbol, executionId: dbExec.id, exitPrice, pnl, exitReason, dryRun },
        '[startup-audit] Closed orphaned execution'
      );
      summary.fixed++;
    } else {
      exchangePositionsBySymbol.delete(dbExec.symbol);
    }
  }

  const ticketOrderIds = await readTicketOrderIds(wallet.id);
  const algoOrdersOpenToLinking = openAlgoOrders.filter((order) => !ticketOrderIds.has(order.algoId));

  for (const [symbol, position] of exchangePositionsBySymbol) {
    const positionAmt = parseFloat(String(position.positionAmt));
    const entryPrice = parseFloat(String(position.entryPrice));
    const side: PositionSide = positionAmt > 0 ? 'LONG' : 'SHORT';
    const pendingEntries = dbPendingExecutions.filter((entry) => entry.symbol === symbol && entry.side === side);
    const explainingEntries = await findEntriesExplainingPosition({ client: ctx.client, symbol, pendingEntries });
    if (explainingEntries.length > 0) {
      logger.info(
        { walletId: wallet.id, symbol, side, explainingEntries },
        '[startup-audit] Position on the exchange is explained by a pending entry — left for position sync'
      );
      continue;
    }

    const executionId = generateExecutionId();
    const quantity = Math.abs(positionAmt).toFixed(8);

    const linking = {
      orders: algoOrdersOpenToLinking,
      trades: [{ id: executionId, symbol, side, quantity, stopLoss: null, takeProfit: null }],
      linkedAlgoIds,
    };
    const slAlgoToLink = assignProtectionOrders({ ...linking, type: 'STOP_MARKET' }).get(executionId)?.algoId ?? null;
    const tpAlgoToLink = assignProtectionOrders({ ...linking, type: 'TAKE_PROFIT_MARKET' }).get(executionId)?.algoId ?? null;

    if (slAlgoToLink) linkedAlgoIds.add(slAlgoToLink);
    if (tpAlgoToLink) linkedAlgoIds.add(tpAlgoToLink);

    logger.info(
      { walletId: wallet.id, symbol, side, positionAmt, entryPrice, executionId, slAlgoToLink, tpAlgoToLink },
      '[startup-audit] Found unknown position — creating execution'
    );

    if (!dryRun) {
      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: wallet.userId,
        walletId: wallet.id,
        symbol,
        side,
        entryPrice: entryPrice.toString(),
        quantity,
        openedAt: new Date(),
        status: 'open',
        entryOrderType: 'MARKET',
        marketType: 'FUTURES',
        leverage: position.leverage ?? 1,
        highestPriceSinceEntry: entryPrice.toString(),
        lowestPriceSinceEntry: entryPrice.toString(),
        exitSource: 'MANUAL',
        stopLossAlgoId: slAlgoToLink,
        stopLossIsAlgo: slAlgoToLink !== null,
        takeProfitAlgoId: tpAlgoToLink,
        takeProfitIsAlgo: tpAlgoToLink !== null,
      });
    }

    logger.info(
      { walletId: wallet.id, symbol, executionId, side, slAlgoToLink, tpAlgoToLink, dryRun },
      '[startup-audit] Created missing execution'
    );
    summary.fixed++;
  }
}
