import type { FuturesPosition } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { TIME_MS } from '../../constants';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { readTicketOrderIds } from '../audit/ticket-orders';
import { getOpenAlgoOrders, type FuturesAlgoOrder } from '../binance/binance-futures-client';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { getBinanceTimeOffset } from '../binance/binance-time-sync';
import type { ProtectionOrderField } from '../executions/execution-manager';
import { logger } from '../../logging/logger';
import { isProtectionOrderBeingCancelled } from './old-protection-order';
import {
  canOnlyClosePosition,
  collectPendingEntryOrderIds,
  collectProtectionAlgoOrderIds,
  isPlacedByHandForLessThan,
  isSameAmount,
} from './order-sync-matching';
import { belongsToReducedPosition, type ReducedPosition } from './order-sync-reduced-positions';
import { sideOfPosition } from '../position-sync/position-sync-open-entries';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import { isEntryPlacementRunning } from '../user-stream/entry-placement';
import { hasPendingLinkWrite } from '../user-stream/protection-link-write';
import { getWebSocketService } from '../websocket';

const AGE_OF_AN_ORDER_NO_PLACEMENT_HOLDS_MS = TIME_MS.MINUTE;

const TYPE_OF_LEG = { stopLoss: 'STOP_MARKET', takeProfit: 'TAKE_PROFIT_MARKET' } as const;
const PROTECTION_FIELDS: readonly ProtectionOrderField[] = ['stopLoss', 'takeProfit'];

type PositionHeld = Pick<FuturesPosition, 'symbol' | 'positionAmt' | 'positionSide'>;

export interface LegLink {
  trade: TradeExecution;
  field: ProtectionOrderField;
  order: FuturesAlgoOrder;
}

interface LegReading {
  links: LegLink[];
  undecidedOrders: FuturesAlgoOrder[];
}

export interface EmptyLegsRequest {
  walletId: string;
  client: USDMClient;
  openAlgoOrders: readonly FuturesAlgoOrder[];
  positions: readonly PositionHeld[];
  reducedPositions: readonly ReducedPosition[];
  dryRun?: boolean;
}

export interface EmptyLegsOutcome {
  links: LegLink[];
  undecidedAlgoIds: Set<string>;
}

const undecidedOrdersReported = new Set<string>();

const hasOrderOnLeg = (trade: TradeExecution, field: ProtectionOrderField): boolean =>
  !!(trade[`${field}AlgoId`] ?? trade[`${field}OrderId`]);

const isLeftAlone = ({ createTime }: FuturesAlgoOrder): boolean =>
  Date.now() + getBinanceTimeOffset() - createTime >= AGE_OF_AN_ORDER_NO_PLACEMENT_HOLDS_MS;

const isSamePrice = (stored: string | null, onTheExchange: string | undefined): boolean =>
  parseFloat(stored ?? '') === parseFloat(onTheExchange ?? '');

const isBusy = (trade: TradeExecution): boolean => isEntryPlacementRunning(trade.id) || hasPendingLinkWrite(trade.id);

const findLikelyOwner = (order: FuturesAlgoOrder, field: ProtectionOrderField, tradesOnSide: readonly TradeExecution[]): TradeExecution | null => {
  const [onlyTrade, ...otherTrades] = tradesOnSide;
  if (order.closePosition && otherTrades.length > 0) return null;

  const tradesAtItsPrice = tradesOnSide.filter((trade) => !hasOrderOnLeg(trade, field) && isSamePrice(trade[field], order.triggerPrice));
  if (tradesAtItsPrice.length > 0) return tradesAtItsPrice.length === 1 ? tradesAtItsPrice[0] ?? null : null;

  const possibleOwners = otherTrades.length === 0 ? [onlyTrade] : tradesOnSide.filter((trade) => isSameAmount(trade.quantity, order.quantity));
  const [owner] = possibleOwners;
  if (!owner || possibleOwners.length > 1) return null;
  return hasOrderOnLeg(owner, field) || owner[field] ? null : owner;
};

const findOwner = (order: FuturesAlgoOrder, field: ProtectionOrderField, tradesOnSide: readonly TradeExecution[]): TradeExecution | null => {
  const owner = findLikelyOwner(order, field, tradesOnSide);
  return owner && !isPlacedByHandForLessThan(owner.quantity, order) ? owner : null;
};

const pickOne = (orders: readonly FuturesAlgoOrder[]): FuturesAlgoOrder | null => {
  const ordersOfTheApp = orders.filter(({ clientAlgoId }) => isFuturesClientOrderIdIssuedByTheApp(clientAlgoId));
  const candidates = ordersOfTheApp.length > 0 ? ordersOfTheApp : orders;
  return candidates.length === 1 ? candidates[0] ?? null : null;
};

const readLegOfSide = (field: ProtectionOrderField, tradesOnSide: readonly TradeExecution[], freeOrders: readonly FuturesAlgoOrder[]): LegReading => {
  const [firstTrade] = tradesOnSide;
  if (!firstTrade || tradesOnSide.every((trade) => hasOrderOnLeg(trade, field))) return { links: [], undecidedOrders: [] };

  const orders = freeOrders.filter((order) =>
    order.type === TYPE_OF_LEG[field] && order.symbol === firstTrade.symbol && !!order.triggerPrice && canOnlyClosePosition(order, firstTrade.side));
  if (tradesOnSide.some(isBusy) || !orders.every(isLeftAlone)) return { links: [], undecidedOrders: orders };

  const links = tradesOnSide.flatMap((trade): LegLink[] => {
    const order = pickOne(orders.filter((candidate) => findOwner(candidate, field, tradesOnSide)?.id === trade.id));
    return order ? [{ trade, field, order }] : [];
  });
  return { links, undecidedOrders: orders.filter((order) => !links.some((link) => link.order === order)) };
};

const groupBySide = (trades: readonly TradeExecution[]): TradeExecution[][] => {
  const groups = new Map<string, TradeExecution[]>();
  for (const trade of trades) {
    const key = `${trade.symbol}:${trade.side}`;
    groups.set(key, [...(groups.get(key) ?? []), trade]);
  }
  return [...groups.values()];
};

const writeLink = async ({ trade, field, order }: LegLink): Promise<TradeExecution | null> => {
  const isStop = field === 'stopLoss';
  const priceColumn = isStop ? tradeExecutions.stopLoss : tradeExecutions.takeProfit;
  const priceSeen = trade[field];
  const [linked] = await db
    .update(tradeExecutions)
    .set({
      ...(isStop
        ? { stopLoss: order.triggerPrice, stopLossAlgoId: order.algoId, stopLossIsAlgo: true }
        : { takeProfit: order.triggerPrice, takeProfitAlgoId: order.algoId, takeProfitIsAlgo: true }),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(tradeExecutions.id, trade.id),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.quantity, trade.quantity),
        isNull(isStop ? tradeExecutions.stopLossAlgoId : tradeExecutions.takeProfitAlgoId),
        isNull(isStop ? tradeExecutions.stopLossOrderId : tradeExecutions.takeProfitOrderId),
        priceSeen === null ? isNull(priceColumn) : eq(priceColumn, priceSeen)
      )
    )
    .returning();
  return linked ?? null;
};

const resizeToTheTrade = async ({ id, walletId, symbol, quantity }: TradeExecution, order: FuturesAlgoOrder): Promise<void> => {
  if (order.closePosition || !isFuturesClientOrderIdIssuedByTheApp(order.clientAlgoId) || isSameAmount(order.quantity, quantity)) return;
  const { binanceFuturesUserStreamService } = await import('../binance/binance-futures-user-stream');
  binanceFuturesUserStreamService.scheduleDebouncedSlTpUpdate(id, walletId, symbol);
};

export const linkOrderToEmptyLeg = async (link: LegLink): Promise<boolean> => {
  const linked = await writeLink(link);
  if (!linked) return false;

  binancePriceStreamService.invalidateExecutionCache(linked.symbol);
  getWebSocketService()?.emitPositionUpdate(linked.walletId, linked);
  await resizeToTheTrade(linked, link.order);
  return true;
};

const reportUndecided = (walletId: string, orders: readonly FuturesAlgoOrder[]): void => {
  for (const { algoId, symbol, type, side, quantity, triggerPrice } of orders) {
    const key = `${walletId}:${algoId}`;
    if (undecidedOrdersReported.has(key)) continue;
    undecidedOrdersReported.add(key);
    logger.warn({ walletId, algoId, symbol, type, side, quantity, triggerPrice }, '[OrderSync] Open order not linked as the stop or target of a trade — it was placed by hand for less than the trade, or its trade is not certain');
  }
};

export const linkOpenOrdersToEmptyLegs = async (request: EmptyLegsRequest): Promise<EmptyLegsOutcome> => {
  const { walletId, client, openAlgoOrders, positions, reducedPositions, dryRun = false } = request;
  if (!openAlgoOrders.some(({ reduceOnly, closePosition }) => reduceOnly || closePosition)) return { links: [], undecidedAlgoIds: new Set() };

  const trades = await db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), inArray(tradeExecutions.status, ['open', 'pending']), eq(tradeExecutions.marketType, 'FUTURES')));
  const ticketOrderIds = await readTicketOrderIds(walletId);

  const openTrades = trades.filter(({ status }) => status === 'open');
  const usedAlgoIds = new Set([
    ...collectProtectionAlgoOrderIds(openTrades),
    ...collectPendingEntryOrderIds(trades.filter(({ status }) => status === 'pending')),
    ...ticketOrderIds,
  ]);
  const isHeld = ({ symbol, side }: TradeExecution): boolean =>
    positions.some((position) => position.symbol === symbol && parseFloat(position.positionAmt) !== 0 && sideOfPosition(position) === side);
  const sidesToCheck = groupBySide(openTrades.filter((trade) => isHeld(trade) && !belongsToReducedPosition(trade, reducedPositions)));

  const readLegs = (orders: readonly FuturesAlgoOrder[]): LegReading => {
    const freeOrders = orders.filter(({ algoId }) => !usedAlgoIds.has(algoId) && !isProtectionOrderBeingCancelled(walletId, algoId));
    const readings = sidesToCheck.flatMap((tradesOnSide) => PROTECTION_FIELDS.map((field) => readLegOfSide(field, tradesOnSide, freeOrders)));
    return { links: readings.flatMap(({ links }) => links), undecidedOrders: readings.flatMap(({ undecidedOrders }) => undecidedOrders) };
  };

  const firstReading = readLegs(openAlgoOrders);
  reportUndecided(walletId, firstReading.undecidedOrders.filter(isLeftAlone));

  const links: LegLink[] = [];
  const undecidedAlgoIds = new Set(firstReading.undecidedOrders.map(({ algoId }) => algoId));
  for (const symbol of new Set(firstReading.links.map(({ trade }) => trade.symbol))) {
    const readAfterTheRows = readLegs(await getOpenAlgoOrders(client, symbol)).links;
    for (const { trade, field, order } of firstReading.links.filter((link) => link.trade.symbol === symbol)) {
      const confirmed = readAfterTheRows.find((link) => link.trade.id === trade.id && link.field === field && link.order.algoId === order.algoId);
      if (confirmed && (dryRun || await linkOrderToEmptyLeg(confirmed))) links.push(confirmed);
      else undecidedAlgoIds.add(order.algoId);
    }
  }
  return { links, undecidedAlgoIds };
};
