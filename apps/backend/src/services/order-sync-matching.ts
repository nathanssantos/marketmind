const EXACT_PRICE_TOLERANCE = 0.00001;

export interface PendingEntryReference {
  entryOrderId: string | null;
}

export const collectPendingEntryOrderIds = (pendingExecutions: ReadonlyArray<PendingEntryReference>): Set<string> =>
  new Set(pendingExecutions.flatMap((execution) => (execution.entryOrderId ? [execution.entryOrderId] : [])));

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
