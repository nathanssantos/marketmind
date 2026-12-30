import type { MainClient, NewSpotOrderParams, SpotOrder } from 'binance';
import { generateNewOrderId, getOrderIdPrefix } from 'binance';
import type { Wallet } from '../../db/schema';
import { formatPriceForBinance, formatQuantityForBinance } from '../../utils/formatters';
import { guardBinanceCall } from '../binance-api-cache';
import { createBinanceClient } from '../binance-client';
import { isOrderNotFound } from '../binance-errors';
import { ORDER_LOOKUP_LIMIT_MS, ORDER_REQUEST_LIMIT_MS, withinTimeLimit } from '../bounded-exchange-call';
import { getMinNotionalFilterService } from '../min-notional-filter';
import { submitRecoveringUnknownOutcome } from '../trading/submit-outcome-recovery';

export type SpotSide = 'BUY' | 'SELL';
export type SpotOrderType = 'LIMIT' | 'MARKET' | 'STOP_LOSS' | 'STOP_LOSS_LIMIT' | 'TAKE_PROFIT' | 'TAKE_PROFIT_LIMIT';

export interface SpotOrderRequest {
  symbol: string;
  side: SpotSide;
  type: SpotOrderType;
  quantity: string;
  price?: string;
  stopPrice?: string;
}

export interface SentSpotOrder extends SpotOrderRequest {
  orderId: string;
  status: string;
  time: number;
}

export interface SpotSymbolRules {
  stepSize: number;
  minNotional: number;
  quantityAsSent: (quantity: number) => string;
  priceAsSent: (price: number) => string;
}

const SPOT_NETWORK = 'spot';
const SDK_MARKER = `x-${getOrderIdPrefix(SPOT_NETWORK, 'v1')}`;
const APP_MARKER = `${SDK_MARKER}mm`;
const DEFAULT_MIN_NOTIONAL = 5;

export const generateSpotClientOrderId = (): string => {
  const generated = generateNewOrderId(SPOT_NETWORK);
  return `${APP_MARKER}${generated.slice(APP_MARKER.length)}`;
};

export const isSpotOrderIssuedByTheApp = ({ clientOrderId }: Pick<SpotOrder, 'clientOrderId'>): boolean => clientOrderId.startsWith(APP_MARKER);

export const readSpotSymbolRules = async (symbol: string): Promise<SpotSymbolRules> => {
  const filters = (await getMinNotionalFilterService().getSymbolFilters('SPOT')).get(symbol);
  const stepSize = filters?.stepSize?.toString();
  const tickSize = filters?.tickSize?.toString();
  return {
    stepSize: filters?.stepSize ?? 0,
    minNotional: filters?.minNotional ?? DEFAULT_MIN_NOTIONAL,
    quantityAsSent: (quantity) => formatQuantityForBinance(quantity, stepSize),
    priceAsSent: (price) => formatPriceForBinance(price, tickSize),
  };
};

export const findSpotOrderByClientId = async (client: MainClient, symbol: string, clientOrderId: string): Promise<SpotOrder | null> => {
  try {
    return await withinTimeLimit(guardBinanceCall(() => client.getOrder({ symbol, origClientOrderId: clientOrderId })), ORDER_LOOKUP_LIMIT_MS);
  } catch (error) {
    if (isOrderNotFound(error)) return null;
    throw error;
  }
};

const optionalNumber = (value: string | undefined): number | undefined => (value === undefined ? undefined : Number(value));

export const sendSpotOrder = async (wallet: Wallet, request: SpotOrderRequest): Promise<SentSpotOrder> => {
  const client = createBinanceClient(wallet);
  const clientOrderId = generateSpotClientOrderId();
  const { symbol, side, type, quantity, price, stopPrice } = request;
  const params: NewSpotOrderParams<typeof type, 'RESULT'> = {
    symbol,
    side,
    type,
    quantity: Number(quantity),
    newClientOrderId: clientOrderId,
    newOrderRespType: 'RESULT',
    ...(price === undefined ? {} : { price: optionalNumber(price) }),
    ...(stopPrice === undefined ? {} : { stopPrice: optionalNumber(stopPrice) }),
    ...(type.includes('LIMIT') ? { timeInForce: 'GTC' as const } : {}),
  };
  const order = await submitRecoveringUnknownOutcome<{ orderId: number; status?: string }>({
    clientOrderId,
    submit: () => withinTimeLimit(guardBinanceCall(() => client.submitNewOrder(params)), ORDER_REQUEST_LIMIT_MS),
    findSubmitted: () => findSpotOrderByClientId(client, symbol, clientOrderId),
  });
  return { ...request, orderId: String(order.orderId), status: order.status ?? 'NEW', time: Date.now() };
};

export interface SpotExitPairRequest {
  symbol: string;
  quantity: string;
  stopLoss: string;
  takeProfit: string;
}

export interface SentSpotExitPair {
  stopLossOrderId: string;
  takeProfitOrderId: string;
}

export const sendSpotExitPair = async (wallet: Wallet, { symbol, quantity, stopLoss, takeProfit }: SpotExitPairRequest): Promise<SentSpotExitPair> => {
  const client = createBinanceClient(wallet);
  const [aboveClientOrderId, belowClientOrderId, listClientOrderId] = [generateSpotClientOrderId(), generateSpotClientOrderId(), generateSpotClientOrderId()];

  const findPair = async (): Promise<SentSpotExitPair | null> => {
    const [target, stop] = await Promise.all([findSpotOrderByClientId(client, symbol, aboveClientOrderId), findSpotOrderByClientId(client, symbol, belowClientOrderId)]);
    return target && stop ? { takeProfitOrderId: String(target.orderId), stopLossOrderId: String(stop.orderId) } : null;
  };
  const submitPair = async (): Promise<SentSpotExitPair> => {
    const { orders } = await withinTimeLimit(
      guardBinanceCall(() =>
        client.submitNewOrderList({
          symbol,
          side: 'SELL',
          quantity: Number(quantity),
          aboveType: 'TAKE_PROFIT',
          aboveStopPrice: Number(takeProfit),
          belowType: 'STOP_LOSS',
          belowStopPrice: Number(stopLoss),
          aboveClientOrderId,
          belowClientOrderId,
          listClientOrderId,
        }),
      ),
      ORDER_REQUEST_LIMIT_MS,
    );
    const orderIdOf = (sent: string): string => {
      const found = orders.find(({ clientOrderId }) => clientOrderId === sent);
      if (!found) throw new Error(`The exchange answered the stop and target pair without order ${sent}`);
      return String(found.orderId);
    };
    return { takeProfitOrderId: orderIdOf(aboveClientOrderId), stopLossOrderId: orderIdOf(belowClientOrderId) };
  };

  return submitRecoveringUnknownOutcome({ clientOrderId: listClientOrderId, submit: submitPair, findSubmitted: findPair });
};
