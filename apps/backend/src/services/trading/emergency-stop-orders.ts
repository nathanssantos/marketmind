import type { EmergencyStopProblem, FuturesPosition } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { isOrderNotFound } from '../binance/binance-errors';
import { cancelAllFuturesAlgoOrders, cancelAllFuturesOrders, getOpenAlgoOrders, getOpenOrders } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import { settleCancelledLiveEntry } from './cancelled-live-entry';
import { continueWhenRecordsFail } from './emergency-stop-records';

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

export const readSymbolsWithOpenTrades = async (walletId: string): Promise<string[]> => {
  const trades = await db
    .select({ symbol: tradeExecutions.symbol })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open'), eq(tradeExecutions.marketType, 'FUTURES')));
  return trades.map(({ symbol }) => symbol);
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
  const [pendingRows, openTradeRows] = await Promise.all([
    continueWhenRecordsFail({ walletId: wallet.id, step: 'read the pending entries', run: () => readPendingEntries(wallet.id) }),
    continueWhenRecordsFail({ walletId: wallet.id, step: 'read the open trades', run: () => readSymbolsWithOpenTrades(wallet.id) }),
  ]);
  const pendingEntries = pendingRows ?? [];
  const pendingIds = new Set(pendingEntries.map(({ orderId }) => orderId));
  const symbolsInUse = new Set([...(positions ?? []).map(({ symbol }) => symbol), ...(openTradeRows ?? [])]);

  const openEntries = openOrders.filter((order) =>
    pendingIds.has(order.orderId) || (positions !== null && (!symbolsInUse.has(order.symbol) || addsToPosition(order, positions))));
  const openIds = new Set(openEntries.map(({ orderId }) => orderId));
  return [...openEntries, ...pendingEntries.filter(({ orderId }) => !openIds.has(orderId))];
};

const markPendingEntryCancelled = async (walletId: string, orderId: string, signal: AbortSignal): Promise<void> => {
  await db
    .update(orders)
    .set({ status: 'CANCELED', updateTime: Date.now() })
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId)));
  signal.throwIfAborted();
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
    const isPending = await continueWhenRecordsFail({ walletId: wallet.id, step: 'look for a pending entry', run: () => isPendingEntry(wallet.id, orderId) });
    return isPending === false ? null : { code: 'entryOutcomeUnknown', params: { symbol } };
  }

  const settlement = isConditional ? 'NO_PENDING_ENTRY' : await continueWhenRecordsFail({
    walletId: wallet.id,
    step: 'open what a cancelled entry executed',
    run: (signal) => settleCancelledLiveEntry({ wallet, symbol, orderId, signal }),
  });
  if (settlement === null || settlement === 'LEFT_TO_ORDER_SYNC') return { code: 'entryOutcomeUnknown', params: { symbol } };
  if (settlement === 'NO_PENDING_ENTRY' && wasStillOpen) {
    await continueWhenRecordsFail({ walletId: wallet.id, step: 'mark a cancelled entry', run: (signal) => markPendingEntryCancelled(wallet.id, orderId, signal) });
  }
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
