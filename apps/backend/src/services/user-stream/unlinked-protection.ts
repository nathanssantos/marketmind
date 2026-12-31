import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution } from '../../db/schema';
import { getFuturesClient } from '../../exchange';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { canOnlyClosePosition, collectProtectionAlgoOrderIds, OPEN_ORDER_ROW_STATUS, protectionPriceMatchesExchange } from '../order-sync/order-sync-matching';
import type { ProtectionLeg } from '../trading/entry-protection';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import type { LegNotResized } from './emit-position-toast';
import type { UserStreamContext } from './types';

type WalletReader = Pick<UserStreamContext, 'getCachedWallet'>;

interface LegWithoutOrder {
  leg: ProtectionLeg;
  storedPrice: string;
}

const ALGO_TYPE_OF_LEG: Record<ProtectionLeg, string> = { STOP_LOSS: 'STOP_MARKET', TAKE_PROFIT: 'TAKE_PROFIT_MARKET' };

const pricedLegs = ({ stopLoss, takeProfit }: TradeExecution): LegWithoutOrder[] => [
  ...(stopLoss ? [{ leg: 'STOP_LOSS' as const, storedPrice: stopLoss }] : []),
  ...(takeProfit ? [{ leg: 'TAKE_PROFIT' as const, storedPrice: takeProfit }] : []),
];

const hasLinkedOrder = (execution: TradeExecution, leg: ProtectionLeg): boolean =>
  leg === 'STOP_LOSS'
    ? !!(execution.stopLossAlgoId ?? execution.stopLossOrderId)
    : !!(execution.takeProfitAlgoId ?? execution.takeProfitOrderId);

const linkLeg = async (executionId: string, leg: ProtectionLeg, algoId: string): Promise<void> => {
  const now = new Date();
  if (leg === 'STOP_LOSS') {
    await db
      .update(tradeExecutions)
      .set({ stopLossAlgoId: algoId, stopLossIsAlgo: true, updatedAt: now })
      .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open'), isNull(tradeExecutions.stopLossAlgoId), isNull(tradeExecutions.stopLossOrderId)));
    return;
  }
  await db
    .update(tradeExecutions)
    .set({ takeProfitAlgoId: algoId, takeProfitIsAlgo: true, updatedAt: now })
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open'), isNull(tradeExecutions.takeProfitAlgoId), isNull(tradeExecutions.takeProfitOrderId)));
};

const readOrderIdsAlreadyUsed = async (walletId: string, symbol: string): Promise<Set<string>> => {
  const openRows = await db
    .select({ stopLossAlgoId: tradeExecutions.stopLossAlgoId, takeProfitAlgoId: tradeExecutions.takeProfitAlgoId })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.symbol, symbol), eq(tradeExecutions.status, 'open')));
  const storedOrders = await db
    .select({ orderId: orders.orderId })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.symbol, symbol), eq(orders.status, OPEN_ORDER_ROW_STATUS)));
  return new Set([...collectProtectionAlgoOrderIds(openRows), ...storedOrders.map(({ orderId }) => orderId)]);
};

const linkOrdersFoundOnTheExchange = async (ctx: WalletReader, execution: TradeExecution, legs: LegWithoutOrder[]): Promise<void> => {
  const { id: executionId, walletId, symbol, side } = execution;
  const wallet = await ctx.getCachedWallet(walletId);
  if (!wallet) return;

  const [openOrders, idsAlreadyUsed, filters] = await Promise.all([
    getFuturesClient(wallet).getOpenAlgoOrders(symbol),
    readOrderIdsAlreadyUsed(walletId, symbol),
    getMinNotionalFilterService().getSymbolFilters('FUTURES'),
  ]);
  const tickSize = filters.get(symbol)?.tickSize;

  for (const { leg, storedPrice } of legs) {
    const ownOrder = openOrders.find((order) =>
      order.type === ALGO_TYPE_OF_LEG[leg]
      && !!order.triggerPrice
      && !idsAlreadyUsed.has(order.algoId)
      && isFuturesClientOrderIdIssuedByTheApp(order.clientAlgoId)
      && canOnlyClosePosition({ side: order.side, reduceOnly: !!order.reduceOnly, closePosition: !!order.closePosition }, side)
      && protectionPriceMatchesExchange({ storedPrice: parseFloat(storedPrice), exchangeTriggerPrice: parseFloat(order.triggerPrice), tickSize }));
    if (!ownOrder) continue;
    await linkLeg(executionId, leg, ownOrder.algoId);
    logger.warn({ executionId, symbol, leg, algoId: ownOrder.algoId }, '[FuturesUserStream] Protection order found on the exchange without a link, linked before the resize');
  }
};

export const linkProtectionLeftUnlinked = async (ctx: WalletReader, executionId: string): Promise<LegNotResized[]> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
    .limit(1);
  if (!execution) return [];

  const legs = pricedLegs(execution);
  const legsWithoutOrder = legs.filter(({ leg }) => !hasLinkedOrder(execution, leg));
  if (legsWithoutOrder.length === 0) return [];

  try {
    await linkOrdersFoundOnTheExchange(ctx, execution, legsWithoutOrder);
    return [];
  } catch (error) {
    const reason = serializeError(error);
    logger.warn({ executionId, symbol: execution.symbol, error: reason }, '[FuturesUserStream] Open protection orders could not be read, resize left for the retry');
    return legs.map(({ leg }) => ({ symbol: execution.symbol, leg, covered: null, quantity: execution.quantity, reason }));
  }
};
