import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { isPaperWallet } from '../binance/binance-client';
import { walletQueries } from '../database/walletQueries';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { logger, serializeError } from '../../logging/logger';
import { reasonProtectionOrderStays } from '../protection/protection-orders';
import { withProtectionTurn } from '../protection/protection-turn';
import { changeSpotProtection } from '../spot/spot-protection';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { waitForEntryPlacement } from '../user-stream/entry-placement';
import { isLiveBinanceSpotWallet } from '../wallets/wallet-snapshot';
import { withWriteLock } from '../executions/write-op-mutex';

const MAX_TRIES = 3;

const EXECUTION_NOT_FOUND = 'Execution not found';
const EXECUTION_NOT_OPEN = 'Execution is not open or pending';
export const ENTRY_JOINED_THE_POSITION = 'The entry filled before this could be removed. Check the open position.';
export const LEG_KEEPS_MOVING = 'It was changed again while it was being removed. Nothing was removed. Try again.';

export interface LegRemovalRequest {
  executionId: string;
  userId: string;
  field: ProtectionOrderField;
}

export type LegRemoval = { removed: true; walletId: string } | { removed: false; walletId: string | null; reason: string };

interface LegOnRow {
  level: string | null;
  algoId: string | null;
  orderId: string | null;
}

const LEG_COLUMNS = {
  stopLoss: { level: tradeExecutions.stopLoss, algoId: tradeExecutions.stopLossAlgoId, orderId: tradeExecutions.stopLossOrderId },
  takeProfit: { level: tradeExecutions.takeProfit, algoId: tradeExecutions.takeProfitAlgoId, orderId: tradeExecutions.takeProfitOrderId },
} as const;

type LegColumn = (typeof LEG_COLUMNS)[ProtectionOrderField][keyof LegOnRow];

const NO_LEG = {
  stopLoss: { stopLoss: null, stopLossAlgoId: null, stopLossOrderId: null, stopLossIsAlgo: null },
  takeProfit: { takeProfit: null, takeProfitAlgoId: null, takeProfitOrderId: null, takeProfitIsAlgo: null },
} as const;

const NO_TICKET_LEVEL = {
  stopLoss: { stopLossIntent: null },
  takeProfit: { takeProfitIntent: null },
} as const;

const legOf = (execution: TradeExecution, field: ProtectionOrderField): LegOnRow =>
  field === 'stopLoss'
    ? { level: execution.stopLoss, algoId: execution.stopLossAlgoId, orderId: execution.stopLossOrderId }
    : { level: execution.takeProfit, algoId: execution.takeProfitAlgoId, orderId: execution.takeProfitOrderId };

const hasOrder = ({ algoId, orderId }: LegOnRow): boolean => !!(algoId ?? orderId);

const stillHolds = (column: LegColumn, value: string | null) => (value === null ? isNull(column) : eq(column, value));

const readExecution = async ({ executionId, userId }: LegRemovalRequest): Promise<TradeExecution | undefined> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.userId, userId)))
    .limit(1);
  return execution;
};

const clearWhileTheRowHolds = (execution: TradeExecution, field: ProtectionOrderField): Promise<TradeExecution | null> =>
  db.transaction(async (transaction) => {
    const { level, algoId, orderId } = legOf(execution, field);
    const columns = LEG_COLUMNS[field];
    const [cleared] = await transaction
      .update(tradeExecutions)
      .set({ ...NO_LEG[field], updatedAt: new Date() })
      .where(
        and(
          eq(tradeExecutions.id, execution.id),
          eq(tradeExecutions.status, execution.status ?? 'open'),
          stillHolds(columns.level, level),
          stillHolds(columns.algoId, algoId),
          stillHolds(columns.orderId, orderId)
        )
      )
      .returning();
    if (!cleared) return null;

    if (execution.status === 'pending' && execution.entryOrderId) {
      await transaction
        .update(orders)
        .set(NO_TICKET_LEVEL[field])
        .where(
          and(
            eq(orders.walletId, execution.walletId),
            eq(orders.orderId, execution.entryOrderId),
            or(isNull(orders.protectionMode), ne(orders.protectionMode, 'INDEPENDENT'))
          )
        );
    }
    return cleared;
  });

interface LegToCancel {
  wallet: Wallet;
  execution: TradeExecution;
  leg: LegOnRow;
}

const cancelOrderOfLeg = async ({ wallet, execution: { symbol, marketType }, leg }: LegToCancel): Promise<string | null> => {
  if (!hasOrder(leg) || isPaperWallet(wallet)) return null;
  return reasonProtectionOrderStays({ wallet, symbol, marketType: marketType ?? 'FUTURES', algoId: leg.algoId, orderId: leg.orderId });
};

const removeInItsTurn = async (request: LegRemovalRequest, wallet: Wallet): Promise<LegRemoval> => {
  const { executionId, field } = request;
  const walletId = wallet.id;

  for (let tried = 0; tried < MAX_TRIES; tried += 1) {
    const execution = await readExecution(request);
    if (!execution) return { removed: false, walletId, reason: ENTRY_JOINED_THE_POSITION };
    if (execution.status !== 'open' && execution.status !== 'pending') return { removed: false, walletId, reason: EXECUTION_NOT_OPEN };

    const leg = legOf(execution, field);
    if (!leg.level && !hasOrder(leg)) return { removed: true, walletId };

    const reason = await cancelOrderOfLeg({ wallet, execution, leg });
    if (reason !== null) {
      logger.warn({ executionId, field, ...leg, reason }, '[ProtectionOrders] Protection order not cancelled, its link is kept');
      return { removed: false, walletId, reason };
    }

    const cleared = await clearWhileTheRowHolds(execution, field);
    if (cleared) {
      broadcastStoredExecution(cleared);
      logger.info({ executionId, field, ...leg }, '[ProtectionOrders] Protection removed from the trade');
      return { removed: true, walletId };
    }
  }

  logger.warn({ executionId, field, tries: MAX_TRIES }, '[ProtectionOrders] Protection changed at every try, not removed');
  return { removed: false, walletId, reason: LEG_KEEPS_MOVING };
};

const removeFromCurrentRow = (request: LegRemovalRequest, wallet: Wallet): Promise<LegRemoval> =>
  withProtectionTurn(request.executionId, () => removeInItsTurn(request, wallet));

const readPartsOpenedFrom = async ({ walletId, entryOrderId }: TradeExecution): Promise<string[]> => {
  if (!entryOrderId) return [];
  const parts = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.entryOrderId, entryOrderId), eq(tradeExecutions.status, 'open')));
  return parts.map(({ id }) => id);
};

const removeFromRestingEntry = async (request: LegRemovalRequest, wallet: Wallet, resting: TradeExecution, partsSeen: string[]): Promise<LegRemoval> => {
  const removal = await removeFromCurrentRow(request, wallet);
  if (!removal.removed) return removal;

  const partsOpenedMeanwhile = (await readPartsOpenedFrom(resting)).filter((id) => id !== resting.id && !partsSeen.includes(id));
  for (const executionId of partsOpenedMeanwhile) {
    const removalFromPart = await removeFromCurrentRow({ ...request, executionId }, wallet);
    if (!removalFromPart.removed) return removalFromPart;
  }
  return removal;
};

const removeSpotLeg = async ({ executionId, field }: LegRemovalRequest, wallet: Wallet): Promise<LegRemoval> => {
  try {
    await changeSpotProtection({ wallet, executionId, levels: { [field]: null } });
    return { removed: true, walletId: wallet.id };
  } catch (error) {
    const reason = serializeError(error);
    logger.warn({ executionId, field, reason }, '[SpotProtection] Protection not removed');
    return { removed: false, walletId: wallet.id, reason };
  }
};

export const removeProtectionLeg = async (request: LegRemovalRequest): Promise<LegRemoval> => {
  const execution = await readExecution(request);
  if (!execution) return { removed: false, walletId: null, reason: EXECUTION_NOT_FOUND };

  const wallet = await walletQueries.getById(execution.walletId);
  if (isLiveBinanceSpotWallet(wallet)) return removeSpotLeg(request, wallet);
  const placedByTheFill = execution.status === 'pending' || !hasOrder(legOf(execution, request.field));
  if (!placedByTheFill) return removeFromCurrentRow(request, wallet);

  await waitForEntryPlacement(execution.id);
  const partsSeen = await readPartsOpenedFrom(execution);
  const { binanceFuturesUserStreamService } = await import('../binance/binance-futures-user-stream');
  return withWriteLock(wallet.id, execution.symbol, () =>
    binanceFuturesUserStreamService.withPyramidLock(wallet.id, execution.symbol, () => removeFromRestingEntry(request, wallet, execution, partsSeen))
  );
};
