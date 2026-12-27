import type { PositionSide } from '@marketmind/types';

const EXACT_PRICE_TOLERANCE = 0.00001;
const CONDITIONAL_ORDER_TYPES: ReadonlySet<string> = new Set(['STOP_MARKET', 'TAKE_PROFIT_MARKET']);
export const OPEN_ORDER_ROW_STATUS = 'NEW';

export const isConditionalOrderType = (type: string | null | undefined): boolean =>
  Boolean(type) && CONDITIONAL_ORDER_TYPES.has(String(type));

export interface PendingEntryReference {
  entryOrderId: string | null;
}

export const collectPendingEntryOrderIds = (pendingExecutions: ReadonlyArray<PendingEntryReference>): Set<string> =>
  new Set(pendingExecutions.flatMap((execution) => (execution.entryOrderId ? [execution.entryOrderId] : [])));

export interface ProtectionAlgoOrderReference {
  stopLossAlgoId: string | null;
  takeProfitAlgoId: string | null;
}

export const collectProtectionAlgoOrderIds = (openExecutions: ReadonlyArray<ProtectionAlgoOrderReference>): Set<string> =>
  new Set(
    openExecutions.flatMap((execution) =>
      [execution.stopLossAlgoId, execution.takeProfitAlgoId].filter((algoId): algoId is string => Boolean(algoId))
    )
  );

export interface OrderRow {
  orderId: string;
  type?: string | null;
  status?: string | null;
}

export const collectTicketOrderIds = (walletOrderRows: ReadonlyArray<OrderRow>): Set<string> =>
  new Set(
    walletOrderRows
      .filter((row) => row.status === OPEN_ORDER_ROW_STATUS && isConditionalOrderType(row.type))
      .map((row) => row.orderId)
  );

export interface AppOwnAlgoOrders {
  protectionAlgoOrderIds: ReadonlySet<string>;
  pendingEntryOrderIds: ReadonlySet<string>;
  ticketOrderIds: ReadonlySet<string>;
  symbolsWithPosition: ReadonlySet<string>;
}

export const isAppOwnAlgoOrder = (order: { algoId: string; symbol: string }, own: AppOwnAlgoOrders): boolean =>
  own.protectionAlgoOrderIds.has(order.algoId) ||
  own.pendingEntryOrderIds.has(order.algoId) ||
  (own.ticketOrderIds.has(order.algoId) && own.symbolsWithPosition.has(order.symbol));

type OrderSide = 'BUY' | 'SELL';

const ORDER_SIDE_THAT_CLOSES: Record<PositionSide, OrderSide> = { LONG: 'SELL', SHORT: 'BUY' };

export interface ProtectionCandidate {
  side: OrderSide;
  reduceOnly: boolean;
  closePosition: boolean;
}

export const canOnlyClosePosition = (order: ProtectionCandidate, positionSide: PositionSide): boolean =>
  (order.reduceOnly || order.closePosition) && order.side === ORDER_SIDE_THAT_CLOSES[positionSide];

export interface ProtectionPriceComparison {
  storedPrice: number;
  exchangeTriggerPrice: number;
  tickSize?: number;
}

const isUsableTickSize = (tickSize: number | undefined): tickSize is number =>
  tickSize !== undefined && Number.isFinite(tickSize) && tickSize > 0;

export const protectionPriceMatchesExchange = ({ storedPrice, exchangeTriggerPrice, tickSize }: ProtectionPriceComparison): boolean => {
  if (Math.abs(storedPrice - exchangeTriggerPrice) <= EXACT_PRICE_TOLERANCE) return true;
  if (!isUsableTickSize(tickSize)) return false;
  return Math.round(storedPrice / tickSize) === Math.round(exchangeTriggerPrice / tickSize);
};

export interface PendingEntryLookup {
  entryOrderId: string;
  regularOrders: ReadonlyArray<{ orderId: string; status: string }>;
  algoOrders: ReadonlyArray<{ algoId: string; algoStatus: string }>;
}

export interface PendingEntryOnExchange {
  source: 'regular' | 'algo';
  status: string;
}

export const findPendingEntryOnExchange = ({ entryOrderId, regularOrders, algoOrders }: PendingEntryLookup): PendingEntryOnExchange | null => {
  const regularOrder = regularOrders.find((order) => order.orderId === entryOrderId);
  if (regularOrder) return { source: 'regular', status: regularOrder.status };

  const algoOrder = algoOrders.find((order) => order.algoId === entryOrderId);
  if (algoOrder) return { source: 'algo', status: algoOrder.algoStatus };

  return null;
};
