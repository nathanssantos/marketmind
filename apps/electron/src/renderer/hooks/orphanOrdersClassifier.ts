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

export interface ExchangeOrderRow {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  price: string | number;
  origQty: string | number;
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

export const buildTrackedOrderIds = (executions: ExecutionWithOrderIds[]): Set<string> => {
  const out = new Set<string>();
  for (const e of executions) {
    if (e.entryOrderId) out.add(e.entryOrderId);
    if (e.stopLossOrderId) out.add(e.stopLossOrderId);
    if (e.stopLossAlgoId) out.add(e.stopLossAlgoId);
    if (e.takeProfitOrderId) out.add(e.takeProfitOrderId);
    if (e.takeProfitAlgoId) out.add(e.takeProfitAlgoId);
    if (e.trailingStopAlgoId) out.add(e.trailingStopAlgoId);
  }
  return out;
};

export const classifyExchangeOrders = (
  executions: ExecutionWithOrderIds[],
  exchangeOpenOrders: ExchangeOrderRow[],
  exchangeAlgoOrders: ExchangeAlgoRow[],
  dbOrderIds: string[],
): { orphanOrders: OrphanOrderEntry[]; trackedOrders: OrphanOrderEntry[] } => {
  const executionOrderIds = buildTrackedOrderIds(executions);
  const dbIdSet = new Set(dbOrderIds);
  const orphans: OrphanOrderEntry[] = [];
  const tracked: OrphanOrderEntry[] = [];

  for (const order of exchangeOpenOrders) {
    const oid = order.orderId;
    if (executionOrderIds.has(oid)) continue;
    const entry: OrphanOrderEntry = {
      id: `exchange-order-${oid}`,
      exchangeOrderId: oid,
      isAlgo: false,
      symbol: String(order.symbol),
      side: order.side,
      type: String(order.type),
      price: String(order.price),
      quantity: String(order.origQty),
      createdAt:
        order.time !== null && order.time !== undefined ? new Date(Number(order.time)) : null,
    };
    if (dbIdSet.has(oid)) tracked.push(entry);
    else orphans.push(entry);
  }

  for (const algo of exchangeAlgoOrders) {
    const aid = algo.algoId;
    if (executionOrderIds.has(aid)) continue;
    if (algo.reduceOnly) continue;
    const entry: OrphanOrderEntry = {
      id: `exchange-algo-${aid}`,
      exchangeOrderId: aid,
      isAlgo: true,
      symbol: String(algo.symbol),
      side: algo.side,
      type: String(algo.type),
      price: String(algo.triggerPrice ?? '0'),
      quantity: String(algo.quantity ?? '0'),
      createdAt:
        algo.createTime !== null && algo.createTime !== undefined
          ? new Date(Number(algo.createTime))
          : null,
    };
    if (dbIdSet.has(aid)) tracked.push(entry);
    else orphans.push(entry);
  }

  return { orphanOrders: orphans, trackedOrders: tracked };
};
