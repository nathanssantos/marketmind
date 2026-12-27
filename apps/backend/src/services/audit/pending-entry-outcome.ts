import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders } from '../../db/schema';
import { guardBinanceCall } from '../binance-api-cache';
import { binanceErrorText, isOrderNotFound } from '../binance-errors';
import { logger, serializeError } from '../logger';
import { readConditionalOrderOnExchange } from '../order-sync-conditional-orders';
import { isConditionalOrderType } from '../order-sync-matching';
import type { TradeExecutionRecord } from './audit-types';

const STATUSES_OF_AN_ENDED_ORDER: ReadonlySet<string> = new Set(['CANCELED', 'EXPIRED', 'EXPIRED_IN_MATCH', 'REJECTED']);
const ORDER_TOO_OLD_TO_READ = 'older than';

export const canOrderSyncSettlePendingEntry = async ({ client, execution, entryOrderId }: {
  client: USDMClient;
  execution: TradeExecutionRecord;
  entryOrderId: string;
}): Promise<boolean> => {
  const { walletId, symbol } = execution;
  const [orderRow] = await db
    .select({ type: orders.type })
    .from(orders)
    .where(
      and(
        eq(orders.walletId, walletId),
        eq(orders.orderId, entryOrderId),
      ),
    )
    .limit(1);
  const orderType = orderRow?.type ?? execution.entryOrderType;

  try {
    const order = isConditionalOrderType(orderType)
      ? await readConditionalOrderOnExchange({ client, walletId, row: { orderId: entryOrderId, symbol, type: orderType } })
      : await guardBinanceCall(() => client.getOrder({ symbol, orderId: Number(entryOrderId) }));
    const endedWithNothingExecuted = STATUSES_OF_AN_ENDED_ORDER.has(String(order.status).toUpperCase()) && !(parseFloat(String(order.executedQty)) > 0);
    return !endedWithNothingExecuted;
  } catch (error) {
    if (isOrderNotFound(error) || binanceErrorText(error).includes(ORDER_TOO_OLD_TO_READ)) return false;
    logger.warn(
      { walletId, symbol, executionId: execution.id, entryOrderId, error: serializeError(error) },
      '[startup-audit] Entry order of a pending execution could not be read — left pending',
    );
    return true;
  }
};
