import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { wasCancelledByTheApp } from '../executions/app-cancelled-orders';
import { getOpenAlgoOrders } from '../binance/binance-futures-client';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { logger, serializeError } from '../../logging/logger';
import { collectProtectionAlgoOrderIds } from '../order-sync/order-sync-matching';
import { notifyProtectionGoneOnce } from '../order-sync/order-sync-vanished-protection';
import { clearLegHeldBy, findOpenTradeHoldingOrder } from './refused-order-notice';
import { isSideHeld } from './symbol-held';
import type { UserStreamContext } from './types';

export const CANCELLED_LEG_RECHECK_MS = 5_000;

interface CancelledOrder {
  ctx: Pick<UserStreamContext, 'connections'>;
  walletId: string;
  symbol: string;
  orderId: string;
}

interface CancelledLeg extends CancelledOrder {
  apiClient: USDMClient;
  execution: TradeExecution;
  field: ProtectionOrderField;
}

const readOpenTradesOf = ({ walletId, symbol }: CancelledOrder): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES'),
      ),
    );

const isLeftToOrderSync = async (leg: CancelledLeg): Promise<boolean> => {
  const { apiClient, symbol, orderId, execution: { side }, field } = leg;
  const [openOrders, openTrades] = await Promise.all([withinReadLimit(getOpenAlgoOrders(apiClient, symbol)), readOpenTradesOf(leg)]);
  const linkedAlgoIds = collectProtectionAlgoOrderIds(openTrades);
  const closingSide = side === 'LONG' ? 'SELL' : 'BUY';
  const type = field === 'stopLoss' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET';
  return openOrders.some((order) =>
    order.algoId === orderId
    || (order.type === type && order.side === closingSide && (order.reduceOnly || order.closePosition) && !linkedAlgoIds.has(order.algoId)));
};

const reasonForNoNotice = async (leg: CancelledLeg): Promise<string | null> => {
  const { apiClient, walletId, symbol, execution: { side } } = leg;
  if (!(await isSideHeld({ apiClient, walletId, symbol, side }))) return 'the position is closed';
  return await isLeftToOrderSync(leg) ? 'an open order may take its place' : null;
};

const settleCancelledProtection = async (order: CancelledOrder): Promise<void> => {
  const { ctx, walletId, symbol, orderId } = order;
  try {
    const holder = await findOpenTradeHoldingOrder(order);
    const apiClient = ctx.connections.get(walletId)?.apiClient;
    const reason = holder && apiClient
      ? await reasonForNoNotice({ ...order, ...holder, apiClient })
      : 'no open trade holds it or the wallet is disconnected';
    if (!holder || reason) {
      logger.info({ walletId, symbol, orderId, reason }, '[FuturesUserStream] Cancelled protection order needs no notice');
      return;
    }

    const { execution, field } = holder;
    if (!(await clearLegHeldBy({ execution, field, orderId }))) return;
    logger.warn({ walletId, symbol, orderId, executionId: execution.id, field }, '[FuturesUserStream] Protection order cancelled outside the app - removed from the trade');
    notifyProtectionGoneOnce({ position: execution, field, orderId });
  } catch (error) {
    logger.warn({ walletId, symbol, orderId, error: serializeError(error) }, '[FuturesUserStream] Cancelled protection order could not be checked - left to the order sync');
  }
};

export const followCancelledProtection = async (order: CancelledOrder): Promise<void> => {
  const { walletId, symbol, orderId } = order;
  if (wasCancelledByTheApp(order)) return;
  try {
    if (!(await findOpenTradeHoldingOrder(order))) return;
    setTimeout(() => void settleCancelledProtection(order), CANCELLED_LEG_RECHECK_MS);
  } catch (error) {
    logger.warn({ walletId, symbol, orderId, error: serializeError(error) }, '[FuturesUserStream] Trade of a cancelled order could not be read - left to the order sync');
  }
};
