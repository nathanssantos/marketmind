import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../../db';
import { tradeExecutions, type TradeExecution, type Wallet } from '../../../db/schema';
import { logger } from '../../../logging/logger';
import { isPaperWallet } from '../../../services/binance/binance-client';
import { cancelWaitingSpotEntryInTurn } from '../../../services/spot/waiting-spot-orders';
import { settleCancelledLiveEntry } from '../../../services/trading/cancelled-live-entry';
import { isLiveBinanceSpotWallet } from '../../../services/wallets/wallet-snapshot';
import { notFound } from '../../../utils/trpc-errors';
import { cancelFuturesExecutionOrders, cancelSpotExecutionOrders } from '../cancel-execution-helpers';
import { NO_PROTECTION_ORDERS } from '../../../services/executions/no-protection-orders';

const CONDITIONAL_ENTRY_TYPES: ReadonlySet<string> = new Set(['STOP_MARKET', 'TAKE_PROFIT_MARKET']);

const settlesAsLiveLimitEntry = async (wallet: Wallet, execution: TradeExecution): Promise<boolean> => {
  const { status, marketType, symbol, entryOrderId, entryOrderType } = execution;
  const isLiveLimitEntry = !isPaperWallet(wallet) && status === 'pending' && marketType === 'FUTURES'
    && !CONDITIONAL_ENTRY_TYPES.has(entryOrderType ?? '');
  if (!entryOrderId || !isLiveLimitEntry) return false;
  await settleCancelledLiveEntry({ wallet, symbol, orderId: entryOrderId });
  return true;
};

export const readTradeExecution = async ({ id, userId }: Pick<TradeExecution, 'id' | 'userId'>): Promise<TradeExecution> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, id), eq(tradeExecutions.userId, userId)))
    .limit(1);
  if (!execution) throw notFound('Trade execution');
  return execution;
};

export const NOT_OPEN_NOR_PENDING = 'Trade execution is not open or pending';

const warnWhenTheEntryHasNoOrder = ({ id, symbol, entryOrderId }: TradeExecution): void => {
  if (!entryOrderId) logger.warn({ executionId: id, symbol }, 'Pending entry of a live wallet had no order id when it was cancelled');
};

const isSettledAsSpotEntry = (wallet: Wallet, { entryOrderId }: TradeExecution): boolean => entryOrderId !== null && isLiveBinanceSpotWallet(wallet);

const cancelLiveExecutionOrders = async (execution: TradeExecution, wallet: Wallet): Promise<void> => {
  if (execution.marketType === 'FUTURES') return cancelFuturesExecutionOrders(execution, wallet);
  if (!isLiveBinanceSpotWallet(wallet)) return cancelSpotExecutionOrders(execution, wallet);
  if (execution.entryOrderId) await cancelWaitingSpotEntryInTurn({ wallet, symbol: execution.symbol, executionId: execution.id });
};

export const cancelOrdersOfPendingExecution = async (execution: TradeExecution, wallet: Wallet): Promise<void> => {
  warnWhenTheEntryHasNoOrder(execution);
  await cancelLiveExecutionOrders(execution, wallet);
};

export const isSettledByItsOrder = async (execution: TradeExecution, wallet: Wallet): Promise<boolean> =>
  isSettledAsSpotEntry(wallet, execution) || await settlesAsLiveLimitEntry(wallet, execution);

export const cancelRowStillHoldingItsOrder = async (
  { id, symbol, status, entryOrderId }: TradeExecution,
  changes: Partial<Pick<TradeExecution, 'closedAt'>> = {},
): Promise<void> => {
  const cancelled = await db
    .update(tradeExecutions)
    .set({
      ...changes,
      status: 'cancelled',
      updatedAt: new Date(),
      ...NO_PROTECTION_ORDERS,
      entryOrderId: null,
    })
    .where(
      and(
        eq(tradeExecutions.id, id),
        status ? eq(tradeExecutions.status, status) : isNull(tradeExecutions.status),
        entryOrderId ? eq(tradeExecutions.entryOrderId, entryOrderId) : isNull(tradeExecutions.entryOrderId),
      ),
    )
    .returning({ id: tradeExecutions.id });
  if (cancelled.length === 0) logger.warn({ executionId: id, symbol, status, entryOrderId }, 'Execution changed while its entry was cancelled - left as it is');
};
