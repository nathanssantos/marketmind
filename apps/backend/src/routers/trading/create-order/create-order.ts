import type { ExchangeId } from '@marketmind/types';
import { TRPCError } from '@trpc/server';
import { isPaperWallet } from '../../../services/binance/binance-client';
import { listOpenExecutions } from '../../../services/executions/open-executions';
import { withWriteLock } from '../../../services/executions/write-op-mutex';
import { placeSpotOrder } from '../../../services/spot/place-spot-order';
import { placePaperOrder, type PaperOrderResult } from '../../../services/trading/paper-order-engine';
import { isLiveBinanceSpotWallet } from '../../../services/wallets/wallet-snapshot';
import type { CreatedOrder } from './created-order';
import { prepareLiveOrder, type OrderRequest } from './live-order';
import { isConditionalFuturesOrder, placeConditionalOrder } from './place-conditional-order';
import { placeRegularOrder } from './place-regular-order';

type CreatedPaperOrder = PaperOrderResult & Pick<CreatedOrder, 'walletId' | 'openExecutions' | 'protectionErrors'>;

const createPaperOrder = async ({ db, userId, wallet, order }: OrderRequest): Promise<CreatedPaperOrder> => {
  const { walletId } = order;
  const paperOrder = await withWriteLock(walletId, order.symbol, () =>
    placePaperOrder({
      userId,
      walletId,
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      quantity: order.quantity,
      marketType: order.marketType,
      exchange: wallet.exchange as ExchangeId | null,
      price: order.price,
      stopPrice: order.stopPrice,
      reduceOnly: order.reduceOnly,
      setupId: order.setupId,
      setupType: order.setupType,
      stopLoss: order.stopLoss,
      takeProfit: order.takeProfit,
      protectionMode: order.protectionMode,
    })
  );
  return { ...paperOrder, walletId, openExecutions: await listOpenExecutions(db, { walletId, userId }) };
};

const createSpotOrder = async ({ db, userId, wallet, order }: OrderRequest): Promise<CreatedOrder> => {
  const { walletId, marketType } = order;
  const { orderId, symbol, side, type, status, price, origQty, executedQty } = await placeSpotOrder({ ...order, wallet });
  return {
    orderId,
    symbol,
    side,
    type,
    status,
    price,
    quantity: origQty,
    executedQty,
    marketType,
    walletId,
    openExecutions: await listOpenExecutions(db, { walletId, userId }),
    protectionErrors: [],
  };
};

export const createOrder = async (request: OrderRequest): Promise<CreatedOrder | CreatedPaperOrder> => {
  if (isPaperWallet(request.wallet)) return createPaperOrder(request);
  if (isLiveBinanceSpotWallet(request.wallet)) return createSpotOrder(request);

  const live = await prepareLiveOrder(request);
  return isConditionalFuturesOrder(live) ? placeConditionalOrder(live) : placeRegularOrder(live);
};

const detailsOf = (error: unknown): { code?: unknown; message?: string } =>
  typeof error === 'object' && error !== null ? error : {};

export const refusedOrderOf = (error: unknown): TRPCError => {
  if (error instanceof TRPCError) return error;
  const { code, message } = detailsOf(error);
  return new TRPCError({
    code: typeof code === 'number' && code < 0 ? 'BAD_REQUEST' : 'INTERNAL_SERVER_ERROR',
    message: message ?? 'Failed to create order',
    cause: error,
  });
};
