import type { Order } from '@marketmind/types';
import { costsOfExecution } from './netResultAtPrice';
import type { BackendExecution, ExecutionOrder } from './orderLineTypes';

const EARLIEST_VALID_OPENING_TIME = 1_000_000_000_000;

const parseOptionalPrice = (price: string | null | undefined): number | undefined =>
  price ? parseFloat(price) : undefined;

export const mapExecutionToOrder = (execution: BackendExecution, walletId: string): ExecutionOrder => {
  const isPending = execution.status === 'pending';
  return {
    id: execution.id,
    symbol: execution.symbol,
    orderId: '0',
    orderListId: '-1',
    clientOrderId: execution.id,
    price: execution.entryPrice,
    origQty: execution.quantity,
    executedQty: isPending ? '0' : execution.quantity,
    cummulativeQuoteQty: '0',
    status: isPending ? 'NEW' : 'FILLED',
    timeInForce: 'GTC',
    type: (execution.entryOrderType ?? (isPending ? 'LIMIT' : 'MARKET')) as Order['type'],
    side: execution.side === 'LONG' ? 'BUY' : 'SELL',
    time: Date.now(),
    updateTime: Date.now(),
    isWorking: true,
    origQuoteOrderQty: '0',
    entryPrice: parseFloat(execution.entryPrice),
    quantity: parseFloat(execution.quantity),
    orderDirection: execution.side === 'LONG' ? 'long' : 'short',
    stopLoss: parseOptionalPrice(execution.stopLoss),
    takeProfit: parseOptionalPrice(execution.takeProfit),
    isAutoTrade: Boolean(execution.setupType),
    walletId,
    setupType: execution.setupType ?? undefined,
    leverage: execution.leverage ?? 1,
    ...costsOfExecution(execution),
  };
};

const openingTimeOf = ({ openedAt }: BackendExecution): Order['time'] => {
  const openingTime = openedAt ? new Date(openedAt).getTime() : 0;
  return openingTime > EARLIEST_VALID_OPENING_TIME ? openingTime : Date.now();
};

export const chartOrderOf = (execution: BackendExecution): ExecutionOrder => ({
  ...mapExecutionToOrder(execution, ''),
  time: openingTimeOf(execution),
  liquidationPrice: parseOptionalPrice(execution.liquidationPrice),
  breakevenPrice: parseOptionalPrice(execution.breakevenPrice),
});
