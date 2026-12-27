import type { EmergencyStopProblem, FuturesPosition } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { guardBinanceCall } from '../binance-api-cache';
import { isOrderNotFound } from '../binance-errors';
import { cancelAllFuturesAlgoOrders, cancelAllFuturesOrders, getOpenAlgoOrders, getOpenOrders } from '../binance-futures-client';
import { logger, serializeError } from '../logger';
import { getWebSocketService } from '../websocket';
import { settleCancelledLiveEntry } from './cancelled-live-entry';

export interface ExchangeAccount {
  wallet: Wallet;
  client: USDMClient;
}

interface OpenOrder {
  symbol: string;
  orderId: string;
  isConditional: boolean;
  side: string;
  onlyCloses: boolean;
}

type EntryOrder = Pick<OpenOrder, 'symbol' | 'orderId' | 'isConditional'>;

export interface OpenOrdersRead {
  openOrders: OpenOrder[];
  failure: EmergencyStopProblem | null;
}

interface EntriesToCancel extends ExchangeAccount {
  openOrders: OpenOrder[];
  positions: FuturesPosition[] | null;
}

export const readOpenOrders = async (client: USDMClient): Promise<OpenOrdersRead> => {
  const [regular, conditional] = await Promise.allSettled([getOpenOrders(client), getOpenAlgoOrders(client)]);
  const failed = [regular, conditional].find((read) => read.status === 'rejected');
  return {
    openOrders: [
      ...(regular.status === 'fulfilled' ? regular.value : []).map(({ symbol, orderId, side, reduceOnly, closePosition }) => ({
        symbol, orderId, side, isConditional: false, onlyCloses: reduceOnly || closePosition,
      })),
      ...(conditional.status === 'fulfilled' ? conditional.value : []).map(({ symbol, algoId, side, reduceOnly, closePosition }) => ({
        symbol, orderId: algoId, side, isConditional: true, onlyCloses: !!reduceOnly || !!closePosition,
      })),
    ],
    failure: failed ? { code: 'ordersNotReadable', params: { reason: serializeError(failed.reason) } } : null,
  };
};

const readPendingEntries = async (walletId: string): Promise<EntryOrder[]> => {
  const pending = await db
    .select({ symbol: tradeExecutions.symbol, orderId: tradeExecutions.entryOrderId, orderType: orders.type })
    .from(tradeExecutions)
    .leftJoin(orders, and(eq(orders.orderId, tradeExecutions.entryOrderId), eq(orders.walletId, tradeExecutions.walletId)))
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'pending'), eq(tradeExecutions.marketType, 'FUTURES')));
  return pending.flatMap(({ symbol, orderId, orderType }) =>
    orderId ? [{ symbol, orderId, isConditional: orderType === 'STOP_MARKET' || orderType === 'TAKE_PROFIT_MARKET' }] : []);
};

const addsToPosition = ({ symbol, side, onlyCloses }: OpenOrder, positions: FuturesPosition[]): boolean => {
  if (onlyCloses) return false;
  const position = positions.find((held) => held.symbol === symbol);
  return !!position && side === (parseFloat(position.positionAmt) > 0 ? 'BUY' : 'SELL');
};

const selectEntries = async ({ wallet, openOrders, positions }: EntriesToCancel): Promise<EntryOrder[]> => {
  const pendingEntries = await readPendingEntries(wallet.id);
  const pendingIds = new Set(pendingEntries.map(({ orderId }) => orderId));
  const openTrades = await db
    .select({ symbol: tradeExecutions.symbol })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.status, 'open'), eq(tradeExecutions.marketType, 'FUTURES')));
  const symbolsInUse = new Set([...(positions ?? []), ...openTrades].map(({ symbol }) => symbol));

  const openEntries = openOrders.filter((order) =>
    pendingIds.has(order.orderId) || (positions !== null && (!symbolsInUse.has(order.symbol) || addsToPosition(order, positions))));
  const openIds = new Set(openEntries.map(({ orderId }) => orderId));
  return [...openEntries, ...pendingEntries.filter(({ orderId }) => !openIds.has(orderId))];
};

const markPendingEntryCancelled = async (walletId: string, orderId: string): Promise<void> => {
  await db
    .update(orders)
    .set({ status: 'CANCELED', updateTime: Date.now() })
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId)));
  const cancelled = await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.entryOrderId, orderId), eq(tradeExecutions.status, 'pending')))
    .returning();

  const wsService = getWebSocketService();
  if (!wsService) return;
  wsService.emitOrderCancelled(walletId, orderId);
  for (const execution of cancelled) {
    wsService.emitOrderUpdate(walletId, { id: execution.id, status: 'cancelled' });
    wsService.emitPositionUpdate(walletId, execution);
  }
};

const isPendingEntry = async (walletId: string, orderId: string): Promise<boolean> =>
  (await readPendingEntries(walletId)).some((entry) => entry.orderId === orderId);

const cancelEntry = async ({ wallet, client }: ExchangeAccount, { symbol, orderId, isConditional }: EntryOrder): Promise<EmergencyStopProblem | null> => {
  let wasStillOpen = true;
  try {
    await guardBinanceCall<unknown>(() => isConditional
      ? client.cancelAlgoOrder({ algoId: Number(orderId) })
      : client.cancelOrder({ symbol, orderId: Number(orderId) }));
  } catch (error) {
    if (!isOrderNotFound(error)) return { code: 'orderNotCancelled', params: { symbol, reason: serializeError(error) } };
    wasStillOpen = false;
  }

  if (isConditional && !wasStillOpen) {
    return await isPendingEntry(wallet.id, orderId) ? { code: 'entryOutcomeUnknown', params: { symbol } } : null;
  }

  const settlement = isConditional ? 'NO_PENDING_ENTRY' : await settleCancelledLiveEntry({ wallet, symbol, orderId });
  if (settlement === 'LEFT_TO_ORDER_SYNC') return { code: 'entryOutcomeUnknown', params: { symbol } };
  if (settlement === 'NO_PENDING_ENTRY' && wasStillOpen) await markPendingEntryCancelled(wallet.id, orderId);
  return null;
};

export const cancelEntries = async (entriesToCancel: EntriesToCancel): Promise<EmergencyStopProblem[]> => {
  const entries = await selectEntries(entriesToCancel);
  const problems = await Promise.all(entries.map((entry) =>
    cancelEntry(entriesToCancel, entry).catch((error: unknown): EmergencyStopProblem => {
      logger.error({ walletId: entriesToCancel.wallet.id, ...entry, error: serializeError(error) }, '[EmergencyStop] Entry cancelled but its result could not be stored');
      return { code: 'entryOutcomeUnknown', params: { symbol: entry.symbol } };
    })));
  return problems.filter((problem) => problem !== null);
};

export const cancelEveryOrderOf = async (client: USDMClient, symbol: string): Promise<EmergencyStopProblem[]> => {
  const cancellations = await Promise.allSettled([cancelAllFuturesOrders(client, symbol), cancelAllFuturesAlgoOrders(client, symbol)]);
  return cancellations.flatMap((cancellation): EmergencyStopProblem[] =>
    cancellation.status === 'rejected' && !isOrderNotFound(cancellation.reason)
      ? [{ code: 'orderNotCancelled', params: { symbol, reason: serializeError(cancellation.reason) } }]
      : []);
};
