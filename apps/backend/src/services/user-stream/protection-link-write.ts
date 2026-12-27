import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { type TradeExecution, tradeExecutions } from '../../db/schema';
import type { ProtectionOrderField } from '../execution-manager';
import { logger, serializeError } from '../logger';
import { type PendingProtectionRetry, scheduleProtectionRetry } from '../protection-retry';
import type { LinkedOrder } from './protection-orders-in-place';

export interface PlacedLeg {
  field: ProtectionOrderField;
  replaced: LinkedOrder;
  update: Partial<TradeExecution>;
}

export interface ProtectionLinkWrite {
  executionId: string;
  symbol: string;
  legs: PlacedLeg[];
}

interface PendingLinkWrite {
  write: ProtectionLinkWrite;
  retry: PendingProtectionRetry | null;
}

const LINK_COLUMNS = {
  stopLoss: { algoId: tradeExecutions.stopLossAlgoId, orderId: tradeExecutions.stopLossOrderId },
  takeProfit: { algoId: tradeExecutions.takeProfitAlgoId, orderId: tradeExecutions.takeProfitOrderId },
} as const;

type LinkColumn = (typeof LINK_COLUMNS)[ProtectionOrderField][keyof LinkedOrder];

const pendingWrites = new Map<string, PendingLinkWrite>();

const stillHolds = (column: LinkColumn, id: string | null) => (id === null ? isNull(column) : eq(column, id));

const writeWhileTheRowNamesTheReplacedOrders = async ({ executionId, legs }: ProtectionLinkWrite): Promise<void> => {
  for (const { field, replaced, update } of legs) {
    const columns = LINK_COLUMNS[field];
    await db
      .update(tradeExecutions)
      .set({ ...update, updatedAt: new Date() })
      .where(
        and(
          eq(tradeExecutions.id, executionId),
          eq(tradeExecutions.status, 'open'),
          stillHolds(columns.algoId, replaced.algoId),
          stillHolds(columns.orderId, replaced.orderId)
        )
      );
  }
};

export const hasPendingLinkWrite = (executionId: string): boolean => pendingWrites.has(executionId);

export const finishPendingLinkWrite = async (executionId: string): Promise<void> => {
  const pending = pendingWrites.get(executionId);
  if (!pending) return;

  await writeWhileTheRowNamesTheReplacedOrders(pending.write);
  pending.retry?.cancel();
  if (pendingWrites.get(executionId) === pending) pendingWrites.delete(executionId);
};

const writeAgain = async (pending: PendingLinkWrite, attempt: number): Promise<void> => {
  const { executionId, symbol } = pending.write;
  if (pendingWrites.get(executionId) !== pending) return;
  try {
    await finishPendingLinkWrite(executionId);
  } catch (error) {
    logger.warn({ executionId, symbol, attempt, error: serializeError(error) }, '[FuturesUserStream] Resized protection orders still not written to the execution');
    writeLater(pending, attempt);
  }
};

const writeLater = (pending: PendingLinkWrite, retriesDone: number): void => {
  pending.retry = scheduleProtectionRetry(retriesDone, () => void writeAgain(pending, retriesDone + 1));
  if (pending.retry) return;
  logger.error({ ...pending.write, retriesDone }, '[FuturesUserStream] CRITICAL: Resized protection orders not written to the execution after the last retry');
};

export const followUpUnwrittenLinks = (write: ProtectionLinkWrite, error: unknown): void => {
  logger.error({ ...write, error: serializeError(error) }, '[FuturesUserStream] CRITICAL: Resized protection orders placed but not written to the execution');
  const pending: PendingLinkWrite = { write, retry: null };
  pendingWrites.set(write.executionId, pending);
  writeLater(pending, 0);
};
