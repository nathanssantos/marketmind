import type { FuturesOrder } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../../services/auto-trading/min-notional-filter';
import { createBinanceFuturesClient, getPosition, submitFuturesOrder } from '../../services/binance/binance-futures-client';
import { withWriteLock } from '../../services/executions/write-op-mutex';
import { positionSyncService } from '../../services/position-sync/position-sync';
import { refuseEntryPassedByAClose } from '../../services/trading/entry-behind-close';
import { orderStepsOf } from '../../services/trading/order-steps';
import { cancelOpenOrdersOfTheApp, isSymbolFlatOnExchange, readFinalExecutedQuantity } from '../../services/trading/reverse-live-position';
import { SubmitOutcomeUnreadError } from '../../services/trading/submit-outcome-recovery';
import { syncLiveWalletSnapshot } from '../../services/wallets/wallet-snapshot';
import { formatQuantityForBinance } from '../../utils/formatters';
import { conflict, internalServerError, notFound } from '../../utils/trpc-errors';
import { listTradesOfTheButton, type ReversedPosition, type LiveButtonRequest } from './button-request';

const liveReverseInFlight = new Set<string>();

const NEW_SIDE_MAY_BE_OPEN = 'The position was closed. Binance did not confirm the new one, and it may be open. Check Binance before you try again.';

interface Reverse {
  request: LiveButtonRequest;
  client: USDMClient;
  flipSide: 'BUY' | 'SELL';
  quantity: string;
}

const closeOldSide = async ({ request: { db, wallet, symbol }, client, flipSide, quantity }: Reverse): Promise<FuturesOrder> => {
  const closeOrder = await submitFuturesOrder(client, { symbol, side: flipSide, type: 'MARKET', quantity, reduceOnly: true });

  const executedQuantity = await readFinalExecutedQuantity({ client, symbol, order: closeOrder });
  if (executedQuantity === null) {
    throw internalServerError('The close could not be confirmed, so the position was not reversed.');
  }
  if (executedQuantity < parseFloat(quantity)) {
    await syncLiveWalletSnapshot({ db }, wallet, client);
    throw internalServerError(`Only ${executedQuantity} of ${quantity} was closed, so the position was not reversed.`);
  }
  return closeOrder;
};

const openNewSide = async ({ request, client, flipSide, quantity }: Reverse, closeOrderId: string): Promise<FuturesOrder> => {
  const { db, wallet, symbol, turn } = request;
  try {
    await cancelOpenOrdersOfTheApp(client, symbol);
    if (!(await isSymbolFlatOnExchange(client, symbol))) throw new Error('The symbol still has a position on the exchange');
    refuseEntryPassedByAClose({ walletId: wallet.id, symbol, turn });
    return await submitFuturesOrder(client, { symbol, side: flipSide, type: 'MARKET', quantity });
  } catch (openError) {
    const reason = serializeError(openError);
    await syncLiveWalletSnapshot({ db }, wallet, client);
    logger.error({ walletId: wallet.id, symbol, closeOrderId, error: reason }, 'Reverse: close filled but reopen failed');
    if (openError instanceof SubmitOutcomeUnreadError) throw internalServerError(NEW_SIDE_MAY_BE_OPEN, openError);
    throw internalServerError(`Position closed (orderId ${closeOrderId}) but reopen failed: ${reason}`);
  }
};

const reverseInTurn = async (request: LiveButtonRequest): Promise<ReversedPosition> => {
  const { db, wallet, symbol } = request;
  const client = createBinanceFuturesClient(wallet);
  const position = await getPosition(client, symbol);
  if (!position) throw notFound('Open position for this symbol');

  const symbolFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
  const { stepSize } = orderStepsOf(symbolFilters.get(symbol));
  const positionAmount = parseFloat(position.positionAmt);
  const newSide = positionAmount > 0 ? 'SHORT' : 'LONG';
  const quantity = formatQuantityForBinance(Math.abs(positionAmount), stepSize);
  const reverse: Reverse = { request, client, flipSide: positionAmount > 0 ? 'SELL' : 'BUY', quantity };

  const { orderId: closeOrderId } = await closeOldSide(reverse);
  const { orderId: openOrderId } = await openNewSide(reverse, closeOrderId);
  logger.info(
    { walletId: wallet.id, symbol, closeOrderId, openOrderId, newSide, quantity },
    'Position reversed: close → cancel app orders → open',
  );

  const [walletSnapshot] = await Promise.all([
    syncLiveWalletSnapshot({ db }, wallet, client),
    positionSyncService.adoptPositionOf({ wallet, symbol }),
  ]);

  return {
    success: true,
    closeOrderId,
    openOrderId,
    newSide,
    walletId: wallet.id,
    openExecutions: await listTradesOfTheButton(request),
    walletSnapshot,
  };
};

export const reverseLivePosition = async (request: LiveButtonRequest): Promise<ReversedPosition> => {
  const { wallet, symbol } = request;
  const lockKey = `${wallet.id}:${symbol}`;
  if (liveReverseInFlight.has(lockKey)) throw conflict('A reverse for this position is already in progress');

  liveReverseInFlight.add(lockKey);
  try {
    return await withWriteLock(wallet.id, symbol, () => reverseInTurn(request));
  } finally {
    liveReverseInFlight.delete(lockKey);
  }
};
