import { findOpenExecutionId, listOpenExecutions } from '../../../services/executions/open-executions';
import { createMarketClient, type OrderResult } from '../../../services/market-client-factory';
import { refuseEntryPassedByAClose } from '../../../services/trading/entry-behind-close';
import { toPositionSide } from '../../../services/trading/paper-fill';
import { formatQuantityForBinance } from '../../../utils/formatters';
import { bookFilledEntry } from './book-filled-entry';
import type { CreatedOrder } from './created-order';
import { heldSideOf, keepWhenInDoubt, priceAsSent, refuseBelowMinNotional, type LiveOrder } from './live-order';
import { storeOrder, storeWaitingEntry } from './store-entry';

const numberAsSent = (live: LiveOrder, price: string | undefined): number | undefined => {
  const sent = priceAsSent(live, price);
  return sent === undefined ? undefined : parseFloat(sent);
};

const storeWaitingLimitEntry = async (live: LiveOrder, answered: OrderResult): Promise<void> => {
  const { order } = live;
  const price = priceAsSent(live, order.stopPrice ?? order.price) ?? answered.price;
  if (!price || price === '0') return;
  await storeWaitingEntry(live, {
    orderId: answered.orderId,
    price,
    quantity: answered.origQty ?? order.quantity,
    entryOrderType: 'LIMIT',
  });
};

const bookEntry = async (live: LiveOrder, answered: OrderResult, wasSideOpenBefore: boolean): Promise<string[]> => {
  const { order } = live;
  if (order.reduceOnly) return [];
  if (answered.status === 'NEW') await storeWaitingLimitEntry(live, answered);

  const isFilledFuturesEntry = answered.status === 'FILLED' && order.marketType === 'FUTURES' && parseFloat(answered.executedQty ?? '0') > 0;
  return isFilledFuturesEntry ? bookFilledEntry(live, { order: answered, wasSideOpenBefore }) : [];
};

export const placeRegularOrder = async (live: LiveOrder): Promise<CreatedOrder> => {
  const { db, userId, wallet, turn, order, steps } = live;
  const { walletId, symbol, side, type, marketType, reduceOnly } = order;
  const orderPrice = parseFloat(order.price ?? order.stopPrice ?? '0');
  if (orderPrice > 0) refuseBelowMinNotional(live, orderPrice);

  const marketClient = createMarketClient(wallet, marketType);
  const idOnTheSideBefore = await findOpenExecutionId(db, heldSideOf(order, toPositionSide(side)));

  if (!reduceOnly) refuseEntryPassedByAClose({ walletId: wallet.id, symbol, turn });
  const answered = await marketClient.createOrder({
    symbol,
    side,
    type,
    quantity: parseFloat(formatQuantityForBinance(parseFloat(order.quantity), steps.stepSize)),
    price: numberAsSent(live, order.price),
    stopPrice: numberAsSent(live, order.stopPrice),
    timeInForce: type.includes('LIMIT') ? 'GTC' : undefined,
    reduceOnly,
  }).catch(keepWhenInDoubt(live));

  await storeOrder(live, {
    orderId: answered.orderId,
    symbol: answered.symbol,
    side: answered.side,
    type: answered.type,
    price: answered.price,
    origQty: answered.origQty,
    executedQty: answered.executedQty,
    status: answered.status,
    timeInForce: answered.timeInForce,
    time: answered.time,
    updateTime: answered.updateTime,
  });
  const protectionErrors = await bookEntry(live, answered, idOnTheSideBefore !== undefined);

  return {
    orderId: answered.orderId,
    symbol: answered.symbol,
    side: answered.side,
    type: answered.type,
    status: answered.status,
    price: answered.price,
    quantity: answered.origQty,
    executedQty: answered.executedQty,
    marketType,
    walletId,
    openExecutions: await listOpenExecutions(db, { walletId, userId }),
    protectionErrors,
  };
};
