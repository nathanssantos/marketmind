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
import { trpc } from '../../utils/trpc';
import type { RefreshSubject } from './useScheduledRefresh';

type OrderRow = Record<string, unknown> & { orderId?: string; id?: string };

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
    const row = raw as CachedExecution | undefined;
    if (row?.status === 'closed') {
      closePosition(closingOf(row));
      return;
    }
    if (row && walletId) patchExecutionInAllCaches(queryClient, walletId, row);
    scheduleRefresh('positions');
  }, hasWallet);

  useSocketEvent('position:closed', (closing: PositionClosedPayload) => closePosition(closing), hasWallet);

  const updateOrders = (
    merge: (orders: Parameters<typeof mergeOrderCancelled>[0]) => ReturnType<typeof mergeOrderCancelled>,
  ): void => {
    if (!walletId) return;
    utils.trading.getOrders.setData({ walletId, limit: LISTED_ORDERS }, (orders) => merge(orders) as typeof orders);
  };

  useSocketEvent('order:update', (raw) => {
    const row = raw as OrderRow | undefined;
    if (row && (row.orderId ?? row.id)) updateOrders((orders) => mergeOrderUpdate(orders, row));
    scheduleRefresh('orders', 'wallet', 'positions');
  }, hasWallet);

  useSocketEvent('order:created', (raw) => {
    const row = raw as OrderRow | undefined;
    if (row && (row.orderId ?? row.id)) updateOrders((orders) => mergeOrderCreated(orders, row));
    scheduleRefresh('orders');
  }, hasWallet);

  useSocketEvent('order:cancelled', (raw) => {
    const orderId = (raw as Pick<OrderRow, 'orderId'> | undefined)?.orderId;
    if (orderId) updateOrders((orders) => mergeOrderCancelled(orders, orderId));
    scheduleRefresh('orders', 'wallet', 'positions');
  }, hasWallet);

  useSocketEvent('wallet:update', (raw) => {
    const payload = (raw as Parameters<typeof mergeWalletBalanceUpdate>[2] | undefined) ?? {};
    const updatedWalletId = payload.walletId ?? walletId;
    if (!updatedWalletId) return;
    utils.wallet.list.setData(undefined, (wallets) => mergeWalletBalanceUpdate(wallets, updatedWalletId, payload));
    if (updatedWalletId === walletId) scheduleRefresh('wallet');
  }, true);
};
