import type { PositionSide } from '@marketmind/types';
import type { FuturesPositionTrade, USDMClient } from 'binance';
import { and, desc, eq, isNotNull, or } from 'drizzle-orm';
import { TIME_MS } from '../../constants';
import { db } from '../../db';
import { orders, type Order } from '../../db/schema';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { isConditionalOrderType } from '../order-sync/order-sync-matching';

export const TRADES_PER_PAGE = 1000;
export const MAX_OLDER_TRADE_PAGES = 4;
const MAX_CONDITIONAL_ORDERS_ASKED = 20;
const TRADE_HISTORY_MS = 7 * TIME_MS.DAY;
const SMALLEST_KNOWN_STEP = 0.00000001;
const ORDER_STATUSES_THAT_NEVER_FILLED: ReadonlySet<string> = new Set(['CANCELED', 'EXPIRED', 'REJECTED']);

export interface AdoptedPosition {
  walletId: string;
  client: USDMClient;
  symbol: string;
  side: PositionSide;
  positionAmt: number;
  positionSide: string;
}

type WalkResult = { openingTrade: FuturesPositionTrade } | { sizeBeforeOldestTrade: number };
type HeldPosition = Pick<AdoptedPosition, 'client' | 'symbol' | 'positionAmt' | 'positionSide'>;

const signedQuantity = (trade: FuturesPositionTrade): number => {
  const quantity = parseFloat(String(trade.qty));
  return trade.side === 'BUY' ? quantity : -quantity;
};

const walkBackToZero = ({ trades, positionAmt, tolerance }: {
  trades: readonly FuturesPositionTrade[];
  positionAmt: number;
  tolerance: number;
}): WalkResult => {
  const direction = Math.sign(positionAmt);
  let size = positionAmt;
  for (const trade of [...trades].sort((first, second) => second.id - first.id)) {
    size -= signedQuantity(trade);
    if (size * direction < tolerance) return { openingTrade: trade };
  }
  return { sizeBeforeOldestTrade: size };
};

const readTradesBetween = async ({ client, symbol, oldestKnownId }: {
  client: USDMClient;
  symbol: string;
  oldestKnownId: number;
}): Promise<FuturesPositionTrade[] | null> => {
  const olderTrades: FuturesPositionTrade[] = [];
  let from: { startTime: number } | { fromId: number } = { startTime: Date.now() - TRADE_HISTORY_MS };

  for (let page = 0; page < MAX_OLDER_TRADE_PAGES; page += 1) {
    const window = from;
    const trades = await guardBinanceCall(() => client.getAccountTrades({ symbol, limit: TRADES_PER_PAGE, ...window }));
    olderTrades.push(...trades.filter((trade) => trade.id < oldestKnownId));
    const newestId = Math.max(...trades.map((trade) => trade.id));
    if (trades.some((trade) => trade.id >= oldestKnownId)) return olderTrades.length > 0 ? olderTrades : null;
    if (trades.length < TRADES_PER_PAGE) return null;
    from = { fromId: newestId + 1 };
  }

  return null;
};

const readStepTolerance = async (symbol: string): Promise<number> => {
  const filters = (await getMinNotionalFilterService().getSymbolFilters('FUTURES')).get(symbol);
  const stepSize = filters?.stepSize ?? 0;
  return (stepSize > 0 ? stepSize : SMALLEST_KNOWN_STEP) / 2;
};

const readOldestRecentTradeId = async ({ client, symbol }: HeldPosition): Promise<number | null> => {
  const trades = await guardBinanceCall(() => client.getAccountTrades({ symbol, limit: TRADES_PER_PAGE }));
  return trades.length > 0 ? Math.min(...trades.map(({ id }) => id)) : null;
};

export const findOpeningTrade = async ({ client, symbol, positionAmt, positionSide }: HeldPosition): Promise<FuturesPositionTrade | null> => {
  const tolerance = await readStepTolerance(symbol);
  const ofPosition = (trades: FuturesPositionTrade[]): FuturesPositionTrade[] =>
    trades.filter((trade) => String(trade.positionSide) === positionSide);

  const recentTrades = await guardBinanceCall(() => client.getAccountTrades({ symbol, limit: TRADES_PER_PAGE }));
  const recentWalk = walkBackToZero({ trades: ofPosition(recentTrades), positionAmt, tolerance });
  if ('openingTrade' in recentWalk) return recentWalk.openingTrade;
  if (recentTrades.length < TRADES_PER_PAGE) return null;

  const oldestKnownId = Math.min(...recentTrades.map((trade) => trade.id));
  const olderTrades = await readTradesBetween({ client, symbol, oldestKnownId });
  if (!olderTrades) return null;

  const olderWalk = walkBackToZero({ trades: ofPosition(olderTrades), positionAmt: recentWalk.sizeBeforeOldestTrade, tolerance });
  return 'openingTrade' in olderWalk ? olderWalk.openingTrade : null;
};

export type PlaceOfOrder = 'IN_THE_POSITION' | 'BEFORE_THE_POSITION' | 'NOT_KNOWN';

export const findPlaceOfOrder = async ({ orderId, executedQuantity, ...position }: HeldPosition & {
  orderId: string;
  executedQuantity: number;
}): Promise<PlaceOfOrder> => {
  const { client, symbol } = position;
  const tradesOfOrder = await guardBinanceCall(() => client.getAccountTrades({ symbol, orderId: Number(orderId), limit: TRADES_PER_PAGE }));
  const quantityRead = tradesOfOrder.reduce((total, trade) => total + parseFloat(String(trade.qty)), 0);
  if (quantityRead < executedQuantity - (await readStepTolerance(symbol))) return 'NOT_KNOWN';

  const openingTrade = await findOpeningTrade(position);
  if (openingTrade) return tradesOfOrder.some(({ id }) => id >= openingTrade.id) ? 'IN_THE_POSITION' : 'BEFORE_THE_POSITION';

  const oldestTradeRead = await readOldestRecentTradeId(position);
  return oldestTradeRead !== null && tradesOfOrder.some(({ id }) => id >= oldestTradeRead) ? 'IN_THE_POSITION' : 'NOT_KNOWN';
};

const findConditionalOrderThatPlaced = async (client: USDMClient, placedOrderId: string, candidates: Order[]): Promise<Order | null> => {
  const conditionalOrders = candidates.filter(
    (order) => isConditionalOrderType(order.type) && !ORDER_STATUSES_THAT_NEVER_FILLED.has(order.status),
  );
  for (const order of conditionalOrders.slice(0, MAX_CONDITIONAL_ORDERS_ASKED)) {
    const algoOrder = await guardBinanceCall(() => client.getAlgoOrder({ algoId: Number(order.orderId) })).catch(() => null);
    if (algoOrder && String(algoOrder.actualOrderId) === placedOrderId) return order;
  }
  return null;
};

export const findAppOrderThatOpened = async (position: AdoptedPosition): Promise<Order | null> => {
  const { walletId, client, symbol, side } = position;
  const ordersWithLevels = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.walletId, walletId),
        eq(orders.symbol, symbol),
        eq(orders.side, side === 'LONG' ? 'BUY' : 'SELL'),
        eq(orders.marketType, 'FUTURES'),
        or(isNotNull(orders.stopLossIntent), isNotNull(orders.takeProfitIntent)),
      ),
    )
    .orderBy(desc(orders.createdAt));
  const candidates = ordersWithLevels.filter((order) => !order.reduceOnly);
  if (candidates.length === 0) return null;

  try {
    const openingTrade = await findOpeningTrade(position);
    const openingOrderId = openingTrade && String(openingTrade.orderId);
    if (openingOrderId) {
      const openingOrder = candidates.find((order) => order.orderId === openingOrderId)
        ?? await findConditionalOrderThatPlaced(client, openingOrderId, candidates);
      if (openingOrder) return openingOrder;
    }
    logger.warn({ walletId, symbol, side, openingOrderId }, '[PositionSync] Adopted position was not opened by a known order of the app — no stop loss or take profit placed');
  } catch (error) {
    logger.warn({ walletId, symbol, side, error: serializeError(error) }, '[PositionSync] Order that opened the adopted position could not be read — no stop loss or take profit placed');
  }
  return null;
};
