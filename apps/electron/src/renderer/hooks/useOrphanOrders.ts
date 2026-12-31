import { useMemo } from 'react';
import type { RouterOutputs } from '../services/trpc';
import { trpc } from '../utils/trpc';
import { classifyExchangeOrders, type ExecutionWithOrderIds, type OrphanOrderEntry } from './orphanOrdersClassifier';
import { usePollingInterval } from './usePollingInterval';

const ORPHAN_POLLING_MS = 10_000;

export interface OrphanOrders {
  orphanOrders: OrphanOrderEntry[];
  trackedOrders: OrphanOrderEntry[];
  exchangeOpenOrders: RouterOutputs['futuresTrading']['getOpenOrders'] | undefined;
  exchangeAlgoOrders: RouterOutputs['futuresTrading']['getOpenAlgoOrders'] | undefined;
}

export const useOrphanOrders = (
  walletId: string,
  backendExecutions: ExecutionWithOrderIds[],
  symbol?: string,
): OrphanOrders => {
  const readOptions = {
    enabled: !!walletId,
    refetchInterval: usePollingInterval(ORPHAN_POLLING_MS, { wsBacked: true }),
    staleTime: ORPHAN_POLLING_MS,
  };
  const listInput = symbol ? { walletId, symbol } : { walletId };

  const { data: exchangeOpenOrders } = trpc.futuresTrading.getOpenOrders.useQuery(listInput, readOptions);
  const { data: exchangeAlgoOrders } = trpc.futuresTrading.getOpenAlgoOrders.useQuery(listInput, readOptions);
  const { data: dbOrderIds } = trpc.futuresTrading.getOpenDbOrderIds.useQuery({ walletId }, readOptions);

  const { orphanOrders, trackedOrders } = useMemo(
    () => classifyExchangeOrders(backendExecutions, exchangeOpenOrders ?? [], exchangeAlgoOrders ?? [], dbOrderIds ?? []),
    [backendExecutions, exchangeOpenOrders, exchangeAlgoOrders, dbOrderIds],
  );

  return { orphanOrders, trackedOrders, exchangeOpenOrders, exchangeAlgoOrders };
};
