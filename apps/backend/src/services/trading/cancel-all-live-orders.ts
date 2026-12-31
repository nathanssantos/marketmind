import type { TRPCError } from '@trpc/server';
import type { USDMClient } from 'binance';
import type { FuturesAlgoOrder } from '../binance/binance-futures-client';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { internalServerError } from '../../utils/trpc-errors';
import { cancelAllFuturesOrders, createBinanceFuturesClient, getOpenAlgoOrders, getOpenOrders } from '../binance/binance-futures-client';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { ORDER_LOOKUP_LIMIT_MS, withinReadLimit, withinTimeLimit } from '../binance/bounded-exchange-call';
import { logger, serializeError } from '../../logging/logger';
import { cancelPendingEntryOrder, readOutcomeOfEntryOrder } from '../user-stream/pending-entry-order-cancel';
import { closeAfterAShortWait } from '../executions/write-op-mutex';
import { entryAlreadyTriggered } from './cancel-live-conditional-entry';
import { settleCancelledOrder } from './settle-cancelled-order';

interface SymbolOrders {
  wallet: Wallet;
  symbol: string;
}

interface EndOfOrder {
  orderId: string;
  outcome: 'CANCELLED' | 'ALREADY_TRIGGERED' | 'NOT_CANCELLED';
}

interface OpenOrders {
  regular: string[];
  conditional: string[];
}

type OrderCancel = EndOfOrder['outcome'];

const STATUSES_OF_A_CANCELLED_ORDER: ReadonlySet<string> = new Set(['CANCELED', 'EXPIRED', 'REJECTED']);
const EXECUTED_IN_FULL = 'FILLED';
const BEFORE_EVERY_REQUEST = 0;
const NOTHING_LEFT: OpenOrders = { regular: [], conditional: [] };

const listProtectionOfTrades = async ({ wallet, symbol }: SymbolOrders): Promise<ReadonlySet<string>> => {
  const trades = await db
    .select({
      stopLossAlgoId: tradeExecutions.stopLossAlgoId,
      stopLossOrderId: tradeExecutions.stopLossOrderId,
      takeProfitAlgoId: tradeExecutions.takeProfitAlgoId,
      takeProfitOrderId: tradeExecutions.takeProfitOrderId,
    })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.symbol, symbol), inArray(tradeExecutions.status, ['open', 'pending'])));
  return new Set(trades.flatMap((trade) => Object.values(trade)).filter((id): id is string => id !== null));
};

const canOpenPosition = ({ reduceOnly, closePosition }: FuturesAlgoOrder): boolean => !reduceOnly && !closePosition;

const listRegular = async (client: USDMClient, symbol: string): Promise<string[]> =>
  (await withinReadLimit(getOpenOrders(client, symbol))).map(({ orderId }) => orderId);

const listConditional = async (client: USDMClient, target: SymbolOrders): Promise<string[]> => {
  const openOrders = await withinReadLimit(getOpenAlgoOrders(client, target.symbol));
  const protection = await listProtectionOfTrades(target);
  return openOrders.filter((order) => canOpenPosition(order) && !protection.has(order.algoId)).map(({ algoId }) => algoId);
};

const cancelRegular = async (client: USDMClient, symbol: string): Promise<boolean> => {
  try {
    await cancelAllFuturesOrders(client, symbol);
    return true;
  } catch {
    return false;
  }
};

const cancelConditional = async (client: USDMClient, { wallet, symbol }: SymbolOrders, orderId: string): Promise<OrderCancel> =>
  (await cancelPendingEntryOrder({ apiClient: client, walletId: wallet.id, symbol, orderId, isConditional: true })).outcome;

const readEndOfConditional = async (client: USDMClient, { wallet, symbol }: SymbolOrders, orderId: string): Promise<OrderCancel> => {
  const order = { apiClient: client, walletId: wallet.id, symbol, orderId, isConditional: true };
  return (await readOutcomeOfEntryOrder(order, null)).outcome;
};

const readEndOfRegular = async (client: USDMClient, { symbol }: SymbolOrders, orderId: string): Promise<OrderCancel> => {
  const { status } = await guardBinanceCall(() => withinTimeLimit(client.getOrder({ symbol, orderId: Number(orderId) }), ORDER_LOOKUP_LIMIT_MS));
  if (status === EXECUTED_IN_FULL) return 'ALREADY_TRIGGERED';
  return STATUSES_OF_A_CANCELLED_ORDER.has(status) ? 'CANCELLED' : 'NOT_CANCELLED';
};

const readEnds = (target: SymbolOrders, orderIds: string[], readEnd: (orderId: string) => Promise<OrderCancel>): Promise<EndOfOrder[]> =>
  Promise.all(orderIds.map(async (orderId) => {
    try {
      return { orderId, outcome: await readEnd(orderId) };
    } catch (error) {
      logger.warn({ walletId: target.wallet.id, symbol: target.symbol, orderId, error: serializeError(error) }, '[CancelAll] End of an order that is no longer open could not be read');
      return { orderId, outcome: 'NOT_CANCELLED' };
    }
  }));

const idsWith = (ends: EndOfOrder[], outcome: OrderCancel): string[] =>
  ends.filter((end) => end.outcome === outcome).map(({ orderId }) => orderId);

const readWhatIsLeft = async (client: USDMClient, target: SymbolOrders): Promise<OpenOrders | null> => {
  try {
    const [regular, conditional] = await Promise.all([listRegular(client, target.symbol), listConditional(client, target)]);
    return { regular, conditional };
  } catch (error) {
    logger.warn({ walletId: target.wallet.id, symbol: target.symbol, error: serializeError(error) }, '[CancelAll] Orders left on the exchange could not be read');
    return null;
  }
};

export const cancelsNotConfirmed = (count: number): TRPCError =>
  internalServerError(`Not every cancel was confirmed. Orders that may still be open on Binance: ${count}.`);

const cancelEveryOrder = async (target: SymbolOrders): Promise<string[]> => {
  const { wallet, symbol } = target;
  const client = createBinanceFuturesClient(wallet);
  const [regularRead, conditionalRead] = await Promise.allSettled([listRegular(client, symbol), listConditional(client, target)]);
  const regular = regularRead.status === 'fulfilled' ? regularRead.value : [];
  const conditional = conditionalRead.status === 'fulfilled' ? conditionalRead.value : [];

  const [isRegularCancelled, conditionalCancels] = await Promise.all([
    cancelRegular(client, symbol),
    Promise.all(conditional.map(async (orderId): Promise<EndOfOrder> => ({ orderId, outcome: await cancelConditional(client, target, orderId) }))),
  ]);
  const notConfirmed = idsWith(conditionalCancels, 'NOT_CANCELLED');
  const everyCancelWorked = isRegularCancelled && notConfirmed.length === 0;
  const left = everyCancelWorked ? NOTHING_LEFT : await readWhatIsLeft(client, target);

  const regularGone = isRegularCancelled || !left ? [] : regular.filter((orderId) => !left.regular.includes(orderId));
  const conditionalGone = left ? notConfirmed.filter((orderId) => !left.conditional.includes(orderId)) : [];
  const [regularEnds, conditionalEnds] = await Promise.all([
    readEnds(target, regularGone, (orderId) => readEndOfRegular(client, target, orderId)),
    readEnds(target, conditionalGone, (orderId) => readEndOfConditional(client, target, orderId)),
  ]);

  const cancelledRegular = isRegularCancelled ? regular : idsWith(regularEnds, 'CANCELLED');
  const cancelledConditional = [...idsWith(conditionalCancels, 'CANCELLED'), ...idsWith(conditionalEnds, 'CANCELLED')];
  await Promise.all([
    ...cancelledRegular.map((orderId) => settleCancelledOrder({ wallet, symbol, orderId, isConditional: false })),
    ...cancelledConditional.map((orderId) => settleCancelledOrder({ wallet, symbol, orderId, isConditional: true })),
  ]);
  const cancelled = [...cancelledRegular, ...cancelledConditional];
  logger.info({ walletId: wallet.id, symbol, cancelled, left }, '[CancelAll] Orders of the symbol cancelled');

  if (!left) {
    const failedRegular = isRegularCancelled ? 0 : Math.max(regular.length, 1);
    throw cancelsNotConfirmed(failedRegular + notConfirmed.length);
  }
  const everyEnd = [...regularEnds, ...conditionalEnds];
  const stillOpen = left.regular.length + left.conditional.length;
  const endsNotRead = idsWith(everyEnd, 'NOT_CANCELLED').length;
  if (endsNotRead > 0) throw cancelsNotConfirmed(stillOpen + endsNotRead);
  if (stillOpen > 0) throw internalServerError(`Not every order was cancelled. Still open on Binance: ${stillOpen}.`);
  if (conditionalRead.status === 'rejected') throw conditionalRead.reason;
  if (idsWith([...conditionalCancels, ...everyEnd], 'ALREADY_TRIGGERED').length > 0) throw entryAlreadyTriggered();
  return cancelled;
};

export const cancelAllLiveOrders = (target: SymbolOrders): Promise<string[]> =>
  closeAfterAShortWait({
    walletId: target.wallet.id,
    symbol: target.symbol,
    turn: BEFORE_EVERY_REQUEST,
    run: () => cancelEveryOrder(target),
  });
