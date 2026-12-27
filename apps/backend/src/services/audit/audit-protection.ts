import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import { cancelFuturesAlgoOrder } from '../binance-futures-client';
import { logger } from '../logger';
import { assignProtectionOrders, collectPendingEntryOrderIds, isAppOwnAlgoOrder } from '../order-sync-matching';
import { belongsToReducedPosition } from '../order-sync-reduced-positions';
import { readProtectionDisappearance } from '../order-sync-vanished-protection';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import type { AuditContext } from './audit-types';
import { readTicketOrderIds } from './ticket-orders';

const canClearLinkWithoutNotice = async (client: AuditContext['client'], algoId: string): Promise<boolean> =>
  (await readProtectionDisappearance({ client, algoId, seenOpenByThisProcess: false })) === 'WHILE_THE_APP_WAS_OPEN';

export async function auditProtection(ctx: AuditContext): Promise<void> {
  const { wallet, dryRun, summary, client, dbOpenExecutions, openAlgoOrderIds, openOrderIds, openAlgoOrders, linkedAlgoIds, reducedPositions } = ctx;
  const executionsToCheck = dbOpenExecutions.filter((execution) => !belongsToReducedPosition(execution, reducedPositions));

  for (const dbExec of executionsToCheck) {
    let hasStaleIds = false;
    const protectionUpdates: {
      stopLossAlgoId?: null;
      stopLossIsAlgo?: null;
      takeProfitAlgoId?: null;
      takeProfitIsAlgo?: null;
      stopLossOrderId?: null;
      takeProfitOrderId?: null;
    } = {};

    if (dbExec.stopLossAlgoId && !openAlgoOrderIds.has(dbExec.stopLossAlgoId) && (await canClearLinkWithoutNotice(client, dbExec.stopLossAlgoId))) {
      logger.info(
        { walletId: wallet.id, symbol: dbExec.symbol, algoId: dbExec.stopLossAlgoId },
        '[startup-audit] Cleared stale SL algo ID'
      );
      protectionUpdates.stopLossAlgoId = null;
      protectionUpdates.stopLossIsAlgo = null;
      hasStaleIds = true;
    }

    if (dbExec.takeProfitAlgoId && !openAlgoOrderIds.has(dbExec.takeProfitAlgoId) && (await canClearLinkWithoutNotice(client, dbExec.takeProfitAlgoId))) {
      logger.info(
        { walletId: wallet.id, symbol: dbExec.symbol, algoId: dbExec.takeProfitAlgoId },
        '[startup-audit] Cleared stale TP algo ID'
      );
      protectionUpdates.takeProfitAlgoId = null;
      protectionUpdates.takeProfitIsAlgo = null;
      hasStaleIds = true;
    }

    if (dbExec.stopLossOrderId && !openOrderIds.has(dbExec.stopLossOrderId)) {
      logger.info(
        { walletId: wallet.id, symbol: dbExec.symbol, orderId: dbExec.stopLossOrderId },
        '[startup-audit] Cleared stale SL order ID'
      );
      protectionUpdates.stopLossOrderId = null;
      hasStaleIds = true;
    }

    if (dbExec.takeProfitOrderId && !openOrderIds.has(dbExec.takeProfitOrderId)) {
      logger.info(
        { walletId: wallet.id, symbol: dbExec.symbol, orderId: dbExec.takeProfitOrderId },
        '[startup-audit] Cleared stale TP order ID'
      );
      protectionUpdates.takeProfitOrderId = null;
      hasStaleIds = true;
    }

    if (hasStaleIds) {
      if (!dryRun) {
        await db
          .update(tradeExecutions)
          .set({ ...protectionUpdates, updatedAt: new Date() })
          .where(eq(tradeExecutions.id, dbExec.id));
      }
      summary.fixed++;
    }
  }

  const pendingEntries = await db
    .select({ entryOrderId: tradeExecutions.entryOrderId })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, wallet.id),
        eq(tradeExecutions.status, 'pending'),
        eq(tradeExecutions.marketType, 'FUTURES')
      )
    );
  const pendingEntryOrderIds = collectPendingEntryOrderIds(pendingEntries);
  const ticketOrderIds = await readTicketOrderIds(wallet.id);
  const algoOrdersOpenToLinking = openAlgoOrders.filter(
    (order) => !pendingEntryOrderIds.has(order.algoId) && !ticketOrderIds.has(order.algoId)
  );

  const executionsWithNoProtection = executionsToCheck.filter(
    (e) =>
      !e.stopLossAlgoId &&
      !e.takeProfitAlgoId &&
      !e.stopLossOrderId &&
      !e.takeProfitOrderId
  );

  const linking = { orders: algoOrdersOpenToLinking, trades: executionsWithNoProtection, linkedAlgoIds };
  const stopByExecutionId = assignProtectionOrders({ ...linking, type: 'STOP_MARKET' });
  const targetByExecutionId = assignProtectionOrders({ ...linking, type: 'TAKE_PROFIT_MARKET' });

  for (const dbExec of executionsWithNoProtection) {
    const slToLink = stopByExecutionId.get(dbExec.id)?.algoId ?? null;
    const tpToLink = targetByExecutionId.get(dbExec.id)?.algoId ?? null;

    if (!slToLink && !tpToLink) continue;

    if (slToLink) linkedAlgoIds.add(slToLink);
    if (tpToLink) linkedAlgoIds.add(tpToLink);

    logger.info(
      { walletId: wallet.id, symbol: dbExec.symbol, executionId: dbExec.id, slToLink, tpToLink },
      '[startup-audit] Linked orphan protection orders to open execution'
    );

    if (!dryRun) {
      await db
        .update(tradeExecutions)
        .set({
          stopLossAlgoId: slToLink,
          stopLossIsAlgo: slToLink !== null,
          takeProfitAlgoId: tpToLink,
          takeProfitIsAlgo: tpToLink !== null,
          updatedAt: new Date(),
        })
        .where(eq(tradeExecutions.id, dbExec.id));
    }

    summary.fixed++;
  }

  const [walletConfig] = await db.select({ autoCancelOrphans: autoTradingConfig.autoCancelOrphans })
    .from(autoTradingConfig)
    .where(eq(autoTradingConfig.walletId, wallet.id))
    .limit(1);

  if (walletConfig?.autoCancelOrphans) {
    const openSymbols = new Set(dbOpenExecutions.map((e) => e.symbol));
    const appOwnAlgoOrders = {
      protectionAlgoOrderIds: linkedAlgoIds,
      pendingEntryOrderIds,
      ticketOrderIds,
      symbolsWithPosition: openSymbols,
    };

    for (const algoOrder of openAlgoOrders) {
      if (isAppOwnAlgoOrder(algoOrder, appOwnAlgoOrders)) continue;
      if (!openSymbols.has(algoOrder.symbol)) continue;
      if (reducedPositions.some(({ symbol }) => symbol === algoOrder.symbol)) continue;

      if (!isFuturesClientOrderIdIssuedByTheApp(algoOrder.clientAlgoId)) {
        summary.warnings.push(`Orphan algo ${algoOrder.algoId} for ${algoOrder.symbol} was not placed by the app and was left on the exchange`);
        logger.warn({ walletId: wallet.id, algoId: algoOrder.algoId, symbol: algoOrder.symbol }, '[startup-audit] Orphan algo order not placed by the app left on the exchange');
        continue;
      }

      logger.info(
        { walletId: wallet.id, symbol: algoOrder.symbol, algoId: algoOrder.algoId, type: algoOrder.type, triggerPrice: algoOrder.triggerPrice },
        '[startup-audit] Cancelling orphan protection algo order'
      );

      if (!dryRun) {
        try {
          await cancelFuturesAlgoOrder(client, algoOrder.algoId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          summary.warnings.push(`Failed to cancel orphan algo ${algoOrder.algoId} for ${algoOrder.symbol}: ${msg}`);
          logger.warn({ walletId: wallet.id, algoId: algoOrder.algoId, symbol: algoOrder.symbol, err: msg }, '[startup-audit] Failed to cancel orphan algo order');
        }
      }

      summary.fixed++;
    }
  }
}
