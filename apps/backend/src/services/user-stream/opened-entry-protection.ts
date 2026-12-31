import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { placeEntryProtection, type EntryProtectionResult, type ProtectionLevels } from '../trading/entry-protection';
import { logger } from '../../logging/logger';
import { cancelProtectionOrder } from '../protection/protection-orders';
import { emitEntryProtectionFailures } from './entry-protection-alert';
import { runEntryPlacement } from './entry-placement';
import type { UserStreamContext } from './types';

type OpenedExecution = typeof tradeExecutions.$inferSelect;
type EntryOrderProtection = Pick<typeof orders.$inferSelect, 'protectionMode' | 'stopLossIntent' | 'takeProfitIntent'>;

export interface OpenedEntryProtectionRequest {
  ctx: UserStreamContext;
  walletId: string;
  executionId: string;
  entryOrderId: string;
  entryQuantity: number;
}

const NO_LEVELS: ProtectionLevels = { stopLoss: null, takeProfit: null };

const attachedLevelsToPlace = (execution: OpenedExecution): ProtectionLevels => {
  const hasStopLossOrder = !!(execution.stopLossAlgoId ?? execution.stopLossOrderId);
  const hasTakeProfitOrder = !!(execution.takeProfitAlgoId ?? execution.takeProfitOrderId);
  return {
    stopLoss: hasStopLossOrder ? null : execution.stopLoss,
    takeProfit: hasTakeProfitOrder ? null : execution.takeProfit,
  };
};

const independentLevelsToPlace = (entryOrder: EntryOrderProtection | undefined): ProtectionLevels => {
  if (entryOrder?.protectionMode !== 'INDEPENDENT') return NO_LEVELS;
  return { stopLoss: entryOrder.stopLossIntent, takeProfit: entryOrder.takeProfitIntent };
};

const hasLevels = (levels: ProtectionLevels): boolean => !!levels.stopLoss || !!levels.takeProfit;

interface PlacedLegOrder { algoId: string | null; orderId: string | null; isAlgo: boolean }

const isPlaced = ({ algoId, orderId }: PlacedLegOrder): boolean => !!(algoId ?? orderId);

const linkStopLoss = ({ id, stopLoss }: OpenedExecution, { algoId, orderId, isAlgo }: PlacedLegOrder): Promise<{ id: string }[]> =>
  db
    .update(tradeExecutions)
    .set({ stopLossAlgoId: algoId, stopLossOrderId: orderId, stopLossIsAlgo: isAlgo, updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.id, id),
        stopLoss === null ? undefined : eq(tradeExecutions.stopLoss, stopLoss),
        isNull(tradeExecutions.stopLossAlgoId),
        isNull(tradeExecutions.stopLossOrderId)
      )
    )
    .returning({ id: tradeExecutions.id });

const linkTakeProfit = ({ id, takeProfit }: OpenedExecution, { algoId, orderId, isAlgo }: PlacedLegOrder): Promise<{ id: string }[]> =>
  db
    .update(tradeExecutions)
    .set({ takeProfitAlgoId: algoId, takeProfitOrderId: orderId, takeProfitIsAlgo: isAlgo, updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.id, id),
        takeProfit === null ? undefined : eq(tradeExecutions.takeProfit, takeProfit),
        isNull(tradeExecutions.takeProfitAlgoId),
        isNull(tradeExecutions.takeProfitOrderId)
      )
    )
    .returning({ id: tradeExecutions.id });

const isStillLinked = async (executionId: string, { algoId, orderId }: PlacedLegOrder): Promise<boolean> => {
  const [execution] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!execution) return false;
  return algoId
    ? [execution.stopLossAlgoId, execution.takeProfitAlgoId].includes(algoId)
    : [execution.stopLossOrderId, execution.takeProfitOrderId].includes(orderId);
};

const linkPlacedOrders = async (wallet: Wallet, execution: OpenedExecution, attached: EntryProtectionResult): Promise<void> => {
  const { id: executionId, symbol } = execution;
  const placements = [
    { link: linkStopLoss, order: { algoId: attached.stopLossAlgoId, orderId: attached.stopLossOrderId, isAlgo: attached.stopLossIsAlgo } },
    { link: linkTakeProfit, order: { algoId: attached.takeProfitAlgoId, orderId: attached.takeProfitOrderId, isAlgo: attached.takeProfitIsAlgo } },
  ];
  for (const { link, order } of placements) {
    if (!isPlaced(order)) continue;
    const linked = await link(execution, order);
    if (linked.length > 0 || await isStillLinked(executionId, order)) continue;
    logger.warn({ executionId, symbol, ...order }, '[FuturesUserStream] Entry protection finished after another order took its place, cancelling the late one');
    await cancelProtectionOrder({ wallet, symbol, marketType: 'FUTURES', algoId: order.algoId, orderId: order.orderId });
  }
};

const placeLevelsOfOpenedEntry = async (request: OpenedEntryProtectionRequest): Promise<void> => {
  const { ctx, walletId, executionId, entryOrderId, entryQuantity } = request;

  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
    .limit(1);
  if (!execution) return;

  const [entryOrder] = await db
    .select({ protectionMode: orders.protectionMode, stopLossIntent: orders.stopLossIntent, takeProfitIntent: orders.takeProfitIntent })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, entryOrderId)))
    .limit(1);

  const attachedLevels = attachedLevelsToPlace(execution);
  const independentLevels = independentLevelsToPlace(entryOrder);
  if (!hasLevels(attachedLevels) && !hasLevels(independentLevels)) return;

  const wallet = await ctx.getCachedWallet(walletId);
  if (!wallet) {
    logger.error({ walletId, executionId }, '[FuturesUserStream] Entry opened but its wallet could not be loaded, protection not placed');
    return;
  }

  const position = {
    wallet,
    userId: execution.userId,
    symbol: execution.symbol,
    side: execution.side,
    quantity: entryQuantity,
    marketType: 'FUTURES' as const,
  };

  const attached = await placeEntryProtection({ ...position, ...attachedLevels, protectionMode: 'OCO' });
  const independent = await placeEntryProtection({ ...position, ...independentLevels, protectionMode: 'INDEPENDENT' });

  await linkPlacedOrders(wallet, execution, attached);

  emitEntryProtectionFailures({
    walletId,
    positionId: executionId,
    symbol: execution.symbol,
    failures: [...attached.errors, ...independent.errors],
  });
};

export const placeProtectionOfOpenedEntry = (request: OpenedEntryProtectionRequest): Promise<void> =>
  runEntryPlacement(request.executionId, () => placeLevelsOfOpenedEntry(request));
