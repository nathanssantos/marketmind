import type { FuturesPosition } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { logger } from '../../logging/logger';
import { isReduceOnlyRejected } from '../../services/binance/binance-errors';
import { createBinanceFuturesClient, getPosition, submitFuturesOrder } from '../../services/binance/binance-futures-client';
import { closeAfterAShortWait } from '../../services/executions/write-op-mutex';
import { closeTradesOfGonePosition } from '../../services/position-sync/position-already-closed';
import { closeInFull, sideOf, type FuturesCloseResult } from '../../services/trading/close-in-full';
import { holdsSide, readPositionToClose, readStepSizeToClose } from '../../services/trading/position-to-close';
import { cancelOrdersAfterClose, readOrdersToCancelAfterClose } from '../../services/user-stream/orders-after-close';
import { syncLiveWalletSnapshot } from '../../services/wallets/wallet-snapshot';
import { notFound } from '../../utils/trpc-errors';
import { listTradesOfTheButton, type ClosedPosition, type LiveButtonRequest } from './button-request';

type CancelOrders = (close: { isCloseConfirmed: boolean }) => Promise<void>;

type ReadOrders = (request: LiveButtonRequest, client: USDMClient) => Promise<CancelOrders>;

const leaveTheOrders: ReadOrders = () => Promise.resolve(() => Promise.resolve());

const cancelTheOrdersOfTheSymbol: ReadOrders = async ({ wallet, symbol }, client) => {
  const symbolOrders = { apiClient: client, walletId: wallet.id, symbol };
  const ordersBeforeTheClose = await readOrdersToCancelAfterClose(symbolOrders);
  return async ({ isCloseConfirmed }) => {
    await cancelOrdersAfterClose({ ...symbolOrders, ...ordersBeforeTheClose, isCloseConfirmed });
  };
};

const closeWhatIsHeld = async (
  { wallet, symbol }: LiveButtonRequest,
  client: USDMClient,
  position: FuturesPosition,
): Promise<FuturesCloseResult | null> => {
  const stepSize = await readStepSizeToClose(symbol);
  try {
    return await closeInFull({
      wallet,
      getClient: () => client,
      symbol,
      position,
      stepSize,
      readPosition: () => getPosition(client, symbol),
      submit: (order) => submitFuturesOrder(client, {
        symbol,
        side: sideOf(position) === 'LONG' ? 'SELL' : 'BUY',
        type: 'MARKET',
        reduceOnly: true,
        ...order,
      }),
    });
  } catch (error) {
    if (!isReduceOnlyRejected(error)) throw error;
    const positionLeft = await readPositionToClose({ symbol, read: () => getPosition(client, symbol) });
    if (holdsSide(positionLeft, sideOf(position))) throw error;
    return null;
  }
};

const closeInTurn = async (request: LiveButtonRequest, readOrders: ReadOrders): Promise<ClosedPosition> => {
  const { db, wallet, symbol } = request;
  const client = createBinanceFuturesClient(wallet);
  const [position, cancelOrders] = await Promise.all([
    readPositionToClose({ symbol, read: () => getPosition(client, symbol) }),
    readOrders(request, client),
  ]);

  const closed = position && await closeWhatIsHeld(request, client, position);
  if (!closed) {
    const gone = await closeTradesOfGonePosition({ wallet, client, symbol });
    if (!gone) throw notFound('Open position for this symbol');
    await cancelOrders({ isCloseConfirmed: true });
    return {
      success: true,
      orderId: null,
      walletId: wallet.id,
      openExecutions: await listTradesOfTheButton(request),
      walletSnapshot: gone.walletSnapshot,
    };
  }

  const { outcome, orders: [firstOrder, secondOrder] } = closed;
  if (outcome === 'REST_ALREADY_GONE') await closeTradesOfGonePosition({ wallet, client, symbol });
  const { orderId, side, origQty } = secondOrder ?? firstOrder;
  if (outcome !== 'REST_STILL_OPEN') await cancelOrders({ isCloseConfirmed: outcome === 'REST_ALREADY_GONE' });

  logger.info({ walletId: wallet.id, symbol, orderId, side, quantity: origQty, outcome }, 'Futures position close finished');

  const walletSnapshot = await syncLiveWalletSnapshot({ db }, wallet, client);
  return {
    success: outcome !== 'REST_STILL_OPEN',
    orderId,
    walletId: wallet.id,
    openExecutions: await listTradesOfTheButton(request),
    walletSnapshot,
  };
};

const closeWith = (readOrders: ReadOrders) => (request: LiveButtonRequest): Promise<ClosedPosition> =>
  closeAfterAShortWait({
    walletId: request.wallet.id,
    symbol: request.symbol,
    turn: request.turn,
    run: () => closeInTurn(request, readOrders),
  });

export const closeLivePosition = closeWith(leaveTheOrders);

export const closeLivePositionAndCancelOrders = closeWith(cancelTheOrdersOfTheSymbol);
