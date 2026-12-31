import { TIME_MS } from '@marketmind/types';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { type TradeExecution, tradeExecutions } from '../../db/schema';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { logger, serializeError } from '../../logging/logger';
import { type PendingProtectionRetry, scheduleProtectionRetry } from '../protection/protection-retry';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import type { LinkedOrder } from './protection-orders-in-place';

export interface PlacedLeg {
  field: ProtectionOrderField;
  replaced: LinkedOrder;
  update: Partial<TradeExecution>;
  placed?: LinkedOrder;
  discard?: () => Promise<void>;
}

export interface ProtectionLinkWrite {
  executionId: string;
  symbol: string;
  status?: TradeExecution['status'];
  legs: PlacedLeg[];
}

export interface LinkResult {
  missed: ProtectionOrderField[];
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

const isSameOrder = (one: LinkedOrder, other: LinkedOrder): boolean => one.algoId === other.algoId && one.orderId === other.orderId;

const namesOrder = ({ executionId, status }: ProtectionLinkWrite, field: ProtectionOrderField, order: LinkedOrder) => {
  const columns = LINK_COLUMNS[field];
  return and(
    eq(tradeExecutions.id, executionId),
    eq(tradeExecutions.status, status ?? 'open'),
    stillHolds(columns.algoId, order.algoId),
    stillHolds(columns.orderId, order.orderId)
  );
};

const writeLeg = async (write: ProtectionLinkWrite, { field, replaced, update }: PlacedLeg): Promise<boolean> => {
  const [stored] = await db
    .update(tradeExecutions)
    .set({ ...update, updatedAt: new Date() })
    .where(namesOrder(write, field, replaced))
    .returning();
  if (!stored) return false;
  broadcastStoredExecution(stored);
  return true;
};

const isAlreadyLinked = async (write: ProtectionLinkWrite, field: ProtectionOrderField, placed: LinkedOrder): Promise<boolean> => {
  const rows = await db.select({ id: tradeExecutions.id }).from(tradeExecutions).where(namesOrder(write, field, placed)).limit(1);
  return rows.length > 0;
};

const LINKS_REMEMBERED_MS = 10 * TIME_MS.MINUTE;

interface RecentLink {
  leg: PlacedLeg;
  linkedAt: number;
}

const recentLinks = new Map<string, RecentLink[]>();

const rememberLink = (executionId: string, leg: PlacedLeg): void => {
  if (!leg.discard) return;
  const now = Date.now();
  for (const [id, links] of recentLinks) {
    if (links.every(({ linkedAt }) => now - linkedAt > LINKS_REMEMBERED_MS)) recentLinks.delete(id);
  }
  const otherLegs = (recentLinks.get(executionId) ?? []).filter(({ leg: { field } }) => field !== leg.field);
  recentLinks.set(executionId, [...otherLegs, { leg, linkedAt: now }]);
};

type ClosedRow = Pick<TradeExecution, 'id' | 'stopLossAlgoId' | 'stopLossOrderId' | 'takeProfitAlgoId' | 'takeProfitOrderId'>;

export const cancelOrdersLinkedDuringTheClose = (closedAsRead: ClosedRow): void => {
  const links = recentLinks.get(closedAsRead.id) ?? [];
  recentLinks.delete(closedAsRead.id);
  for (const { leg: { field, placed, discard } } of links) {
    const seen: LinkedOrder = field === 'stopLoss'
      ? { algoId: closedAsRead.stopLossAlgoId, orderId: closedAsRead.stopLossOrderId }
      : { algoId: closedAsRead.takeProfitAlgoId, orderId: closedAsRead.takeProfitOrderId };
    if (placed && discard && !isSameOrder(placed, seen)) void discard();
  }
};

const writeWhileTheRowNamesTheReplacedOrders = async (write: ProtectionLinkWrite): Promise<ProtectionOrderField[]> => {
  const missed: ProtectionOrderField[] = [];
  for (const leg of write.legs) {
    const { field, replaced, placed, discard } = leg;
    if ((await writeLeg(write, leg)) || (placed && (await isAlreadyLinked(write, field, placed)))) {
      rememberLink(write.executionId, leg);
      continue;
    }
    missed.push(field);
    if (placed && !isSameOrder(placed, replaced)) await discard?.();
  }
  return missed;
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

const followUpUnwrittenLinks = (write: ProtectionLinkWrite, error: unknown): void => {
  logger.error({ ...write, error: serializeError(error) }, '[FuturesUserStream] CRITICAL: Resized protection orders placed but not written to the execution');
  const pending: PendingLinkWrite = { write, retry: null };
  pendingWrites.set(write.executionId, pending);
  writeLater(pending, 0);
};

export const linkPlacedLegs = async (write: ProtectionLinkWrite): Promise<LinkResult> => {
  if (write.legs.length === 0) return { missed: [] };
  try {
    return { missed: await writeWhileTheRowNamesTheReplacedOrders(write) };
  } catch (error) {
    followUpUnwrittenLinks(write, error);
    return { missed: [] };
  }
};
