import { and, eq, sql } from 'drizzle-orm';
import { tradeExecutions, type tradeExecutions as tradeExecutionsTable } from '../../db/schema';
import { wallets } from '../../db/schema';
import { db } from '../../db';
import { closeEntryAsRead } from '../position-sync/entry-on-the-exchange';
import { logger } from '../../logging/logger';
import { cancelOrdersLinkedDuringTheClose } from '../user-stream/protection-link-write';
import { getWebSocketService } from '../websocket';

type ExecutionRow = typeof tradeExecutionsTable.$inferSelect;

interface WalletBroadcastResult {
  currentBalance: string;
  totalWalletBalance: string | null;
}

export const incrementWalletBalanceAndBroadcast = async (
  walletId: string,
  delta: number,
): Promise<WalletBroadcastResult | null> => {
  if (delta === 0) {
    return null;
  }

  const [updated] = await db
    .update(wallets)
    .set({
      currentBalance: sql`CAST(${wallets.currentBalance} AS DECIMAL(20,8)) + ${delta}`,
      totalWalletBalance: sql`CAST(COALESCE(${wallets.totalWalletBalance}, ${wallets.currentBalance}) AS DECIMAL(20,8)) + ${delta}`,
      updatedAt: new Date(),
    })
    .where(eq(wallets.id, walletId))
    .returning({
      currentBalance: wallets.currentBalance,
      totalWalletBalance: wallets.totalWalletBalance,
    });

  if (!updated) {
    logger.warn({ walletId, delta }, '[wallet-broadcast] update returned no rows');
    return null;
  }

  const wsService = getWebSocketService();
  if (wsService && updated.currentBalance) {
    wsService.emitWalletUpdate(walletId, {
      walletId,
      currentBalance: updated.currentBalance,
      totalWalletBalance: updated.totalWalletBalance,
    });
  }

  return {
    currentBalance: updated.currentBalance ?? '0',
    totalWalletBalance: updated.totalWalletBalance,
  };
};

interface PositionClosedEventOptions {
  walletId: string;
  execution: ExecutionRow;
  exitPrice: number;
  pnl: number;
  pnlPercent: number;
  exitReason: string | null | undefined;
  symbol?: string;
}

export const emitPositionClosedEvents = (opts: PositionClosedEventOptions): void => {
  const wsService = getWebSocketService();
  if (!wsService) return;

  const symbol = opts.symbol ?? opts.execution.symbol;
  const exitPriceStr = opts.exitPrice.toString();
  const pnlStr = opts.pnl.toString();
  const pnlPercentStr = opts.pnlPercent.toString();

  wsService.emitOrderUpdate(opts.walletId, {
    id: opts.execution.id,
    symbol,
    status: 'closed',
    exitPrice: exitPriceStr,
    pnl: pnlStr,
    pnlPercent: pnlPercentStr,
    exitReason: opts.exitReason,
  });

  wsService.emitPositionClosed(opts.walletId, {
    positionId: opts.execution.id,
    symbol,
    side: opts.execution.side,
    exitReason: opts.exitReason ?? 'UNKNOWN',
    pnl: opts.pnl,
    pnlPercent: opts.pnlPercent,
    exitPrice: opts.exitPrice,
  });
};

export interface CloseExecutionPatch {
  exitPrice: number | null;
  exitReason: string;
  exitSource: string;
  pnl: number;
  pnlPercent: number;
  quantity?: number;
  entryPrice?: number;
  fees?: number;
  entryFee?: number;
  commissionAsset?: string;
  exitFee?: number;
  exitOrderId?: string | null;
  partialClosePnl?: number;
}

interface CloseExecutionOptions {
  exchangeReportsBalance?: boolean;
  balanceChange?: number;
  onlyIfSizeAndEntryAreAsRead?: boolean;
}

interface CloseExecutionResult {
  closed: boolean;
  walletBalance: WalletBroadcastResult | null;
}

export const closingColumnsOf = (patch: CloseExecutionPatch) => ({
  status: 'closed' as const,
  exitPrice: patch.exitPrice !== null ? patch.exitPrice.toString() : null,
  exitReason: patch.exitReason,
  exitSource: patch.exitSource,
  pnl: patch.pnl.toString(),
  pnlPercent: patch.pnlPercent.toString(),
  ...(patch.quantity !== undefined ? { quantity: patch.quantity.toString() } : {}),
  ...(patch.entryPrice !== undefined ? { entryPrice: patch.entryPrice.toString() } : {}),
  ...(patch.fees !== undefined ? { fees: patch.fees.toString() } : {}),
  ...(patch.entryFee !== undefined ? { entryFee: patch.entryFee.toString() } : {}),
  ...(patch.commissionAsset !== undefined ? { commissionAsset: patch.commissionAsset } : {}),
  ...(patch.exitFee !== undefined ? { exitFee: patch.exitFee.toString() } : {}),
  ...(patch.exitOrderId !== undefined ? { exitOrderId: patch.exitOrderId } : {}),
  ...(patch.partialClosePnl !== undefined
    ? { partialClosePnl: patch.partialClosePnl.toString() }
    : {}),
  stopLossAlgoId: null,
  stopLossOrderId: null,
  takeProfitAlgoId: null,
  takeProfitOrderId: null,
  closedAt: new Date(),
  updatedAt: new Date(),
});

export const closeExecutionAndBroadcast = async (
  execution: ExecutionRow,
  patch: CloseExecutionPatch,
  options: CloseExecutionOptions = {},
): Promise<CloseExecutionResult> => {
  const closingColumns = closingColumnsOf(patch);
  const closedNow = options.onlyIfSizeAndEntryAreAsRead
    ? await closeEntryAsRead(execution, closingColumns)
    : (await db
        .update(tradeExecutions)
        .set(closingColumns)
        .where(
          and(
            eq(tradeExecutions.id, execution.id),
            eq(tradeExecutions.status, 'open'),
          ),
        )
        .returning({ id: tradeExecutions.id }))[0];

  if (!closedNow) {
    logger.info(
      { executionId: execution.id, symbol: execution.symbol, exitSource: patch.exitSource },
      '[closeExecutionAndBroadcast] Already closed, or changed since it was read — skipping wallet broadcast and emit',
    );
    return { closed: false, walletBalance: null };
  }

  cancelOrdersLinkedDuringTheClose(execution);

  logger.info(
    {
      executionId: execution.id,
      walletId: execution.walletId,
      symbol: execution.symbol,
      exitSource: patch.exitSource,
      exitReason: patch.exitReason,
      pnl: patch.pnl,
    },
    '[closeExecutionAndBroadcast] Closed exec',
  );

  const balanceChange = options.balanceChange ?? patch.pnl - parseFloat(execution.partialClosePnl ?? '0');
  const walletBalance = balanceChange !== 0 && !options.exchangeReportsBalance
    ? await incrementWalletBalanceAndBroadcast(execution.walletId, balanceChange)
    : null;

  emitPositionClosedEvents({
    walletId: execution.walletId,
    execution,
    symbol: execution.symbol,
    exitPrice: patch.exitPrice ?? 0,
    pnl: patch.pnl,
    pnlPercent: patch.pnlPercent,
    exitReason: patch.exitReason,
  });

  return { closed: true, walletBalance };
};
