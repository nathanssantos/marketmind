import type { FuturesOrder } from '@marketmind/types';
import type { USDMClient } from 'binance';
import type {
    FuturesAlgoOrder,
    FuturesAlgoOrderParams,
    FuturesOrderParams,
} from '../../exchange/futures-client';
import { formatQuantityForBinance } from '../../utils/formatters';
import { forgetCancelByTheApp, rememberCancelByTheApp, rememberCancelOfEveryOrder } from '../executions/app-cancelled-orders';
import { guardBinanceCall } from './binance-api-cache';
import { isOrderNotFound } from './binance-errors';
import { ORDER_LOOKUP_LIMIT_MS, ORDER_REQUEST_LIMIT_MS, withinTimeLimit } from './bounded-exchange-call';
import { logger, serializeError } from '../../logging/logger';
import {
  generateFuturesClientOrderId,
  isSubmitOutcomeUnknown,
  outageEndsInTime,
  submitAgainWhenAbsent,
  submitRecoveringUnknownOutcome,
} from '../trading/submit-outcome-recovery';

const WORKING_ALGO_STATUS = 'NEW';
const WORKING_ORDER_STATUSES: ReadonlySet<string> = new Set(['NEW', 'PARTIALLY_FILLED']);
const REFUSED_ALGO_STATUSES: ReadonlySet<string> = new Set(['CANCELED', 'EXPIRED', 'REJECTED']);

type OrderOnTheExchange = Awaited<ReturnType<USDMClient['getOrder']>>;

export const toFuturesOrder = (o: OrderOnTheExchange): FuturesOrder => ({
  orderId: String(o.orderId),
  symbol: o.symbol,
  status: o.status,
  clientOrderId: o.clientOrderId,
  price: String(o.price),
  avgPrice: String(o.avgPrice),
  origQty: String(o.origQty),
  executedQty: String(o.executedQty),
  cumQuote: String(o.cumQuote || '0'),
  timeInForce: o.timeInForce,
  type: o.type,
  reduceOnly: o.reduceOnly,
  closePosition: o.closePosition,
  side: o.side,
  positionSide: (o.positionSide || 'BOTH'),
  stopPrice: String(o.stopPrice || '0'),
  workingType: o.workingType || 'CONTRACT_PRICE',
  priceProtect: o.priceProtect || false,
  origType: o.origType || o.type,
  time: o.time,
  updateTime: o.updateTime,
});

export async function submitFuturesOrder(
  client: USDMClient,
  params: FuturesOrderParams
): Promise<FuturesOrder> {
  try {
    const clientOrderId = params.newClientOrderId ?? params.clientOrderIdToRecover ?? generateFuturesClientOrderId();
    const orderParams: Parameters<typeof client.submitNewOrder>[0] = {
      symbol: params.symbol,
      side: params.side,
      type: params.type,
      quantity: Number(params.quantity),
      newOrderRespType: 'RESULT',
      newClientOrderId: clientOrderId,
    };

    if (params.price) orderParams.price = Number(params.price);
    if (params.stopPrice) orderParams.stopPrice = Number(params.stopPrice);
    if (params.timeInForce) orderParams.timeInForce = params.timeInForce;
    if (params.reduceOnly !== undefined) orderParams.reduceOnly = params.reduceOnly ? 'true' : 'false';
    if (params.closePosition !== undefined) orderParams.closePosition = params.closePosition ? 'true' : 'false';

    logger.info({ params, orderParams }, '[Futures] Submitting order to Binance');

    const submit = async (): Promise<FuturesOrder> => {
      const result = await guardBinanceCall(() => withinTimeLimit(client.submitNewOrder(orderParams), ORDER_REQUEST_LIMIT_MS));

      logger.info({
        orderId: result.orderId,
        symbol: result.symbol,
        status: result.status,
        side: result.side,
        type: result.type,
        price: result.price,
        avgPrice: result.avgPrice,
        origQty: result.origQty,
        executedQty: result.executedQty,
        cumQuote: result.cumQuote,
        timeInForce: result.timeInForce,
        reduceOnly: result.reduceOnly,
        positionSide: result.positionSide,
        stopPrice: result.stopPrice,
        workingType: result.workingType,
      }, '[Futures] Order submitted - Binance response');

      return {
        orderId: String(result.orderId),
        symbol: result.symbol,
        status: result.status,
        clientOrderId: result.clientOrderId,
        price: String(result.price),
        avgPrice: String(result.avgPrice),
        origQty: String(result.origQty),
        executedQty: String(result.executedQty),
        cumQuote: String(result.cumQuote ?? '0'),
        timeInForce: result.timeInForce,
        type: result.type,
        reduceOnly: result.reduceOnly,
        closePosition: result.closePosition,
        side: result.side,
        positionSide: (result.positionSide || 'BOTH'),
        stopPrice: String(result.stopPrice || '0'),
        workingType: result.workingType || 'CONTRACT_PRICE',
        priceProtect: result.priceProtect || false,
        origType: result.origType || result.type,
        time: result.updateTime,
        updateTime: result.updateTime,
      };
    };

    const callerRecoversTheOutcome = !!params.newClientOrderId;
    return await (callerRecoversTheOutcome
      ? submit()
      : submitRecoveringUnknownOutcome({
          clientOrderId,
          submit,
          findSubmitted: () => findFuturesOrderByClientId(client, { symbol: params.symbol, clientOrderId }),
        }));
  } catch (error) {
    logger.error({ error: serializeError(error), params }, 'Failed to submit futures order');
    throw error;
  }
}

export async function findFuturesOrderByClientId(
  client: USDMClient,
  { symbol, clientOrderId }: { symbol: string; clientOrderId: string }
): Promise<FuturesOrder | null> {
  try {
    return toFuturesOrder(await guardBinanceCall(() => withinTimeLimit(client.getOrder({ symbol, origClientOrderId: clientOrderId }), ORDER_LOOKUP_LIMIT_MS)));
  } catch (error) {
    if (isOrderNotFound(error)) return null;
    throw error;
  }
}

interface RecoverableCancel {
  orderId: string;
  cancel: () => Promise<unknown>;
  isStillWorking: () => Promise<boolean>;
}

const settleUnknownCancel = async ({ orderId, cancel, isStillWorking }: RecoverableCancel, cancelError: unknown): Promise<void> => {
  logger.warn({ orderId, error: serializeError(cancelError) }, '[Futures] Cancel outcome unknown, reading the status of the order');
  const isWorking = (): Promise<boolean> => isStillWorking().catch(() => { throw cancelError; });

  if (!(await isWorking())) return;
  if (!(await outageEndsInTime())) throw cancelError;
  try {
    await cancel();
  } catch (secondError) {
    if (isOrderNotFound(secondError)) return;
    if (!isSubmitOutcomeUnknown(secondError) || await isWorking()) throw secondError;
  }
};

const cancelRecoveringUnknownOutcome = async (recoverable: RecoverableCancel): Promise<void> => {
  rememberCancelByTheApp(recoverable.orderId);
  try {
    await recoverable.cancel();
  } catch (cancelError) {
    if (isOrderNotFound(cancelError)) throw cancelError;
    if (!isSubmitOutcomeUnknown(cancelError)) {
      forgetCancelByTheApp(recoverable.orderId);
      throw cancelError;
    }
    await settleUnknownCancel(recoverable, cancelError);
  }
};

const isRegularOrderWorking = async (client: USDMClient, symbol: string, orderId: string): Promise<boolean> => {
  try {
    const { status } = await withinTimeLimit(client.getOrder({ symbol, orderId: Number(orderId) }), ORDER_LOOKUP_LIMIT_MS);
    return WORKING_ORDER_STATUSES.has(status);
  } catch (error) {
    if (isOrderNotFound(error)) return false;
    throw error;
  }
};

export const cancelRegularFuturesOrder = (client: USDMClient, symbol: string, orderId: string): Promise<void> =>
  cancelRecoveringUnknownOutcome({
    orderId,
    cancel: () => guardBinanceCall(() => withinTimeLimit(client.cancelOrder({ symbol, orderId: Number(orderId) }), ORDER_REQUEST_LIMIT_MS)),
    isStillWorking: () => isRegularOrderWorking(client, symbol, orderId),
  });

export async function cancelFuturesOrder(
  client: USDMClient,
  symbol: string,
  orderId: string
): Promise<void> {
  try {
    await cancelRegularFuturesOrder(client, symbol, orderId);
  } catch (error) {
    if (isOrderNotFound(error)) {
      logger.info({ symbol, orderId }, '[Futures] Order already cancelled or does not exist');
      return;
    }
    logger.error({ error: serializeError(error), symbol, orderId }, 'Failed to cancel futures order');
    throw error;
  }
}

export async function cancelAllFuturesOrders(
  client: USDMClient,
  symbol: string
): Promise<void> {
  rememberCancelOfEveryOrder(symbol);
  try {
    await guardBinanceCall(() => withinTimeLimit(client.cancelAllOpenOrders({ symbol }), ORDER_REQUEST_LIMIT_MS));
  } catch (error) {
    logger.error({ error: serializeError(error), symbol }, 'Failed to cancel all futures orders');
    throw error;
  }
}

export async function closePosition(
  client: USDMClient,
  symbol: string,
  positionAmt: string,
  stepSize?: string
): Promise<FuturesOrder> {
  const quantity = Math.abs(parseFloat(positionAmt));
  const side = parseFloat(positionAmt) > 0 ? 'SELL' : 'BUY';
  const formattedQuantity = formatQuantityForBinance(quantity, stepSize);

  return submitFuturesOrder(client, {
    symbol,
    side,
    type: 'MARKET',
    quantity: formattedQuantity,
    reduceOnly: true,
  });
}

export async function getOpenOrders(
  client: USDMClient,
  symbol?: string
): Promise<FuturesOrder[]> {
  try {
    const orders = symbol
      ? await guardBinanceCall(() => client.getAllOpenOrders({ symbol }))
      : await guardBinanceCall(() => client.getAllOpenOrders());

    return orders.map(toFuturesOrder);
  } catch (error) {
    logger.error({ error: serializeError(error), symbol }, 'Failed to get open futures orders');
    throw error;
  }
}

const cancelOtherOrdersOfTheSameSubmit = async (client: USDMClient, kept: FuturesAlgoOrder, clientAlgoId: string): Promise<void> => {
  const { algoId, symbol } = kept;
  try {
    const openOrders = await getOpenAlgoOrders(client, symbol);
    for (const order of openOrders) {
      if (order.clientAlgoId !== clientAlgoId || order.algoId === algoId) continue;
      logger.warn({ symbol, keptAlgoId: algoId, algoId: order.algoId, clientAlgoId }, '[Futures] Both submits of an algo order are on the exchange, cancelling one');
      await cancelFuturesAlgoOrder(client, order.algoId);
    }
  } catch (error) {
    logger.error({ error: serializeError(error), symbol, algoId, clientAlgoId }, '[Futures] Could not make sure that only one order of a repeated submit is left');
  }
};

export async function submitFuturesAlgoOrder(
  client: USDMClient,
  params: FuturesAlgoOrderParams
): Promise<FuturesAlgoOrder> {
  try {
    const clientAlgoId = params.clientAlgoId ?? generateFuturesClientOrderId();
    const algoParams: Parameters<typeof client.submitNewAlgoOrder>[0] = {
      algoType: 'CONDITIONAL',
      symbol: params.symbol,
      side: params.side,
      type: params.type,
      clientAlgoId,
    };

    if (params.quantity) algoParams.quantity = params.quantity;
    if (params.triggerPrice) algoParams.triggerPrice = params.triggerPrice;
    if (params.price) algoParams.price = params.price;
    if (params.timeInForce) algoParams.timeInForce = params.timeInForce;
    if (params.reduceOnly !== undefined) algoParams.reduceOnly = params.reduceOnly ? 'true' : 'false';
    if (params.closePosition !== undefined) algoParams.closePosition = params.closePosition ? 'true' : 'false';
    if (params.activationPrice) algoParams.activatePrice = params.activationPrice;
    if (params.callbackRate) algoParams.callbackRate = params.callbackRate;
    if (params.workingType) algoParams.workingType = params.workingType;
    if (params.priceProtect !== undefined) algoParams.priceProtect = params.priceProtect ? 'true' : 'false';
    if (params.positionSide) algoParams.positionSide = params.positionSide;

    const submit = async (): Promise<FuturesAlgoOrder> => {
      const result = await guardBinanceCall(() => withinTimeLimit(client.submitNewAlgoOrder(algoParams), ORDER_REQUEST_LIMIT_MS));
      return {
        algoId: String(result.algoId),
        clientAlgoId: result.clientAlgoId,
        symbol: result.symbol,
        side: result.side,
        positionSide: (result.positionSide || 'BOTH'),
        type: result.orderType,
        quantity: String(result.quantity),
        triggerPrice: result.triggerPrice ? String(result.triggerPrice) : undefined,
        price: result.price ? String(result.price) : undefined,
        activationPrice: result.activatePrice ? String(result.activatePrice) : undefined,
        callbackRate: result.callbackRate ? String(result.callbackRate) : undefined,
        algoStatus: result.algoStatus,
        reduceOnly: result.reduceOnly,
        closePosition: result.closePosition,
        createTime: result.createTime,
        updateTime: result.updateTime,
      };
    };
    const submission = {
      clientOrderId: clientAlgoId,
      submit,
      findSubmitted: () => withinTimeLimit(findFuturesAlgoOrderByClientId(client, clientAlgoId), ORDER_LOOKUP_LIMIT_MS),
      isRefused: ({ algoStatus }: FuturesAlgoOrder) => !!algoStatus && REFUSED_ALGO_STATUSES.has(algoStatus),
    };

    const onlyReducesThePosition = !!params.reduceOnly || !!params.closePosition;
    const callerRecoversTheOutcome = !!params.clientAlgoId;
    let order: FuturesAlgoOrder;
    if (onlyReducesThePosition) {
      const settled = await submitAgainWhenAbsent(submission);
      ({ order } = settled);
      if (settled.wasSubmittedTwice) await cancelOtherOrdersOfTheSameSubmit(client, order, clientAlgoId);
    } else {
      order = await (callerRecoversTheOutcome ? submit() : submitRecoveringUnknownOutcome(submission));
    }

    logger.info({
      algoId: order.algoId,
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      triggerPrice: order.triggerPrice,
      quantity: order.quantity,
    }, '[Futures] Algo order submitted successfully');
    return order;
  } catch (error) {
    logger.error({ error: serializeError(error), params }, '[Futures] Failed to submit algo order');
    throw error;
  }
}

const isAlgoOrderWorking = async (client: USDMClient, algoId: string): Promise<boolean> => {
  try {
    const order = await withinTimeLimit(client.getAlgoOrder({ algoId: Number(algoId) }), ORDER_LOOKUP_LIMIT_MS);
    return order.algoStatus === WORKING_ALGO_STATUS;
  } catch (error) {
    if (isOrderNotFound(error)) return false;
    throw error;
  }
};

export async function cancelFuturesAlgoOrder(
  client: USDMClient,
  algoId: string
): Promise<void> {
  try {
    await cancelRecoveringUnknownOutcome({
      orderId: algoId,
      cancel: () => guardBinanceCall(() => withinTimeLimit(client.cancelAlgoOrder({ algoId: Number(algoId) }), ORDER_REQUEST_LIMIT_MS)),
      isStillWorking: () => isAlgoOrderWorking(client, algoId),
    });
    logger.info({ algoId }, '[Futures] Algo order cancelled successfully');
  } catch (error) {
    if (isOrderNotFound(error)) {
      logger.info({ algoId }, '[Futures] Algo order already cancelled or does not exist');
      return;
    }
    logger.error({ error: serializeError(error), algoId }, '[Futures] Failed to cancel algo order');
    throw error;
  }
}

export async function cancelAllFuturesAlgoOrders(
  client: USDMClient,
  symbol: string
): Promise<void> {
  rememberCancelOfEveryOrder(symbol);
  try {
    await guardBinanceCall(() => withinTimeLimit(client.cancelAllAlgoOpenOrders({ symbol }), ORDER_REQUEST_LIMIT_MS));
    logger.info({ symbol }, '[Futures] All algo orders cancelled successfully');
  } catch (error) {
    logger.error({ error: serializeError(error), symbol }, '[Futures] Failed to cancel all algo orders');
    throw error;
  }
}

export async function cancelAllSymbolOrders(client: USDMClient, symbol: string): Promise<void> {
  const results = await Promise.allSettled([
    cancelAllFuturesOrders(client, symbol),
    cancelAllFuturesAlgoOrders(client, symbol),
  ]);
  for (const r of results) {
    if (r.status === 'rejected') {
      const msg = serializeError(r.reason);
      if (!msg.includes('No orders') && !msg.includes('not found'))
        {logger.warn({ symbol, error: msg }, '[Futures] Partial failure in cancelAllSymbolOrders');}
    }
  }
}

export async function getOpenAlgoOrders(
  client: USDMClient,
  symbol?: string
): Promise<FuturesAlgoOrder[]> {
  try {
    const orders = await guardBinanceCall(() => client.getOpenAlgoOrders(symbol ? { symbol } : undefined));

    return orders.map((o) => ({
      algoId: String(o.algoId),
      clientAlgoId: o.clientAlgoId,
      symbol: o.symbol,
      side: o.side,
      positionSide: (o.positionSide || 'BOTH'),
      type: o.orderType,
      quantity: String(o.quantity),
      triggerPrice: o.triggerPrice ? String(o.triggerPrice) : undefined,
      price: o.price ? String(o.price) : undefined,
      activationPrice: o.activatePrice ? String(o.activatePrice) : undefined,
      callbackRate: o.callbackRate ? String(o.callbackRate) : undefined,
      algoStatus: o.algoStatus,
      reduceOnly: o.reduceOnly,
      closePosition: o.closePosition,
      createTime: o.createTime,
      updateTime: o.updateTime,
    }));
  } catch (error) {
    logger.error({ error: serializeError(error), symbol }, '[Futures] Failed to get open algo orders');
    throw error;
  }
}

export async function getAlgoOrder(
  client: USDMClient,
  algoId: string
): Promise<FuturesAlgoOrder | null> {
  try {
    const result = await guardBinanceCall(() => client.getAlgoOrder({ algoId: Number(algoId) }));

    if (!result) return null;

    return {
      algoId: String(result.algoId),
      clientAlgoId: result.clientAlgoId,
      symbol: result.symbol,
      side: result.side,
      positionSide: (result.positionSide || 'BOTH'),
      type: result.orderType,
      quantity: String(result.quantity),
      triggerPrice: result.triggerPrice ? String(result.triggerPrice) : undefined,
      price: result.price ? String(result.price) : undefined,
      activationPrice: result.activatePrice ? String(result.activatePrice) : undefined,
      callbackRate: result.callbackRate ? String(result.callbackRate) : undefined,
      algoStatus: result.algoStatus,
      reduceOnly: result.reduceOnly,
      closePosition: result.closePosition,
      createTime: result.createTime,
      updateTime: result.updateTime,
    };
  } catch (error) {
    logger.error({ error: serializeError(error), algoId }, '[Futures] Failed to get algo order');
    throw error;
  }
}

export async function findFuturesAlgoOrderByClientId(
  client: USDMClient,
  clientAlgoId: string
): Promise<FuturesAlgoOrder | null> {
  try {
    const result = await client.getAlgoOrder({ clientAlgoId });

    return {
      algoId: String(result.algoId),
      clientAlgoId: result.clientAlgoId,
      symbol: result.symbol,
      side: result.side,
      positionSide: (result.positionSide || 'BOTH'),
      type: result.orderType,
      quantity: String(result.quantity),
      triggerPrice: result.triggerPrice ? String(result.triggerPrice) : undefined,
      price: result.price ? String(result.price) : undefined,
      activationPrice: result.activatePrice ? String(result.activatePrice) : undefined,
      callbackRate: result.callbackRate ? String(result.callbackRate) : undefined,
      algoStatus: result.algoStatus,
      reduceOnly: result.reduceOnly,
      closePosition: result.closePosition,
      createTime: result.createTime,
      updateTime: result.updateTime,
    };
  } catch (error) {
    if (isOrderNotFound(error)) return null;
    throw error;
  }
}
