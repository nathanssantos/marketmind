import { and, eq, isNull, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { db } from '../../db';
import { autoTradingConfig, tradeExecutions } from '../../db/schema';
import { wasCancelledByTheApp } from '../executions/app-cancelled-orders';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { cancelFuturesAlgoOrder } from '../binance/binance-futures-client';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { logger, serializeError } from '../../logging/logger';
import { linkOpenOrdersToEmptyLegs, linkOrderToEmptyLeg, type LegLink } from '../order-sync/order-sync-empty-legs';
import { assignProtectionOrders, collectPendingEntryOrderIds, isAppOwnAlgoOrder } from '../order-sync/order-sync-matching';
import { belongsToReducedPosition } from '../order-sync/order-sync-reduced-positions';
import { notifyProtectionGoneOnce, readProtectionDisappearance } from '../order-sync/order-sync-vanished-protection';
import { sideOfPosition } from '../position-sync/position-sync-open-entries';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import { isEntryPlacementRunning } from '../user-stream/entry-placement';
import type { AuditContext, TradeExecutionRecord } from './audit-types';
import { hasEndedWithNothingExecuted, isUnknownToTheExchange } from './pending-entry-outcome';
import { readTicketOrderIds } from './ticket-orders';

const PROTECTION_FIELDS: readonly ProtectionOrderField[] = ['stopLoss', 'takeProfit'];

interface ProtectionLink {
  algoId: string | null;
  orderId: string | null;
}

const hasConditionalOrderEnded = async ({ client, openAlgoOrderIds }: AuditContext, algoId: string): Promise<boolean> =>
  !openAlgoOrderIds.has(algoId)
  && (await readProtectionDisappearance({ client, algoId, seenOpenByThisProcess: false })) === 'WHILE_THE_APP_WAS_OPEN';

const hasRegularOrderEnded = async ({ client, openOrderIds, openAlgoOrderIds }: AuditContext, symbol: string, orderId: string): Promise<boolean> => {
  if (openOrderIds.has(orderId) || openAlgoOrderIds.has(orderId)) return false;
  try {
    return hasEndedWithNothingExecuted(await guardBinanceCall(() => client.getOrder({ symbol, orderId: Number(orderId) })));
  } catch (error) {
    if (isUnknownToTheExchange(error)) return true;
    logger.warn({ symbol, orderId, error: serializeError(error) }, '[startup-audit] Linked protection order could not be read — link kept');
    return false;
  }
};

const linkOf = (execution: TradeExecutionRecord, field: ProtectionOrderField): ProtectionLink =>
  field === 'stopLoss'
    ? { algoId: execution.stopLossAlgoId, orderId: execution.stopLossOrderId }
    : { algoId: execution.takeProfitAlgoId, orderId: execution.takeProfitOrderId };

const haveAllOrdersEnded = async (ctx: AuditContext, symbol: string, { algoId, orderId }: ProtectionLink): Promise<boolean> => {
  if (!algoId && !orderId) return false;
  if (algoId && !(await hasConditionalOrderEnded(ctx, algoId))) return false;
  return !orderId || hasRegularOrderEnded(ctx, symbol, orderId);
};

const holds = (column: PgColumn, id: string | null): SQL => (id === null ? isNull(column) : eq(column, id));

const removeEndedProtection = async (executionId: string, field: ProtectionOrderField, { algoId, orderId }: ProtectionLink): Promise<boolean> => {
  const isStop = field === 'stopLoss';
  const removed = await db
    .update(tradeExecutions)
    .set({
      ...(isStop
        ? { stopLoss: null, stopLossAlgoId: null, stopLossOrderId: null, stopLossIsAlgo: null }
        : { takeProfit: null, takeProfitAlgoId: null, takeProfitOrderId: null, takeProfitIsAlgo: null }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tradeExecutions.id, executionId),
        eq(tradeExecutions.status, 'open'),
        holds(isStop ? tradeExecutions.stopLossAlgoId : tradeExecutions.takeProfitAlgoId, algoId),
        holds(isStop ? tradeExecutions.stopLossOrderId : tradeExecutions.takeProfitOrderId, orderId)
      )
    )
    .returning({ id: tradeExecutions.id });
  return removed.length > 0;
};

const reportRemovedProtection = ({ ctx: { dryRun, positions }, execution, field, link: { algoId, orderId } }: {
  ctx: AuditContext;
  execution: TradeExecutionRecord;
  field: ProtectionOrderField;
  link: ProtectionLink;
}): void => {
  const { symbol, side } = execution;
  const removedOrderId = algoId ?? orderId;
  const isHeld = positions.some((position) => position.symbol === symbol && parseFloat(position.positionAmt) !== 0 && sideOfPosition(position) === side);
  if (dryRun || !removedOrderId || !isHeld || wasCancelledByTheApp({ symbol, orderId: removedOrderId })) return;
  notifyProtectionGoneOnce({ position: execution, field, orderId: removedOrderId });
};

export async function auditProtection(ctx: AuditContext): Promise<void> {
  const { wallet, dryRun, summary, client, dbOpenExecutions, openAlgoOrders, linkedAlgoIds, reducedPositions } = ctx;
  const executionsToCheck = dbOpenExecutions.filter((execution) => !belongsToReducedPosition(execution, reducedPositions));

  for (const dbExec of executionsToCheck) {
    let hasEndedProtection = false;

    for (const field of PROTECTION_FIELDS) {
      const link = linkOf(dbExec, field);
      if (!(await haveAllOrdersEnded(ctx, dbExec.symbol, link))) continue;
      if (!dryRun && !(await removeEndedProtection(dbExec.id, field, link))) continue;

      hasEndedProtection = true;
      reportRemovedProtection({ ctx, execution: dbExec, field, link });
      logger.info(
        { walletId: wallet.id, symbol: dbExec.symbol, executionId: dbExec.id, field, ...link, dryRun },
        '[startup-audit] Protection order ended on the exchange — removed from the trade with its price'
      );
    }

    if (!hasEndedProtection) continue;
    if (!dryRun) binancePriceStreamService.invalidateExecutionCache(dbExec.symbol);
    summary.fixed++;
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

  const linking = { orders: algoOrdersOpenToLinking, linkedAlgoIds };
  const idleTrades = executionsWithNoProtection.filter(({ id }) => !isEntryPlacementRunning(id));
  const stopByExecutionId = assignProtectionOrders({ ...linking, trades: idleTrades.filter(({ stopLoss }) => stopLoss), type: 'STOP_MARKET' });
  const targetByExecutionId = assignProtectionOrders({ ...linking, trades: idleTrades.filter(({ takeProfit }) => takeProfit), type: 'TAKE_PROFIT_MARKET' });
  const ordersOfPricedLegs = idleTrades.flatMap((trade) =>
    ([['stopLoss', stopByExecutionId.get(trade.id)], ['takeProfit', targetByExecutionId.get(trade.id)]] as const)
      .flatMap(([field, order]): LegLink[] => (order ? [{ trade, field, order }] : []))
  );
  const linksOfPricedLegs: LegLink[] = [];
  for (const link of ordersOfPricedLegs) {
    if (dryRun || await linkOrderToEmptyLeg(link)) linksOfPricedLegs.push(link);
  }

  const emptyLegs = await linkOpenOrdersToEmptyLegs({
    walletId: wallet.id,
    client,
    openAlgoOrders: openAlgoOrders.filter(({ algoId }) => !linksOfPricedLegs.some(({ order }) => order.algoId === algoId)),
    positions: ctx.positions,
    reducedPositions,
    dryRun,
  });

  const links = [...linksOfPricedLegs, ...emptyLegs.links];
  for (const { trade, field, order } of links) {
    linkedAlgoIds.add(order.algoId);
    logger.info(
      { walletId: wallet.id, symbol: trade.symbol, executionId: trade.id, field, algoId: order.algoId, triggerPrice: order.triggerPrice, dryRun },
      '[startup-audit] Linked orphan protection order to open execution'
    );
  }
  summary.fixed += new Set(links.map(({ trade }) => trade.id)).size;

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
      if (isAppOwnAlgoOrder(algoOrder, appOwnAlgoOrders) || emptyLegs.undecidedAlgoIds.has(algoOrder.algoId)) continue;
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
