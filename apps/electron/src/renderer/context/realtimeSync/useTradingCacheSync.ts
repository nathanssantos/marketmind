import type { PositionClosedPayload } from '@marketmind/types';
import { useQueryClient } from '@tanstack/react-query';
import { useSocketEvent } from '../../hooks/socket';
import { markExecutionClosedInAllCaches, patchExecutionInAllCaches, type CachedExecution } from '../../services/executionCacheSync';
import {
  mergeOrderCancelled,
  mergeOrderCreated,
  mergeOrderUpdate,
  mergeWalletBalanceUpdate,
} from '../../services/socketCacheMerge';
import { removeNoticesOfPosition } from '../../utils/positionNotice';
import type { RouterOutputs } from '../../services/trpc';
import { trpc } from '../../utils/trpc';
import type { RefreshSubject } from './useScheduledRefresh';

type OrderRow = RouterOutputs['trading']['getOrders'][number];

const LISTED_ORDERS = 100;

const toNumber = (amount: string | null | undefined): number | undefined => (amount ? parseFloat(amount) : undefined);

const closingOf = ({ id, pnl, pnlPercent, exitReason, exitPrice: exitAmount }: CachedExecution): Parameters<typeof markExecutionClosedInAllCaches>[2] => {
  const exitPrice = toNumber(exitAmount);
  return {
    positionId: id,
    pnl: toNumber(pnl) ?? 0,
    pnlPercent: toNumber(pnlPercent) ?? 0,
    ...(exitReason ? { exitReason } : {}),
    ...(exitPrice !== undefined ? { exitPrice } : {}),
  };
};

export const useTradingCacheSync = (
  walletId: string | undefined,
  scheduleRefresh: (...subjects: RefreshSubject[]) => void,
): void => {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const hasWallet = !!walletId;

  const closePosition = (closing: Parameters<typeof markExecutionClosedInAllCaches>[2]): void => {
    if (walletId) markExecutionClosedInAllCaches(queryClient, walletId, closing);
    removeNoticesOfPosition(closing.positionId);
    scheduleRefresh('positions', 'wallet', 'setupStats', 'equityCurve');
  };

  useSocketEvent('position:update', (raw) => {
    const row = raw as CachedExecution;
    if (row.status === 'closed') {
      closePosition(closingOf(row));
      return;
    }
    if (walletId) patchExecutionInAllCaches(queryClient, walletId, row);
    scheduleRefresh('positions');
  }, hasWallet);

  useSocketEvent('position:closed', (closing: PositionClosedPayload) => closePosition(closing), hasWallet);

  const updateOrders = (merge: (orders: OrderRow[] | undefined) => OrderRow[] | undefined): void => {
    if (walletId) utils.trading.getOrders.setData({ walletId, limit: LISTED_ORDERS }, merge);
  };

  useSocketEvent('order:update', (update) => {
    if ('orderId' in update) updateOrders((orders) => mergeOrderUpdate(orders, update as Partial<OrderRow> & Pick<OrderRow, 'orderId'>));
    scheduleRefresh('orders', 'wallet', 'positions');
  }, hasWallet);

  useSocketEvent('order:created', (created) => {
    updateOrders((orders) => mergeOrderCreated(orders, created as OrderRow));
    scheduleRefresh('orders');
  }, hasWallet);

  useSocketEvent('order:cancelled', ({ orderId }) => {
    updateOrders((orders) => mergeOrderCancelled(orders, orderId));
    scheduleRefresh('orders', 'wallet', 'positions');
  }, hasWallet);

  useSocketEvent('wallet:update', (update) => {
    utils.wallet.list.setData(undefined, (wallets) => mergeWalletBalanceUpdate(wallets, update));
    if (update.walletId === walletId) scheduleRefresh('wallet', 'equityCurve');
  }, true);
};
