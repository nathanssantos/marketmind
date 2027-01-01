export interface ExecutionWithOrderIds {
  entryOrderId?: string | null;
  stopLossOrderId?: string | null;
  stopLossAlgoId?: string | null;
  takeProfitOrderId?: string | null;
  takeProfitAlgoId?: string | null;
  trailingStopAlgoId?: string | null;
}

export interface OrphanOrderEntry {
  id: string;
  exchangeOrderId: string;
  isAlgo: boolean;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  price: string;
  quantity: string;
  createdAt: Date | null;
}

type Amount = string | number | null;

export interface ExchangeOrderRow {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  price: Amount;
  origQty: Amount;
  time?: string | number | null;
}

export interface ExchangeAlgoRow {
  algoId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  triggerPrice?: string | number;
  quantity?: string | number;
  createTime?: string | number | null;
  reduceOnly?: boolean;
}

const ORDER_ID_COLUMNS = [
  'entryOrderId', 'stopLossOrderId', 'stopLossAlgoId', 'takeProfitOrderId', 'takeProfitAlgoId', 'trailingStopAlgoId',
] as const;

export const buildTrackedOrderIds = (executions: ExecutionWithOrderIds[]): Set<string> => {
  const orderIds = executions.flatMap((execution) => ORDER_ID_COLUMNS.map((column) => execution[column]));
  return new Set(orderIds.filter((orderId): orderId is string => !!orderId));
};

const toDate = (time: string | number | null | undefined): Date | null =>
  (time === null || time === undefined ? null : new Date(Number(time)));

const entryOfOrder = ({ orderId, symbol, side, type, price, origQty, time }: ExchangeOrderRow): OrphanOrderEntry => ({
  id: `exchange-order-${orderId}`,
  exchangeOrderId: orderId,
  isAlgo: false,
  symbol,
  side,
  type,
  price: String(price),
  quantity: String(origQty),
  createdAt: toDate(time),
});

const entryOfAlgo = ({ algoId, symbol, side, type, triggerPrice, quantity, createTime }: ExchangeAlgoRow): OrphanOrderEntry => ({
  id: `exchange-algo-${algoId}`,
  exchangeOrderId: algoId,
  isAlgo: true,
  symbol,
  side,
  type,
  price: String(triggerPrice ?? '0'),
  quantity: String(quantity ?? '0'),
  createdAt: toDate(createTime),
});

export const classifyExchangeOrders = (
  executions: ExecutionWithOrderIds[],
  exchangeOpenOrders: ExchangeOrderRow[],
  exchangeAlgoOrders: ExchangeAlgoRow[],
  dbOrderIds: string[],
): { orphanOrders: OrphanOrderEntry[]; trackedOrders: OrphanOrderEntry[] } => {
  const executionOrderIds = buildTrackedOrderIds(executions);
  const knownOrderIds = new Set(dbOrderIds);
  const isShown = ({ algoId, reduceOnly }: ExchangeAlgoRow): boolean => !reduceOnly || knownOrderIds.has(algoId);
  const entries = [
    ...exchangeOpenOrders.map(entryOfOrder),
    ...exchangeAlgoOrders.filter(isShown).map(entryOfAlgo),
  ].filter(({ exchangeOrderId }) => !executionOrderIds.has(exchangeOrderId));

  return {
    orphanOrders: entries.filter(({ exchangeOrderId }) => !knownOrderIds.has(exchangeOrderId)),
    trackedOrders: entries.filter(({ exchangeOrderId }) => knownOrderIds.has(exchangeOrderId)),
  };
};
