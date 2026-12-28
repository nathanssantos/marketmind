import type { FuturesAlgoOrder } from '../binance-futures-client';
import type { USDMClient } from 'binance';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type Wallet } from '../../db/schema';
import { internalServerError } from '../../utils/trpc-errors';
import { cancelAllFuturesOrders, createBinanceFuturesClient, getOpenAlgoOrders, getOpenOrders } from '../binance-futures-client';
import { withinReadLimit } from '../bounded-exchange-call';
import { logger, serializeError } from '../logger';
import { cancelPendingEntryOrder } from '../user-stream/pending-entry-order-cancel';
import { entryAlreadyTriggered } from './cancel-live-conditional-entry';
import { cancelsNotConfirmed } from './cancels-not-confirmed';
import { settleCancelledOrder } from './settle-cancelled-order';

interface SymbolOrders {
  wallet: Wallet;
  symbol: string;
}

interface OpenOrders {
  regular: string[];
  conditional: string[];
}

type ConditionalCancel = 'CANCELLED' | 'ALREADY_TRIGGERED' | 'NOT_CANCELLED';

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

const cancelConditional = async (client: USDMClient, { wallet, symbol }: SymbolOrders, orderId: string): Promise<ConditionalCancel> =>
  (await cancelPendingEntryOrder({ apiClient: client, walletId: wallet.id, symbol, orderId, isConditional: true })).outcome;

const readWhatIsLeft = async (client: USDMClient, target: SymbolOrders): Promise<OpenOrders | null> => {
  try {
    const [regular, conditional] = await Promise.all([listRegular(client, target.symbol), listConditional(client, target)]);
    return { regular, conditional };
  } catch (error) {
    logger.warn({ walletId: target.wallet.id, symbol: target.symbol, error: serializeError(error) }, '[CancelAll] Orders left on the exchange could not be read');
    return null;
  }
};

export const cancelAllLiveOrders = async (target: SymbolOrders): Promise<string[]> => {
  const { wallet, symbol } = target;
  const client = createBinanceFuturesClient(wallet);
  const [regularRead, conditionalRead] = await Promise.allSettled([listRegular(client, symbol), listConditional(client, target)]);
  const regular = regularRead.status === 'fulfilled' ? regularRead.value : [];
  const conditional = conditionalRead.status === 'fulfilled' ? conditionalRead.value : [];

  const [isRegularCancelled, conditionalCancels] = await Promise.all([
    cancelRegular(client, symbol),
    Promise.all(conditional.map(async (orderId) => ({ orderId, outcome: await cancelConditional(client, target, orderId) }))),
  ]);
  const withOutcome = (outcome: ConditionalCancel): string[] =>
    conditionalCancels.filter((cancel) => cancel.outcome === outcome).map(({ orderId }) => orderId);
  const notConfirmed = withOutcome('NOT_CANCELLED');
  const everyCancelWorked = isRegularCancelled && notConfirmed.length === 0;
  const left = everyCancelWorked ? NOTHING_LEFT : await readWhatIsLeft(client, target);

  const cancelledRegular = left ? regular.filter((orderId) => !left.regular.includes(orderId)) : regular.filter(() => isRegularCancelled);
  const cancelledConditional = [
    ...withOutcome('CANCELLED'),
    ...(left ? notConfirmed.filter((orderId) => !left.conditional.includes(orderId)) : []),
  ];
  await Promise.all([
    ...cancelledRegular.map((orderId) => settleCancelledOrder({ wallet, symbol, orderId, isConditional: false })),
    ...cancelledConditional.map((orderId) => settleCancelledOrder({ wallet, symbol, orderId, isConditional: true })),
  ]);
  const cancelled = [...cancelledRegular, ...cancelledConditional];
  logger.info({ walletId: wallet.id, symbol, cancelled, left }, '[CancelAll] Orders of the symbol cancelled');

  if (!left) {
    const failedRegular = isRegularCancelled ? 0 : Math.max(regular.length, 1);
    throw internalServerError(cancelsNotConfirmed(failedRegular + notConfirmed.length));
  }
  const stillOpen = left.regular.length + left.conditional.length;
  if (stillOpen > 0) throw internalServerError(`Not every order was cancelled. Still open on Binance: ${stillOpen}.`);
  if (conditionalRead.status === 'rejected') throw conditionalRead.reason;
  if (withOutcome('ALREADY_TRIGGERED').length > 0) throw entryAlreadyTriggered();
  return cancelled;
};
