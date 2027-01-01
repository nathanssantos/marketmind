import type { FuturesOrder } from '@marketmind/types';
import type { USDMClient } from 'binance';
import type { FuturesAlgoOrder } from '../../exchange/futures-client';
import { filledOr } from './filled-or';

type SomeMissing<Row, Field extends keyof Row> = Omit<Row, Field> & Partial<Pick<Row, Field>>;

type FieldBinanceMayLeaveOut = 'cumQuote' | 'positionSide' | 'stopPrice' | 'workingType' | 'priceProtect' | 'origType';
type OrderOnTheExchange = SomeMissing<Awaited<ReturnType<USDMClient['getOrder']>>, FieldBinanceMayLeaveOut>;
type SubmittedOrder = SomeMissing<Awaited<ReturnType<USDMClient['submitNewOrder']>>, FieldBinanceMayLeaveOut>;
type AlgoOrderOnTheExchange = SomeMissing<Awaited<ReturnType<USDMClient['submitNewAlgoOrder']>>, 'positionSide'>;

const toOrder = (o: OrderOnTheExchange | SubmittedOrder, time: number): FuturesOrder => ({
  orderId: String(o.orderId),
  symbol: o.symbol,
  status: o.status,
  clientOrderId: o.clientOrderId,
  price: String(o.price),
  avgPrice: String(o.avgPrice),
  origQty: String(o.origQty),
  executedQty: String(o.executedQty),
  cumQuote: String(filledOr(o.cumQuote, '0')),
  timeInForce: o.timeInForce,
  type: o.type,
  reduceOnly: o.reduceOnly,
  closePosition: o.closePosition,
  side: o.side,
  positionSide: filledOr(o.positionSide, 'BOTH'),
  stopPrice: String(filledOr(o.stopPrice, '0')),
  workingType: filledOr(o.workingType, 'CONTRACT_PRICE'),
  priceProtect: o.priceProtect ?? false,
  origType: filledOr(o.origType, o.type),
  time,
  updateTime: o.updateTime,
});

export const toFuturesOrder = (o: OrderOnTheExchange): FuturesOrder => toOrder(o, o.time);

export const toJustSubmittedOrder = (o: SubmittedOrder): FuturesOrder => toOrder(o, o.updateTime);

const textUnlessZero = (value: string | number | undefined): string | undefined => (value ? String(value) : undefined);

export const toFuturesAlgoOrder = (o: AlgoOrderOnTheExchange): FuturesAlgoOrder => ({
  algoId: String(o.algoId),
  clientAlgoId: o.clientAlgoId,
  symbol: o.symbol,
  side: o.side,
  positionSide: filledOr(o.positionSide, 'BOTH'),
  type: o.orderType,
  quantity: String(o.quantity),
  triggerPrice: textUnlessZero(o.triggerPrice),
  price: textUnlessZero(o.price),
  activationPrice: textUnlessZero(o.activatePrice),
  callbackRate: textUnlessZero(o.callbackRate),
  algoStatus: o.algoStatus,
  reduceOnly: o.reduceOnly,
  closePosition: o.closePosition,
  createTime: o.createTime,
  updateTime: o.updateTime,
});

export const toFuturesAlgoOrderIfAny = (o: AlgoOrderOnTheExchange | null | undefined): FuturesAlgoOrder | null => (o ? toFuturesAlgoOrder(o) : null);
