import type { MarketType, PositionSide } from '@marketmind/types';
import type { Wallet } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { formatPriceForBinance, formatQuantityForBinance } from '../../utils/formatters';
import { getFuturesClient, getSpotClient } from '../../exchange';
import { BinanceIpBannedError } from '../binance/binance-api-cache';
import { isOrderNotFound } from '../binance/binance-errors';
import { logger } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { followUpOldProtectionOrder } from '../order-sync/old-protection-order';
import type { ProtectionLeg } from '../trading/entry-protection';
import { ALGO_ORDER_DEFAULTS, PROTECTION_MARGIN_RETRY_DELAY_MS } from '../../constants/algo-orders';

export interface ProtectionOrderParams {
  wallet: Wallet;
  symbol: string;
  side: PositionSide;
  quantity: number;
  triggerPrice: number;
  marketType: MarketType;
}

export interface UpdateProtectionOrderParams extends ProtectionOrderParams {
  currentAlgoId?: string | null;
  currentOrderId?: string | null;
  currentTriggerPrice?: string | null;
  executionId?: string;
}

export interface ProtectionOrderResult {
  algoId?: string | null;
  orderId?: string | null;
  isAlgoOrder: boolean;
  triggerPrice?: string;
}

export interface CancelProtectionOrderParams {
  wallet: Wallet;
  symbol: string;
  marketType: MarketType;
  algoId?: string | null;
  orderId?: string | null;
}

async function getSymbolFilters(symbol: string, marketType: MarketType) {
  const minNotionalFilter = getMinNotionalFilterService();
  const symbolFilters = await minNotionalFilter.getSymbolFilters(marketType);
  const filters = symbolFilters.get(symbol);
  return {
    stepSize: filters?.stepSize?.toString(),
    tickSize: filters?.tickSize?.toString(),
  };
}

async function cancelOnFutures(order: { symbol: string; algoId?: string; orderId?: string }, cancel: () => Promise<unknown>): Promise<boolean> {
  const kind = order.algoId ? 'algo' : 'regular';
  try {
    await cancel();
    logger.info(order, `[ProtectionOrders] Cancelled futures ${kind} order`);
    return true;
  } catch (error) {
    if (error instanceof BinanceIpBannedError) throw error;
    if (isOrderNotFound(error)) {
      logger.info(order, `[ProtectionOrders] Futures ${kind} order already executed or cancelled`);
      return true;
    }
    logger.warn({ ...order, error: serializeError(error) }, `[ProtectionOrders] Failed to cancel futures ${kind} order`);
    return false;
  }
}

export async function cancelProtectionOrder(params: CancelProtectionOrderParams): Promise<boolean> {
  const { wallet, symbol, marketType, algoId, orderId } = params;

  if (marketType === 'FUTURES') {
    if (!algoId && !orderId) return false;
    const algoOrderGone = !algoId || await cancelOnFutures({ algoId, symbol }, () => getFuturesClient(wallet).cancelAlgoOrder(algoId));
    const regularOrderGone = !orderId || await cancelOnFutures({ orderId, symbol }, () => getFuturesClient(wallet).cancelOrder(symbol, orderId));
    return algoOrderGone && regularOrderGone;
  }

  if (!orderId) return false;

  try {
    const client = getSpotClient(wallet);
    await client.cancelOrder(symbol, orderId);
    logger.info({ orderId, symbol }, '[ProtectionOrders] Cancelled spot order');
    return true;
  } catch (error) {
    if (error instanceof BinanceIpBannedError) throw error;
    if (isOrderNotFound(error)) {
      logger.info({ orderId, symbol }, '[ProtectionOrders] Spot order already executed or cancelled');
      return true;
    }
    logger.warn({ orderId, symbol, error: serializeError(error) }, '[ProtectionOrders] Failed to cancel spot order');
    return false;
  }
}

export async function createStopLossOrder(params: ProtectionOrderParams): Promise<ProtectionOrderResult> {
  const { wallet, symbol, side, quantity, triggerPrice, marketType } = params;
  const closeSide = side === 'LONG' ? 'SELL' : 'BUY';
  const { stepSize, tickSize } = await getSymbolFilters(symbol, marketType);

  if (marketType === 'FUTURES') {
    const client = getFuturesClient(wallet);
    const formattedQuantity = formatQuantityForBinance(quantity, stepSize);
    const formattedPrice = formatPriceForBinance(triggerPrice, tickSize);

    const order = await client.submitAlgoOrder({
      symbol,
      side: closeSide,
      type: 'STOP_MARKET',
      triggerPrice: formattedPrice,
      quantity: formattedQuantity,
      reduceOnly: true,
      workingType: ALGO_ORDER_DEFAULTS.workingType,
      priceProtect: ALGO_ORDER_DEFAULTS.priceProtect,
    });

    logger.info({ algoId: order.algoId, symbol, triggerPrice: formattedPrice }, '[ProtectionOrders] Created futures SL algo order');
    return { algoId: order.algoId, isAlgoOrder: true, triggerPrice: formattedPrice };
  }

  const client = getSpotClient(wallet);
  const formattedQuantity = parseFloat(formatQuantityForBinance(quantity, stepSize));
  const sentPrice = formatPriceForBinance(triggerPrice, tickSize);
  const formattedPrice = parseFloat(sentPrice);
  const order = await client.submitOrder({
    symbol,
    side: closeSide,
    type: 'STOP_LOSS_LIMIT',
    stopPrice: formattedPrice,
    price: formattedPrice,
    quantity: formattedQuantity,
    timeInForce: 'GTC',
  });

  logger.info({ orderId: order.orderId, symbol, stopPrice: formattedPrice }, '[ProtectionOrders] Created spot SL order');
  return { orderId: order.orderId, isAlgoOrder: false, triggerPrice: sentPrice };
}

export async function createTakeProfitOrder(params: ProtectionOrderParams): Promise<ProtectionOrderResult> {
  const { wallet, symbol, side, quantity, triggerPrice, marketType } = params;
  const closeSide = side === 'LONG' ? 'SELL' : 'BUY';
  const { stepSize, tickSize } = await getSymbolFilters(symbol, marketType);

  if (marketType === 'FUTURES') {
    const client = getFuturesClient(wallet);
    const formattedQuantity = formatQuantityForBinance(quantity, stepSize);
    const formattedPrice = formatPriceForBinance(triggerPrice, tickSize);

    const order = await client.submitAlgoOrder({
      symbol,
      side: closeSide,
      type: 'TAKE_PROFIT_MARKET',
      triggerPrice: formattedPrice,
      quantity: formattedQuantity,
      reduceOnly: true,
      workingType: ALGO_ORDER_DEFAULTS.workingType,
      priceProtect: ALGO_ORDER_DEFAULTS.priceProtect,
    });

    logger.info({ algoId: order.algoId, symbol, triggerPrice: formattedPrice }, '[ProtectionOrders] Created futures TP algo order');
    return { algoId: order.algoId, isAlgoOrder: true, triggerPrice: formattedPrice };
  }

  const client = getSpotClient(wallet);
  const formattedQuantity = parseFloat(formatQuantityForBinance(quantity, stepSize));
  const sentPrice = formatPriceForBinance(triggerPrice, tickSize);
  const formattedPrice = parseFloat(sentPrice);
  const order = await client.submitOrder({
    symbol,
    side: closeSide,
    type: 'TAKE_PROFIT_LIMIT',
    stopPrice: formattedPrice,
    price: formattedPrice,
    quantity: formattedQuantity,
    timeInForce: 'GTC',
  });

  logger.info({ orderId: order.orderId, symbol, stopPrice: formattedPrice }, '[ProtectionOrders] Created spot TP order');
  return { orderId: order.orderId, isAlgoOrder: false, triggerPrice: sentPrice };
}

async function cancelWithRetry(params: CancelProtectionOrderParams, label: string): Promise<boolean> {
  try {
    const cancelled = await cancelProtectionOrder(params);
    if (cancelled || (!params.algoId && !params.orderId)) return true;

    logger.warn({ symbol: params.symbol, algoId: params.algoId, orderId: params.orderId }, `[ProtectionOrders] Old ${label} cancel failed — retrying`);
    const retried = await cancelProtectionOrder(params);
    if (!retried) {
      logger.error({ symbol: params.symbol, algoId: params.algoId, orderId: params.orderId }, `[ProtectionOrders] Old ${label} cancel failed after retry — two ${label} orders may be live (ghost risk)`);
    }
    return retried;
  } catch (error) {
    if (error instanceof BinanceIpBannedError) throw error;
    throw error;
  }
}

const MARGIN_RELEASE_DELAY_MS = 300;

interface ReplaceableProtectionLeg {
  leg: ProtectionLeg;
  label: 'SL' | 'TP';
  create: (params: ProtectionOrderParams) => Promise<ProtectionOrderResult>;
}

const STOP_LOSS_LEG: ReplaceableProtectionLeg = { leg: 'STOP_LOSS', label: 'SL', create: createStopLossOrder };
const TAKE_PROFIT_LEG: ReplaceableProtectionLeg = { leg: 'TAKE_PROFIT', label: 'TP', create: createTakeProfitOrder };

async function createWithMarginRetry(params: ProtectionOrderParams, leg: ReplaceableProtectionLeg): Promise<ProtectionOrderResult> {
  try {
    return await leg.create(params);
  } catch (error) {
    const msg = serializeError(error);
    if (msg.includes('margin') || msg.includes('Margin') || msg.includes('insufficient')) {
      logger.warn({ symbol: params.symbol, error: msg }, `[ProtectionOrders] ${leg.label} creation failed (margin) — retrying after delay`);
      await new Promise(r => setTimeout(r, PROTECTION_MARGIN_RETRY_DELAY_MS));
      try {
        return await leg.create(params);
      } catch (_retryErr) {
        logger.error({ symbol: params.symbol }, `[ProtectionOrders] ${leg.label} creation retry failed — position may be unprotected`);
      }
    }
    throw error;
  }
}

async function isOldOrderGone(oldOrder: CancelProtectionOrderParams, label: string): Promise<boolean> {
  try {
    return await cancelWithRetry(oldOrder, label);
  } catch (error) {
    logger.error(
      { symbol: oldOrder.symbol, algoId: oldOrder.algoId, orderId: oldOrder.orderId, error: serializeError(error) },
      `[ProtectionOrders] Old ${label} cancel threw after the new ${label} was placed (ghost risk)`,
    );
    return false;
  }
}

async function reasonCancelFails(cancel: () => Promise<unknown>): Promise<string | null> {
  try {
    await cancel();
    return null;
  } catch (error) {
    return isOrderNotFound(error) ? null : serializeError(error);
  }
}

async function reasonFuturesOrderStays({ wallet, symbol, algoId, orderId }: CancelProtectionOrderParams): Promise<string | null> {
  const reasonAlgoOrderStays = algoId ? await reasonCancelFails(() => getFuturesClient(wallet).cancelAlgoOrder(algoId)) : null;
  const reasonRegularOrderStays = orderId ? await reasonCancelFails(() => getFuturesClient(wallet).cancelOrder(symbol, orderId)) : null;
  return reasonAlgoOrderStays ?? reasonRegularOrderStays;
}

export async function reasonProtectionOrderStays(order: CancelProtectionOrderParams): Promise<string | null> {
  const { wallet, symbol, marketType, orderId } = order;
  if (marketType === 'FUTURES') return reasonFuturesOrderStays(order);
  return orderId ? reasonCancelFails(() => getSpotClient(wallet).cancelOrder(symbol, orderId)) : null;
}

export interface PlacedProtectionOrder extends CancelProtectionOrderParams {
  leg: ProtectionLeg;
  triggerPrice?: string;
  executionId?: string;
}

export async function discardPlacedOrder({ leg, triggerPrice, executionId, ...order }: PlacedProtectionOrder): Promise<void> {
  const orderId = order.algoId ?? order.orderId;
  if (!orderId) return;
  logger.warn({ executionId, symbol: order.symbol, leg, orderId }, '[ProtectionOrders] Trade closed or changed while this order was being placed, cancelling it');
  if (await isOldOrderGone(order, leg === 'STOP_LOSS' ? 'SL' : 'TP')) return;
  followUpOldProtectionOrder({ walletId: order.wallet.id, symbol: order.symbol, leg, orderId, triggerPrice, executionId, cancel: () => reasonProtectionOrderStays(order) });
}

async function replaceProtectionOrder(params: UpdateProtectionOrderParams, leg: ReplaceableProtectionLeg): Promise<ProtectionOrderResult> {
  const { currentAlgoId, currentOrderId, currentTriggerPrice, executionId, ...createParams } = params;
  const currentOrder: CancelProtectionOrderParams = {
    wallet: params.wallet,
    symbol: params.symbol,
    marketType: params.marketType,
    algoId: currentAlgoId,
    orderId: currentOrderId,
  };

  if (params.marketType !== 'FUTURES') {
    await cancelWithRetry(currentOrder, leg.label);
    if (currentAlgoId || currentOrderId) await new Promise(r => setTimeout(r, MARGIN_RELEASE_DELAY_MS));
    return createWithMarginRetry(createParams, leg);
  }

  const replacement = await createWithMarginRetry(createParams, leg);

  const oldOrderId = currentAlgoId ?? currentOrderId;
  if (oldOrderId && !(await isOldOrderGone(currentOrder, leg.label))) {
    followUpOldProtectionOrder({
      walletId: params.wallet.id,
      symbol: params.symbol,
      leg: leg.leg,
      orderId: oldOrderId,
      triggerPrice: currentTriggerPrice,
      executionId,
      cancel: () => reasonFuturesOrderStays(currentOrder),
    });
  }

  return replacement;
}

export async function updateStopLossOrder(params: UpdateProtectionOrderParams): Promise<ProtectionOrderResult> {
  return replaceProtectionOrder(params, STOP_LOSS_LEG);
}

export async function updateTakeProfitOrder(params: UpdateProtectionOrderParams): Promise<ProtectionOrderResult> {
  return replaceProtectionOrder(params, TAKE_PROFIT_LEG);
}

export async function cancelAllOpenProtectionOrdersOnExchange(params: {
  wallet: Wallet;
  symbol: string;
  marketType: MarketType;
}): Promise<void> {
  const { wallet, symbol, marketType } = params;
  if (marketType !== 'FUTURES') return;

  try {
    const client = getFuturesClient(wallet);
    const openAlgoOrders = await client.getOpenAlgoOrders(symbol);
    if (openAlgoOrders.length === 0) return;

    const protectionOrders = openAlgoOrders.filter((order) => order.reduceOnly);
    if (protectionOrders.length === 0) return;

    await Promise.allSettled(
      protectionOrders.map((order) =>
        client.cancelAlgoOrder(order.algoId).catch((_e) => {})
      )
    );
    logger.info({ symbol, cancelled: protectionOrders.length, total: openAlgoOrders.length }, '[ProtectionOrders] Cancelled reduceOnly algo orders on exchange (pyramid cleanup)');
  } catch (error) {
    logger.warn({ symbol, error: serializeError(error) }, '[ProtectionOrders] Failed to fetch/cancel open algo orders on exchange');
  }
}

export async function cancelAllProtectionOrders(params: {
  wallet: Wallet;
  symbol: string;
  marketType: MarketType;
  stopLossAlgoId?: string | null;
  stopLossOrderId?: string | null;
  takeProfitAlgoId?: string | null;
  takeProfitOrderId?: string | null;
}): Promise<void> {
  const { wallet, symbol, marketType, stopLossAlgoId, stopLossOrderId, takeProfitAlgoId, takeProfitOrderId } = params;

  await Promise.allSettled([
    cancelProtectionOrder({ wallet, symbol, marketType, algoId: stopLossAlgoId, orderId: stopLossOrderId }),
    cancelProtectionOrder({ wallet, symbol, marketType, algoId: takeProfitAlgoId, orderId: takeProfitOrderId }),
  ]);
}
