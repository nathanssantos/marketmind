import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { createBinanceClient } from '../binance/binance-client';
import { errorOfTheExchange } from '../binance/binance-error-handler';
import { isOrderNotFound } from '../binance/binance-errors';
import { ORDER_REQUEST_LIMIT_MS, withinTimeLimit } from '../binance/bounded-exchange-call';
import { ENDED_ORDER_STATUSES } from '../trading/ended-order-statuses';
import { settleSpotOrderInTurn } from './settle-spot-order';
import { linkedOrderIdsOf } from './spot-protection-levels';
import { listWorkingSpotOrders, readOpenSpotTrade, readSpotOrderRows, type SpotMarket } from './spot-trade-row';

export const cancelAndSettle = async ({ wallet, symbol }: SpotMarket, orderId: string): Promise<void> => {
  let refusal: Error | null = null;
  try {
    await withinTimeLimit(guardBinanceCall(() => createBinanceClient(wallet).cancelOrder({ symbol, orderId: Number(orderId) })), ORDER_REQUEST_LIMIT_MS);
  } catch (error) {
    if (!isOrderNotFound(error)) refusal = errorOfTheExchange(error);
  }
  const settled = await settleSpotOrderInTurn({ wallet, symbol, orderId });
  if (settled && !settled.hasEnded) throw refusal ?? new Error(`Order ${orderId} is still open on the exchange`);
};

const cancelUntouchedPair = async ({ wallet, symbol }: SpotMarket, orderIds: string[]): Promise<boolean> => {
  const [first] = orderIds;
  if (!first) return true;
  try {
    const answer = await withinTimeLimit(guardBinanceCall(() => createBinanceClient(wallet).cancelOrder({ symbol, orderId: Number(first) })), ORDER_REQUEST_LIMIT_MS);
    const reports = 'orderReports' in answer ? (answer.orderReports as typeof answer[]) : [answer];
    const isUntouched = orderIds.every((orderId) => reports.some((report) => String(report.orderId) === orderId && report.status === 'CANCELED' && Number(report.executedQty) === 0));
    if (!isUntouched) return false;
    await db.update(orders).set({ status: 'CANCELED', updateTime: Date.now() }).where(and(eq(orders.walletId, wallet.id), inArray(orders.orderId, orderIds)));
    return true;
  } catch (error) {
    logger.info({ walletId: wallet.id, symbol, orderIds, error: serializeError(error) }, '[SpotProtection] The cancel gave no complete answer, reading the orders');
    return false;
  }
};

export const releaseSpotProtectionInTurn = async (wallet: Wallet, trade: TradeExecution): Promise<TradeExecution | null> => {
  const market = { wallet, symbol: trade.symbol };
  const linked = linkedOrderIdsOf(trade);
  const ended = new Set((await readSpotOrderRows(wallet, linked)).filter(({ status }) => ENDED_ORDER_STATUSES.has(status)).map(({ orderId }) => orderId));
  const inPlace = linked.filter((orderId) => !ended.has(orderId));
  if (inPlace.length > 0) {
    await db.update(orders).set({ cancelRequestedAt: Date.now() }).where(and(eq(orders.walletId, wallet.id), inArray(orders.orderId, inPlace)));
    if (!(await cancelUntouchedPair(market, inPlace))) {
      for (const orderId of inPlace) await cancelAndSettle(market, orderId);
    }
  }
  return readOpenSpotTrade(trade.id);
};

export const cancelBuysLeftAfterTheClose = async (market: SpotMarket): Promise<number> => {
  const { wallet, symbol } = market;
  const [closed] = await db
    .select({ recordedAt: tradeExecutions.closedAt, soldAt: orders.updateTime })
    .from(tradeExecutions)
    .leftJoin(orders, and(eq(orders.walletId, tradeExecutions.walletId), eq(orders.orderId, tradeExecutions.exitOrderId)))
    .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.symbol, symbol), eq(tradeExecutions.marketType, 'SPOT'), eq(tradeExecutions.status, 'closed')))
    .orderBy(desc(tradeExecutions.closedAt))
    .limit(1);
  const closedAt = closed?.soldAt ?? closed?.recordedAt?.getTime();
  if (closedAt === undefined) return 0;
  const left = (await listWorkingSpotOrders(market)).filter(({ side, time }) => side === 'BUY' && (time ?? closedAt) < closedAt);
  for (const { orderId } of left) await cancelAndSettle(market, orderId);
  return left.length;
};
