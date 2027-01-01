import { ALGO_ORDER_DEFAULTS, DEAD_ALGO_ORDER_STATUSES } from '../../../constants/algo-orders';
import { getFuturesClient } from '../../../exchange';
import { listOpenExecutions } from '../../../services/executions/open-executions';
import { refuseEntryPassedByAClose } from '../../../services/trading/entry-behind-close';
import { generateFuturesClientOrderId, submitRecoveringUnknownOutcome } from '../../../services/trading/submit-outcome-recovery';
import { formatQuantityForBinance } from '../../../utils/formatters';
import { badRequest } from '../../../utils/trpc-errors';
import type { OrderWithQuantity } from './create-order-input';
import type { CreatedOrder } from './created-order';
import { keepWhenInDoubt, priceAsSent, refuseBelowMinNotional, type LiveOrder } from './live-order';
import { storeOrder, storeWaitingEntry } from './store-entry';

interface ConditionalOrder extends LiveOrder {
  order: OrderWithQuantity & { type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET' };
}

export const isConditionalFuturesOrder = (live: LiveOrder): live is ConditionalOrder =>
  live.order.marketType === 'FUTURES' && (live.order.type === 'STOP_MARKET' || live.order.type === 'TAKE_PROFIT_MARKET');

const submitConditionalOrder = ({ wallet, turn, order, steps }: ConditionalOrder, triggerPrice: string) => {
  const futuresClient = getFuturesClient(wallet);
  const clientAlgoId = generateFuturesClientOrderId();
  if (!order.reduceOnly) refuseEntryPassedByAClose({ walletId: wallet.id, symbol: order.symbol, turn });

  return submitRecoveringUnknownOutcome({
    clientOrderId: clientAlgoId,
    submit: () => futuresClient.submitAlgoOrder({
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      triggerPrice,
      quantity: formatQuantityForBinance(parseFloat(order.quantity), steps.stepSize),
      workingType: ALGO_ORDER_DEFAULTS.workingType,
      priceProtect: ALGO_ORDER_DEFAULTS.priceProtect,
      clientAlgoId,
      ...(order.reduceOnly && { reduceOnly: true }),
    }),
    findSubmitted: async () => {
      const found = await futuresClient.findAlgoOrderByClientId(clientAlgoId);
      return found && !DEAD_ALGO_ORDER_STATUSES.has(found.algoStatus) ? found : null;
    },
  });
};

export const placeConditionalOrder = async (live: ConditionalOrder): Promise<CreatedOrder> => {
  const { db, userId, order } = live;
  const triggerPrice = priceAsSent(live, order.stopPrice) ?? priceAsSent(live, order.price);
  if (!triggerPrice) throw badRequest('stopPrice is required for STOP_MARKET / TAKE_PROFIT_MARKET orders');
  refuseBelowMinNotional(live, parseFloat(triggerPrice));

  const algoOrder = await submitConditionalOrder(live, triggerPrice).catch(keepWhenInDoubt(live));
  const { algoId, symbol, side, type } = algoOrder;
  const price = algoOrder.triggerPrice ?? triggerPrice;

  await storeOrder(live, {
    orderId: algoId,
    symbol,
    side,
    type,
    price,
    origQty: algoOrder.quantity,
    executedQty: '0',
    status: 'NEW',
    time: algoOrder.createTime,
    updateTime: algoOrder.updateTime,
  });

  if (!order.reduceOnly) {
    await storeWaitingEntry(live, { orderId: algoId, price, quantity: algoOrder.quantity || order.quantity, entryOrderType: order.type });
  }

  return {
    orderId: algoId,
    symbol,
    side,
    type,
    status: 'NEW',
    price,
    quantity: algoOrder.quantity,
    executedQty: '0',
    marketType: order.marketType,
    walletId: order.walletId,
    openExecutions: await listOpenExecutions(db, { walletId: order.walletId, userId }),
  };
};
