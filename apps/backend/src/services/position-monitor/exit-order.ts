import type { MarketType } from '@marketmind/types';
import type { TradeExecution, Wallet } from '../../db/schema';
import { getFuturesClient, getSpotClient } from '../../exchange';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { formatQuantityForBinance } from '../../utils/formatters';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { recordExitOrder } from '../trading/exit-order-record';
import type { AutomaticExitReason } from './types';

const REDUCE_ONLY_REJECTED_TEXT = 'ReduceOnly Order is rejected';
const REDUCE_ONLY_REJECTED_CODE = -2022;

interface ExitOrderRequest {
  wallet: Wallet;
  execution: TradeExecution;
  quantity: number;
  marketType: MarketType;
}

export interface ExitOrder {
  exitOrderId: string | null;
  filledPrice: number | null;
  isPositionGone: boolean;
}

const isRefusedForLackOfPosition = (error: unknown): boolean =>
  serializeError(error).includes(REDUCE_ONLY_REJECTED_TEXT) ||
  (typeof error === 'object' && error !== null && 'code' in error && error.code === REDUCE_ONLY_REJECTED_CODE);

const createExitOrder = async ({ wallet, execution: { symbol, side }, quantity, marketType }: ExitOrderRequest): Promise<ExitOrder> => {
  const orderSide = side === 'LONG' ? 'SELL' : 'BUY';

  const minNotionalFilter = getMinNotionalFilterService();
  const symbolFilters = await minNotionalFilter.getSymbolFilters(marketType);
  const filters = symbolFilters.get(symbol);
  const stepSize = filters?.stepSize.toString();
  const formattedQuantity = parseFloat(formatQuantityForBinance(quantity, stepSize));

  logger.info({ symbol, originalQuantity: quantity, formattedQuantity, stepSize }, 'Formatting quantity for exit order');

  if (marketType === 'FUTURES') {
    const client = getFuturesClient(wallet);
    const order = await client.submitOrder({
      symbol,
      side: orderSide,
      type: 'MARKET',
      quantity: String(formattedQuantity),
      reduceOnly: true,
      newOrderRespType: 'RESULT',
    });

    logger.info({
      orderId: order.orderId,
      symbol,
      side: orderSide,
      quantity: formattedQuantity,
      avgPrice: order.avgPrice,
      executedQty: order.executedQty,
      marketType: 'FUTURES',
    }, 'Futures exit order created');

    await recordExitOrder({ wallet, marketType, order });

    return { exitOrderId: order.orderId, isPositionGone: false, filledPrice: Number(order.avgPrice) || null };
  }

  const client = getSpotClient(wallet);
  const order = await client.submitOrder({
    symbol,
    side: orderSide,
    type: 'MARKET',
    quantity: formattedQuantity,
  });

  logger.info({
    orderId: order.orderId,
    symbol,
    side: orderSide,
    quantity: formattedQuantity,
    marketType: 'SPOT',
  }, 'Spot exit order created');

  await recordExitOrder({ wallet, marketType, order });

  return { exitOrderId: order.orderId, isPositionGone: false, filledPrice: null };
};

export const sendExitOrder = async (request: ExitOrderRequest, reason: AutomaticExitReason): Promise<ExitOrder> => {
  try {
    return await createExitOrder(request);
  } catch (orderError) {
    if (!isRefusedForLackOfPosition(orderError)) throw orderError;

    const { id: executionId, symbol, side } = request.execution;
    logger.warn(
      { executionId, symbol, side, reason },
      'Position not found on exchange (ReduceOnly rejected) - marking as synced closed'
    );
    return { exitOrderId: null, filledPrice: null, isPositionGone: true };
  }
};
