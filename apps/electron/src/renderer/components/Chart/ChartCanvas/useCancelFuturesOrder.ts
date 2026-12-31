import { findOpenOrderLists, isRowOf, removeFromOpenOrderLists, type OpenOrderRow } from '@renderer/services/openOrderLists';
import { trpc } from '@renderer/utils/trpc';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { UseChartTradingActionsProps } from './useChartTradingActions';

const OPEN_EXECUTIONS_LIMIT = 500;

const readOpenOrderLists = (queryClient: QueryClient) =>
  findOpenOrderLists(queryClient).map(({ queryKey }) => [queryKey, queryClient.getQueryData<OpenOrderRow[]>(queryKey)] as const);

const putOrderBackInOpenOrderLists = (queryClient: QueryClient, orderId: string, listsBefore: ReturnType<typeof readOpenOrderLists>): void => {
  for (const [queryKey, rowsBefore] of listsBefore) {
    const removedRow = rowsBefore?.find(isRowOf(orderId));
    if (!removedRow) continue;
    queryClient.setQueryData<OpenOrderRow[]>(queryKey, (rows = []) =>
      (rows.some(isRowOf(orderId)) ? rows : [...rows, removedRow]));
  }
};

type CancelFuturesOrder = ReturnType<typeof trpc.futuresTrading.cancelOrder.useMutation>['mutateAsync'];

export const useCancelFuturesOrder = ({
  blockOrderId,
  unblockOrderId,
}: Pick<UseChartTradingActionsProps, 'blockOrderId' | 'unblockOrderId'>): CancelFuturesOrder => {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();

  const refreshOrders = (): void => {
    void utils.futuresTrading.getOpenOrders.invalidate();
    void utils.futuresTrading.getOpenAlgoOrders.invalidate();
    void utils.futuresTrading.getOpenDbOrderIds.invalidate();
    void utils.autoTrading.getActiveExecutions.invalidate();
  };

  const { mutateAsync } = trpc.futuresTrading.cancelOrder.useMutation({
    onMutate: ({ orderId }) => {
      const listsBefore = readOpenOrderLists(queryClient);
      removeFromOpenOrderLists(queryClient, orderId);
      blockOrderId(orderId);
      return { listsBefore };
    },
    onError: (_error, { orderId }, context) => {
      unblockOrderId(orderId);
      putOrderBackInOpenOrderLists(queryClient, orderId, context?.listsBefore ?? []);
      refreshOrders();
    },
    onSuccess: (data) => {
      if (data.openExecutions) {
        const walletId = data.walletId ?? data.openExecutions[0]?.walletId ?? '';
        utils.trading.getTradeExecutions.setData({ walletId, status: 'open', limit: OPEN_EXECUTIONS_LIMIT }, data.openExecutions);
      } else {
        void utils.trading.getTradeExecutions.invalidate();
      }
      refreshOrders();
    },
  });

  return mutateAsync;
};
