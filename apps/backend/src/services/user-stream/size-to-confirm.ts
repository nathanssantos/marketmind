import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { getPosition } from '../binance/binance-futures-client';
import { isPositive } from '../../utils/is-positive';
import { logger, serializeError } from '../../logging/logger';
import { scheduleProtectionRetry } from '../protection/protection-retry';
import type { ProtectionLeg } from '../trading/entry-protection';
import { getWebSocketService } from '../websocket';
import { buildLegResizeGivenUpToast, emitPositionPyramidedToast } from './emit-position-toast';
import { isSizeReportedAfter, sizeOnSide, type TrackedFill } from './fill-reports';
import type { UserStreamContext } from './types';

export interface AddOfUnconfirmedSize {
  ctx: UserStreamContext;
  walletId: string;
  symbol: string;
  executionId: string;
  storedQuantity: number;
  addedQuantity: number;
  addedPrice?: number;
  announcedQuantity?: number;
  trackedFill?: TrackedFill;
}

interface SizeToConfirm extends AddOfUnconfirmedSize {
  since: number;
  triesDone: number;
  cancelNextTry: (() => void) | null;
}

export interface PositionSizeRead {
  walletId: string;
  symbol: string;
  readStartedAt: number;
}

const sizesToConfirm = new Map<string, SizeToConfirm>();

const keyOf = ({ walletId, symbol }: { walletId: string; symbol: string }): string => `${walletId}:${symbol}`;

const isStillWaiting = (size: SizeToConfirm): boolean => sizesToConfirm.get(keyOf(size)) === size;

const stopWaiting = (size: SizeToConfirm): void => {
  size.cancelNextTry?.();
  if (isStillWaiting(size)) sizesToConfirm.delete(keyOf(size));
};

const readOpenExecution = async (executionId: string): Promise<TradeExecution | undefined> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
    .limit(1);
  return execution;
};

const finishWithStoredSize = async (size: SizeToConfirm): Promise<void> => {
  if (!isStillWaiting(size)) return;
  stopWaiting(size);

  const { ctx, walletId, symbol, addedPrice, announcedQuantity } = size;
  const execution = await readOpenExecution(size.executionId);
  if (!execution) return;

  if (execution.stopLoss ?? execution.takeProfit) ctx.scheduleDebouncedSlTpUpdate(execution.id, walletId, symbol, { sizeIncreased: true });

  const wsService = getWebSocketService();
  if (!wsService || !announcedQuantity || addedPrice === undefined) return;
  emitPositionPyramidedToast(wsService, walletId, {
    executionId: execution.id,
    symbol,
    side: execution.side,
    addedQuantity: announcedQuantity,
    addedPrice,
    newAvgEntryPrice: parseFloat(execution.entryPrice),
    newQuantity: parseFloat(execution.quantity),
  });
};

const storeSizeOnTheExchange = async (size: SizeToConfirm, executionAsRead: TradeExecution): Promise<void> => {
  const { ctx, walletId, symbol } = size;
  const connection = ctx.connections.get(walletId);
  if (!connection) throw new Error('No exchange connection to read the position');

  const position = await withinReadLimit(getPosition(connection.apiClient, symbol));
  const quantity = sizeOnSide(parseFloat(position?.positionAmt ?? '0'), executionAsRead.side);
  const entryPrice = parseFloat(position?.entryPrice ?? '0');
  if (!isPositive(quantity) || !isPositive(entryPrice)) {
    stopWaiting(size);
    return;
  }

  const [stored] = await db
    .update(tradeExecutions)
    .set({ quantity: quantity.toString(), entryPrice: entryPrice.toString(), updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.id, executionAsRead.id),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.quantity, executionAsRead.quantity)
      )
    )
    .returning();
  if (stored) getWebSocketService()?.emitPositionUpdate(walletId, stored);
  await finishWithStoredSize(size);
};

const hasNewerSize = ({ storedQuantity, trackedFill }: SizeToConfirm, execution: TradeExecution): boolean =>
  parseFloat(execution.quantity) !== storedQuantity || (!!trackedFill && isSizeReportedAfter(trackedFill));

const giveUp = async (size: SizeToConfirm, reason: string): Promise<void> => {
  const execution = await readOpenExecution(size.executionId);
  if (execution && hasNewerSize(size, execution)) {
    await finishWithStoredSize(size);
    return;
  }
  if (!isStillWaiting(size)) return;
  stopWaiting(size);
  if (!execution) return;

  const { walletId, symbol, storedQuantity, addedQuantity } = size;
  const quantity = roundToDecimals(storedQuantity + addedQuantity).toString();
  logger.error({ walletId, symbol, executionId: execution.id, storedQuantity, addedQuantity, reason }, '[FuturesUserStream] CRITICAL: Size after an add still not read after the last try');

  const legs: ProtectionLeg[] = [...(execution.stopLoss ? ['STOP_LOSS' as const] : []), ...(execution.takeProfit ? ['TAKE_PROFIT' as const] : [])];
  for (const leg of legs) getWebSocketService()?.emitNotification(walletId, buildLegResizeGivenUpToast({ symbol, leg, covered: null, quantity, reason }));
};

const scheduleNextTry = (size: SizeToConfirm): boolean => {
  const nextTry = scheduleProtectionRetry(size.triesDone, () => void tryToConfirm(size));
  if (!nextTry) return false;
  size.cancelNextTry = nextTry.cancel;
  return true;
};

const tryToConfirm = async (size: SizeToConfirm): Promise<void> => {
  if (!isStillWaiting(size)) return;
  size.triesDone += 1;
  try {
    const execution = await readOpenExecution(size.executionId);
    if (!execution) stopWaiting(size);
    else if (hasNewerSize(size, execution)) await finishWithStoredSize(size);
    else await storeSizeOnTheExchange(size, execution);
  } catch (error) {
    const reason = serializeError(error);
    logger.warn({ walletId: size.walletId, symbol: size.symbol, tries: size.triesDone, error: reason }, '[FuturesUserStream] Size after an add not read yet');
    if (isStillWaiting(size) && !scheduleNextTry(size)) await giveUp(size, reason);
  }
};

export const confirmSizeLater = (add: AddOfUnconfirmedSize): void => {
  const waiting = sizesToConfirm.get(keyOf(add));
  const sameExecution = waiting?.executionId === add.executionId ? waiting : undefined;
  waiting?.cancelNextTry?.();

  const size: SizeToConfirm = {
    ...add,
    addedQuantity: roundToDecimals(add.addedQuantity + (sameExecution?.addedQuantity ?? 0)),
    since: Date.now(),
    triesDone: 0,
    cancelNextTry: null,
  };
  sizesToConfirm.set(keyOf(add), size);
  scheduleNextTry(size);
  logger.warn(
    { walletId: add.walletId, symbol: add.symbol, executionId: add.executionId, storedQuantity: add.storedQuantity, addedQuantity: size.addedQuantity },
    '[FuturesUserStream] Size after an add could not be read - nothing added, the size will be confirmed later'
  );
};

export const settleSizeToConfirm = async (read: PositionSizeRead): Promise<void> => {
  const size = sizesToConfirm.get(keyOf(read));
  if (size && read.readStartedAt >= size.since) await finishWithStoredSize(size);
};

export const cancelSizesToConfirm = (): void => {
  for (const size of sizesToConfirm.values()) size.cancelNextTry?.();
  sizesToConfirm.clear();
};
