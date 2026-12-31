import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { isPositive } from '../../utils/is-positive';
import { executionWhileOpen, futuresExecutionsOfSymbol } from '../executions/futures-executions';
import { resolveOrphanedExecutionExit, type OrphanedExecutionExit } from '../executions/orphaned-execution-exit';
import { isSideStillFlat } from '../position-sync/entry-on-the-exchange';
import { closeExecutionAndBroadcast } from '../wallets/wallet-broadcast';
import { getWebSocketService } from '../websocket';
import { rememberStoredSizeBeforeReport } from './exit-order-memory';
import { cancelStoredProtectionOrders } from './orders-after-close';
import type { FuturesAccountUpdate, UserStreamContext } from './types';

const QTY_TOLERANCE = 0.00001;
const PRICE_TOLERANCE = 0.01;
const FLAT_CLOSE_GRACE_MS = 3000;

type PositionReport = FuturesAccountUpdate['a']['P'][number];

interface ReportedAccount {
  ctx: UserStreamContext;
  walletId: string;
  reportTime: number;
}

const resultOfFlatClose = (exit: OrphanedExecutionExit | null) =>
  exit && exit.exitPrice > 0
    ? { exitPrice: exit.exitPrice, pnl: exit.pnl, pnlPercent: exit.pnlPercent, fees: exit.totalFees, entryFee: exit.entryFee, exitFee: exit.exitFee }
    : { exitPrice: null, pnl: 0, pnlPercent: 0 };

const closeIfStillFlat = async ({ ctx, walletId }: ReportedAccount, { id: executionId, symbol }: TradeExecution): Promise<void> => {
  try {
    const [stillOpen] = await db.select().from(tradeExecutions).where(executionWhileOpen(executionId)).limit(1);
    if (!stillOpen) return;
    const apiClient = ctx.connections.get(walletId)?.apiClient;
    const exit = apiClient ? await resolveOrphanedExecutionExit(apiClient, stillOpen) : null;
    if (!apiClient || !(await isSideStillFlat(apiClient, stillOpen))) {
      logger.info(
        { walletId, executionId, symbol },
        '[FuturesUserStream] Position held again or not read — the flat-close timer leaves the trade open',
      );
      return;
    }
    const { closed } = await closeExecutionAndBroadcast(
      stillOpen,
      { exitReason: 'EXCHANGE_FLAT', exitSource: 'EXCHANGE_SYNC', ...resultOfFlatClose(exit) },
      { exchangeReportsBalance: true, onlyIfSizeAndEntryAreAsRead: true },
    );
    if (!closed) {
      logger.info(
        { walletId, executionId, symbol },
        '[FuturesUserStream] Trade closed or changed since it was read — the flat-close timer leaves it as it is',
      );
      return;
    }
    void cancelStoredProtectionOrders(apiClient, stillOpen);
    logger.warn(
      { walletId, executionId, symbol },
      '[FuturesUserStream] ACCOUNT_UPDATE flat-close fallback fired — no ORDER_TRADE_UPDATE arrived for this close',
    );
  } catch (error) {
    logger.error(
      { walletId, executionId, error: serializeError(error) },
      '[FuturesUserStream] Deferred flat-close fallback failed',
    );
  }
};

const closeUnlessTheFillArrivesFirst = (account: ReportedAccount, execution: TradeExecution): void => {
  setTimeout(() => void closeIfStillFlat(account, execution), FLAT_CLOSE_GRACE_MS);
};

const newBreakEvenOf = ({ bep }: PositionReport, { breakevenPrice }: TradeExecution): number | null => {
  const reported = bep ? parseFloat(bep) : null;
  if (reported === null || !isPositive(reported)) return null;
  const stored = breakevenPrice ? parseFloat(breakevenPrice) : null;
  return stored === null || Math.abs(stored - reported) > PRICE_TOLERANCE ? reported : null;
};

const reconcileEntry = async (
  { ctx, walletId, reportTime }: ReportedAccount,
  report: PositionReport,
  { entry, isTheOnlyEntry }: { entry: TradeExecution; isTheOnlyEntry: boolean },
): Promise<void> => {
  const symbol = report.s;
  const exchangeQty = Math.abs(parseFloat(report.pa));
  const exchangeEntryPrice = parseFloat(report.ep);
  const dbQty = parseFloat(entry.quantity);
  const dbEntryPrice = parseFloat(entry.entryPrice);
  const qtyChanged = isTheOnlyEntry && Math.abs(dbQty - exchangeQty) > QTY_TOLERANCE;
  const priceChanged = isTheOnlyEntry && Math.abs(dbEntryPrice - exchangeEntryPrice) > PRICE_TOLERANCE;
  const newBreakEven = newBreakEvenOf(report, entry);

  if (!qtyChanged && !priceChanged && newBreakEven === null) return;

  if (qtyChanged) rememberStoredSizeBeforeReport({ executionId: entry.id, reportTime, storedQuantity: dbQty });

  const [reconciled] = await db
    .update(tradeExecutions)
    .set({
      ...(qtyChanged ? { quantity: exchangeQty.toString() } : {}),
      ...(priceChanged ? { entryPrice: exchangeEntryPrice.toString() } : {}),
      ...(newBreakEven === null ? {} : { breakevenPrice: newBreakEven.toString() }),
      updatedAt: new Date(),
    })
    .where(and(eq(tradeExecutions.id, entry.id), eq(tradeExecutions.status, 'open')))
    .returning();

  logger.info(
    { walletId, symbol, executionId: entry.id, dbQty, exchangeQty, dbEntryPrice, exchangeEntryPrice, qtyChanged, priceChanged },
    '[FuturesUserStream] Reconciled exec qty/entryPrice from ACCOUNT_UPDATE',
  );

  if (!reconciled) return;

  getWebSocketService()?.emitPositionUpdate(walletId, reconciled);

  const sizeIncreased = qtyChanged && exchangeQty > dbQty;
  const hasProtection = reconciled.stopLoss ?? reconciled.takeProfit;
  if (sizeIncreased && hasProtection) ctx.scheduleDebouncedSlTpUpdate(reconciled.id, walletId, symbol, { sizeIncreased });
};

const reconcilePosition = async (account: ReportedAccount, report: PositionReport): Promise<void> => {
  const signedQuantity = parseFloat(report.pa);
  const openEntries = await db
    .select()
    .from(tradeExecutions)
    .where(futuresExecutionsOfSymbol({ walletId: account.walletId, symbol: report.s, status: 'open' }));

  if (signedQuantity === 0) {
    for (const entry of openEntries) closeUnlessTheFillArrivesFirst(account, entry);
    return;
  }

  const sideHeld: PositionSide = signedQuantity > 0 ? 'LONG' : 'SHORT';
  const [entry, ...otherEntriesOnSide] = openEntries.filter(({ side }) => side === sideHeld);
  if (entry) await reconcileEntry(account, report, { entry, isTheOnlyEntry: otherEntriesOnSide.length === 0 });
};

export const syncPositionsFromAccountUpdate = async (account: ReportedAccount, reports: PositionReport[]): Promise<void> => {
  for (const report of reports) {
    try {
      await reconcilePosition(account, report);
    } catch (error) {
      logger.error(
        { walletId: account.walletId, symbol: report.s, error: serializeError(error) },
        '[FuturesUserStream] Failed to sync position from ACCOUNT_UPDATE',
      );
    }
  }
};
