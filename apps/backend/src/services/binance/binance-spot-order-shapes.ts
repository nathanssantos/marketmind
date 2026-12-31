import type { SpotOrderParams, SpotOrderResult } from '../../exchange/spot-client';

type OrderSide = 'BUY' | 'SELL';
type NumberAsSent = string | number;

interface SpotOrderAsSent {
  orderId: number;
  symbol: string;
  side: OrderSide;
  type: string;
  status: string;
  price?: NumberAsSent;
  origQty?: NumberAsSent;
  executedQty?: NumberAsSent;
  timeInForce?: string;
  time?: number;
  updateTime?: number;
}

type SubmittedSpotOrder = Pick<SpotOrderAsSent, 'orderId' | 'symbol'> & Partial<SpotOrderAsSent> & { transactTime?: number };

type NewSpotOrder = Omit<SpotOrderParams, 'type'> & { type: string };

type SubmittableType = Exclude<SpotOrderParams['type'], 'LIMIT_MAKER'>;

export const textOrNothing = (value: NumberAsSent | undefined): string | undefined => value?.toString();

export const toNewSpotOrderParams = ({ symbol, side, type, quantity, price, stopPrice, timeInForce }: NewSpotOrder): Omit<SpotOrderParams, 'type'> & { type: SubmittableType } => ({
  symbol,
  side,
  type: type as SubmittableType,
  quantity,
  price,
  stopPrice,
  timeInForce,
});

export const toSubmittedSpotOrder = (order: SubmittedSpotOrder, params: NewSpotOrder): SpotOrderResult => ({
  orderId: String(order.orderId),
  symbol: order.symbol,
  side: order.side ?? params.side,
  type: order.type ?? params.type,
  status: order.status ?? 'NEW',
  price: textOrNothing(order.price),
  origQty: textOrNothing(order.origQty),
  executedQty: textOrNothing(order.executedQty),
  timeInForce: order.timeInForce,
  time: order.transactTime,
  updateTime: order.transactTime,
});

export const toSpotOrder = (order: SpotOrderAsSent): SpotOrderResult => ({
  orderId: String(order.orderId),
  symbol: order.symbol,
  side: order.side,
  type: order.type,
  status: order.status,
  price: textOrNothing(order.price),
  origQty: textOrNothing(order.origQty),
  executedQty: textOrNothing(order.executedQty),
  timeInForce: order.timeInForce,
  time: order.time,
  updateTime: order.updateTime,
});
