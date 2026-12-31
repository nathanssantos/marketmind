import type { PositionSide } from '@marketmind/types';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { toStoredAmount } from '../../utils/stored-decimals';
import type { FuturesAlgoOrder } from '../binance/binance-futures-client';
import { closeEntryAsRead, isSideStillFlat } from '../position-sync/entry-on-the-exchange';
import { logger } from '../../logging/logger';
import { resolveOrphanedExecutionExit } from '../executions/orphaned-execution-exit';
import { assignProtectionOrders } from '../order-sync/order-sync-matching';
import { findEntriesExplainingPosition } from '../position-sync/position-sync-pending-entries';
import { cancelStoredProtectionOrders } from '../user-stream/orders-after-close';
import type { AuditContext, ExchangePosition, TradeExecutionRecord } from './audit-types';
import { generateExecutionId } from './audit-types';
import { readTicketOrderIds } from './ticket-orders';

const whenPositive = (amount: number): string | null => (amount > 0 ? amount.toString() : null);

const closeOrphanedExecution = async (ctx: AuditContext, dbExec: TradeExecutionRecord): Promise<void> => {
  const { wallet, dryRun, summary, client } = ctx;
  const orphan = { walletId: wallet.id, symbol: dbExec.symbol, executionId: dbExec.id };
  logger.info(orphan, '[startup-audit] Open execution with no position on the exchange');

  const { exitPrice, pnl, pnlPercent, totalFees, entryFee, entryFeeAsset, exitFee } = await resolveOrphanedExecutionExit(client, dbExec);
  const exitReason = exitPrice > 0 ? 'AUDIT_SYNC' : 'SYNC_INCOMPLETE';

  if (!(await isSideStillFlat(client, dbExec))) {
    logger.info(orphan, '[startup-audit] Position not confirmed as gone — left as it is');
    return;
  }

  if (!dryRun) {
    const closedNow = await closeEntryAsRead(dbExec, {
      status: 'closed',
      exitSource: 'AUDIT',
      exitReason,
      exitPrice: whenPositive(exitPrice),
      pnl: pnl !== 0 ? pnl.toString() : null,
      pnlPercent: pnlPercent !== 0 ? pnlPercent.toString() : null,
      fees: whenPositive(totalFees),
      entryFee: whenPositive(entryFee),
      commissionAsset: entryFeeAsset,
      exitFee: whenPositive(exitFee),
      stopLossAlgoId: null,
      stopLossOrderId: null,
      takeProfitAlgoId: null,
      takeProfitOrderId: null,
      closedAt: new Date(),
      updatedAt: new Date(),
    });

    if (!closedNow) {
      logger.info(orphan, '[startup-audit] Orphaned execution was closed or changed by another path meanwhile — left as it is');
      return;
    }

    await cancelStoredProtectionOrders(client, closedNow);
  }

  logger.info({ ...orphan, exitPrice, pnl, exitReason, dryRun }, '[startup-audit] Closed orphaned execution');
  summary.fixed++;
};

interface UnknownPosition {
  symbol: string;
  position: ExchangePosition;
  algoOrdersOpenToLinking: FuturesAlgoOrder[];
}

const createMissingExecution = async (ctx: AuditContext, { symbol, position, algoOrdersOpenToLinking }: UnknownPosition): Promise<void> => {
  const { wallet, dryRun, summary, client, dbPendingExecutions, linkedAlgoIds } = ctx;
  const positionAmt = parseFloat(String(position.positionAmt));
  const entryPrice = parseFloat(String(position.entryPrice));
  const side: PositionSide = positionAmt > 0 ? 'LONG' : 'SHORT';
  const pendingEntries = dbPendingExecutions.filter((entry) => entry.symbol === symbol && entry.side === side);
  const explainingEntries = await findEntriesExplainingPosition({ client, symbol, pendingEntries });
  if (explainingEntries.length > 0) {
    logger.info(
      { walletId: wallet.id, symbol, side, explainingEntries },
      '[startup-audit] Position on the exchange is explained by a pending entry — left for position sync'
    );
    return;
  }

  const executionId = generateExecutionId();
  const quantity = toStoredAmount(Math.abs(positionAmt));
  const algoToLink = (type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET'): string | null =>
    assignProtectionOrders({
      orders: algoOrdersOpenToLinking,
      trades: [{ id: executionId, symbol, side, quantity, stopLoss: null, takeProfit: null }],
      linkedAlgoIds,
      type,
    }).get(executionId)?.algoId ?? null;
  const slAlgoToLink = algoToLink('STOP_MARKET');
  const tpAlgoToLink = algoToLink('TAKE_PROFIT_MARKET');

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
};

export async function auditPositions(ctx: AuditContext): Promise<void> {
  const { wallet, readStartedAt, dbOpenExecutions, exchangePositionsBySymbol, openAlgoOrders } = ctx;

  for (const dbExec of dbOpenExecutions) {
    if (exchangePositionsBySymbol.has(dbExec.symbol)) exchangePositionsBySymbol.delete(dbExec.symbol);
    else if (dbExec.openedAt.getTime() < readStartedAt) await closeOrphanedExecution(ctx, dbExec);
  }

  const ticketOrderIds = await readTicketOrderIds(wallet.id);
  const algoOrdersOpenToLinking = openAlgoOrders.filter((order) => !ticketOrderIds.has(order.algoId));

  for (const [symbol, position] of exchangePositionsBySymbol) {
    await createMissingExecution(ctx, { symbol, position, algoOrdersOpenToLinking });
  }
}
