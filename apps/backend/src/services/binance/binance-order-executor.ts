import type { MarketType } from '@marketmind/types';
import { AUTO_TRADING_ORDER } from '../../constants';
import type { Wallet } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { formatPriceForBinance, formatQuantityForBinance } from '../../utils/formatters';
import { getFuturesClient, getSpotClient } from '../../exchange';
import type { FuturesOrderParams, SpotOrderParams } from '../../exchange';
import { filledOr } from './filled-or';
import { isPaperWallet } from './binance-client';
import { isBenignMarginTypeError } from './binance-errors';
import { logger } from '../../logging/logger';
import { getMinNotionalFilterService, type SymbolFilters } from '../auto-trading/min-notional-filter';
import type { OrderParams } from '../auto-trading/auto-trading';
import type { ExchangeOrder } from '../trading/order-record';
import { assertNotLiveSpot } from '../../utils/trading-validation';

export interface AcceptedBinanceOrder {
  orderId: string;
  executedQty: string;
  price: string;
  order: ExchangeOrder;
}

const readFilters = async (symbol: string, marketType: MarketType): Promise<SymbolFilters | undefined> =>
  (await getMinNotionalFilterService().getSymbolFilters(marketType)).get(symbol);

const roundToStep = (quantity: number, filters: SymbolFilters | undefined): number =>
  parseFloat(formatQuantityForBinance(quantity, filters?.stepSize.toString()));

const roundToTick = (price: number, filters: SymbolFilters | undefined): string =>
  formatPriceForBinance(price, filters?.tickSize.toString());

const assertAboveMinNotional = (
  { symbol, price = 0 }: OrderParams,
  quantity: number,
  minNotional: number = AUTO_TRADING_ORDER.DEFAULT_MIN_NOTIONAL,
): void => {
  const requiredNotional = minNotional * AUTO_TRADING_ORDER.MIN_NOTIONAL_BUFFER;
  const notional = quantity * price;
  if (price <= 0 || notional >= requiredNotional) return;

  const errorMsg = `Order notional ${notional.toFixed(2)} is below minimum ${requiredNotional.toFixed(2)} (minNotional: ${minNotional}, buffer: 10%)`;
  logger.warn({ symbol, quantity, price, notional, minNotional, requiredNotional }, errorMsg);
  throw new Error(errorMsg);
};

const toFuturesParams = (orderParams: OrderParams, quantity: number, filters: SymbolFilters | undefined): FuturesOrderParams => ({
  symbol: orderParams.symbol,
  side: orderParams.side,
  type: orderParams.type as 'LIMIT' | 'MARKET' | 'STOP_MARKET' | 'TAKE_PROFIT_MARKET',
  quantity: String(quantity),
  newOrderRespType: 'RESULT',
  ...(orderParams.price !== undefined && orderParams.type !== 'MARKET' && { price: roundToTick(orderParams.price, filters) }),
  ...(orderParams.stopPrice !== undefined && { stopPrice: roundToTick(orderParams.stopPrice, filters) }),
  ...(orderParams.timeInForce && { timeInForce: orderParams.timeInForce }),
  ...(orderParams.reduceOnly && { reduceOnly: true }),
  ...(orderParams.clientOrderId && { clientOrderIdToRecover: orderParams.clientOrderId }),
});

const toSpotParams = (orderParams: OrderParams, quantity: number, filters: SymbolFilters | undefined): SpotOrderParams => ({
  symbol: orderParams.symbol,
  side: orderParams.side,
  type: orderParams.type as SpotOrderParams['type'],
  quantity,
  ...(orderParams.price !== undefined && orderParams.type !== 'MARKET' && { price: parseFloat(roundToTick(orderParams.price, filters)) }),
  ...(orderParams.stopPrice !== undefined && { stopPrice: parseFloat(roundToTick(orderParams.stopPrice, filters)) }),
  ...(orderParams.timeInForce && { timeInForce: orderParams.timeInForce }),
});

const effectivePriceOf = ({ price, avgPrice }: ExchangeOrder): string => {
  const isPriced = price !== undefined && parseFloat(price) > 0;
  return isPriced ? price : filledOr(avgPrice, '0');
};

const logExecuted = (wallet: Wallet, order: ExchangeOrder, marketType: MarketType): void =>
  logger.info({
    orderId: order.orderId,
    symbol: order.symbol,
    side: order.side,
    quantity: order.origQty,
    price: order.price,
    walletType: wallet.walletType,
    marketType,
  }, 'Order executed');

const sendFuturesOrder = async (wallet: Wallet, params: FuturesOrderParams): Promise<AcceptedBinanceOrder> => {
  const order: ExchangeOrder = await getFuturesClient(wallet).submitOrder(params);
  logExecuted(wallet, order, 'FUTURES');
  return { orderId: order.orderId, executedQty: filledOr(order.executedQty, '0'), price: effectivePriceOf(order), order };
};

const sendSpotOrder = async (wallet: Wallet, params: SpotOrderParams): Promise<AcceptedBinanceOrder> => {
  const order = await getSpotClient(wallet).submitOrder(params);
  logExecuted(wallet, order, 'SPOT');
  return { orderId: order.orderId, executedQty: filledOr(order.executedQty, '0'), price: filledOr(order.price, '0'), order };
};

export const executeBinanceOrder = async (
  wallet: Wallet,
  orderParams: OrderParams,
  marketType: MarketType = 'FUTURES'
): Promise<AcceptedBinanceOrder> => {
  if (isPaperWallet(wallet)) {
    throw new Error('Paper wallets cannot execute real orders on Binance');
  }
  assertNotLiveSpot(wallet, marketType);

  try {
    const filters = await readFilters(orderParams.symbol, marketType);
    const quantity = roundToStep(orderParams.quantity, filters);
    assertAboveMinNotional(orderParams, quantity, filters?.minNotional);

    logger.trace({
      symbol: orderParams.symbol,
      originalQuantity: orderParams.quantity,
      formattedQuantity: quantity,
      stepSize: filters?.stepSize,
      tickSize: filters?.tickSize,
    }, 'Formatted order parameters');

    return marketType === 'FUTURES'
      ? await sendFuturesOrder(wallet, toFuturesParams(orderParams, quantity, filters))
      : await sendSpotOrder(wallet, toSpotParams(orderParams, quantity, filters));
  } catch (error) {
    logger.error({
      error: serializeError(error),
      orderParams,
      walletType: wallet.walletType,
      marketType,
    }, 'Failed to execute Binance order');
    throw error;
  }
};

interface ClosedPosition {
  orderId: string;
  avgPrice: number;
}

const closeOnFutures = async (wallet: Wallet, symbol: string, quantity: number, side: 'BUY' | 'SELL'): Promise<ClosedPosition> => {
  const result = await getFuturesClient(wallet).submitOrder({
    symbol,
    side,
    type: 'MARKET',
    quantity: String(quantity),
    reduceOnly: true,
    newOrderRespType: 'RESULT',
  });
  logger.info({ symbol, orderId: result.orderId, avgPrice: result.avgPrice }, 'Futures position closed');
  return { orderId: result.orderId, avgPrice: parseFloat(result.avgPrice || result.price || '0') };
};

const closeOnSpot = async (wallet: Wallet, symbol: string, quantity: number, side: 'BUY' | 'SELL'): Promise<ClosedPosition> => {
  const result = await getSpotClient(wallet).submitOrder({ symbol, side, type: 'MARKET', quantity });
  logger.info({ symbol, orderId: result.orderId, price: result.price }, 'Spot position closed');
  return { orderId: result.orderId, avgPrice: result.price ? parseFloat(result.price) : 0 };
};

export const closePosition = async (
  wallet: Wallet,
  symbol: string,
  quantity: number,
  side: 'BUY' | 'SELL',
  marketType: MarketType
): Promise<ClosedPosition | null> => {
  if (isPaperWallet(wallet)) {
    logger.info({ symbol, quantity, side, marketType }, 'Paper wallet: simulating position close');
    return { orderId: '0', avgPrice: 0 };
  }

  try {
    const filters = await readFilters(symbol, marketType);
    const formattedQuantity = roundToStep(quantity, filters);

    logger.info({ symbol, originalQuantity: quantity, formattedQuantity, stepSize: filters?.stepSize }, 'Formatting quantity for close position');

    const close = marketType === 'FUTURES' ? closeOnFutures : closeOnSpot;
    return await close(wallet, symbol, formattedQuantity, side);
  } catch (error) {
    logger.error({ symbol, quantity, side, marketType, error: serializeError(error) }, 'Failed to close position');
    return null;
  }
};

export const setFuturesLeverage = async (
  wallet: Wallet,
  symbol: string,
  leverage: number
): Promise<void> => {
  if (isPaperWallet(wallet)) {
    logger.info({ symbol, leverage }, 'Paper wallet: simulating leverage setting');
    return;
  }

  const client = getFuturesClient(wallet);
  try {
    await client.setLeverage(symbol, leverage);
    logger.info({ symbol, leverage }, 'Futures leverage set');
  } catch (error) {
    const errorMsg = serializeError(error);
    if (errorMsg.includes('No need to change') || errorMsg.includes('leverage not changed')) {
      logger.info({ symbol, leverage }, 'Leverage already set');
      return;
    }
    logger.error({ symbol, leverage, error: errorMsg }, 'Failed to set futures leverage');
    throw new Error(`Failed to set leverage for ${symbol}: ${errorMsg}`, { cause: error });
  }
};

export const setFuturesMarginType = async (
  wallet: Wallet,
  symbol: string,
  marginType: 'ISOLATED' | 'CROSSED'
): Promise<void> => {
  if (isPaperWallet(wallet)) {
    logger.info({ symbol, marginType }, 'Paper wallet: simulating margin type setting');
    return;
  }

  const client = getFuturesClient(wallet);
  try {
    await client.setMarginType(symbol, marginType);
    logger.info({ symbol, marginType }, 'Futures margin type set');
  } catch (error) {
    if (isBenignMarginTypeError(error)) {
      logger.info({ symbol, marginType }, 'Margin type already set');
      return;
    }
    const errorMsg = serializeError(error);
    logger.error({ symbol, marginType, error: errorMsg }, 'Failed to set futures margin type');
    throw new Error(`Failed to set margin type for ${symbol}: ${errorMsg}`, { cause: error });
  }
};

export const setFuturesPositionMode = async (
  wallet: Wallet,
  dualSidePosition: boolean
): Promise<void> => {
  if (isPaperWallet(wallet)) {
    logger.info({ dualSidePosition }, 'Paper wallet: simulating position mode setting');
    return;
  }

  const client = getFuturesClient(wallet);
  try {
    await client.setPositionMode(dualSidePosition);
    logger.info({ dualSidePosition }, 'Futures position mode set');
  } catch (error) {
    const errorMsg = serializeError(error);
    if (errorMsg.includes('No need to change position side')) {
      logger.info({ dualSidePosition }, 'Position mode already set');
      return;
    }
    logger.error({ dualSidePosition, error: errorMsg }, 'Failed to set futures position mode');
    throw new Error(`Failed to set position mode: ${errorMsg}`, { cause: error });
  }
};
