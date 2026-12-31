import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@renderer/utils/trpc', async (importOriginal) => importOriginal<typeof import('@renderer/utils/trpc')>());
vi.mock('@renderer/hooks/usePollingInterval', () => ({ usePollingInterval: () => false }));

import { useOptimisticOrderOverrides } from '@renderer/context/OptimisticOrderOverridesContext';
import { OptimisticOrderOverridesProvider } from '@renderer/context/OptimisticOrderOverridesProvider';
import { cancelFailureReason } from '@renderer/utils/cancelFailureReason';
import { trpc } from '@renderer/utils/trpc';
import { useBackendFuturesTrading } from '../useBackendFuturesTrading';
import { useBackendTradingMutations } from '../useBackendTradingMutations';

type BackendLink = Parameters<typeof trpc.createClient>[0]['links'][number];

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const ORDER_ID = '4000001122334455';
const EXECUTION_ID = 'exec-1';
const NEW_PRICE = 50_600;
const TRIGGERED_MESSAGE = 'This entry already triggered and can no longer be cancelled.';
const ENTRY_ORDER = { orderId: ORDER_ID, algoId: ORDER_ID, symbol: SYMBOL };
const PENDING_ENTRY = { id: EXECUTION_ID, walletId: WALLET_ID, symbol: SYMBOL, status: 'pending', entryOrderId: ORDER_ID };

const ANSWERS: Record<string, unknown> = {
  'futuresTrading.getOpenAlgoOrders': [ENTRY_ORDER],
  'futuresTrading.getOpenOrders': [],
  'futuresTrading.getPositions': [],
  'futuresTrading.getOpenDbOrderIds': [],
  'autoTrading.getActiveExecutions': [PENDING_ENTRY],
};

const alreadyTriggered = () =>
  TRPCClientError.from({ error: { message: TRIGGERED_MESSAGE, code: -32012, data: { code: 'PRECONDITION_FAILED', httpStatus: 412, refusal: 'ENTRY_ALREADY_TRIGGERED' } } });

const backendThatRefusesTheCancel: BackendLink = () => ({ op }) =>
  observable((observer) => {
    if (op.type === 'mutation') {
      observer.error(alreadyTriggered());
      return;
    }
    observer.next({ result: { type: 'data', data: ANSWERS[op.path] ?? null } });
    observer.complete();
  });

const useEntryOnTheChart = () => {
  const { data: openAlgoOrders } = trpc.futuresTrading.getOpenAlgoOrders.useQuery({ walletId: WALLET_ID, symbol: SYMBOL });
  const { data: activeExecutions } = trpc.autoTrading.getActiveExecutions.useQuery({ walletId: WALLET_ID });
  const { pendingCancelOrderIdsRef } = useOptimisticOrderOverrides();
  const trading = useBackendTradingMutations();
  const futures = useBackendFuturesTrading(WALLET_ID, SYMBOL);
  const isListed = (openAlgoOrders as unknown as Array<{ orderId: string }> | undefined)?.some(({ orderId }) => orderId === ORDER_ID) ?? false;
  return { isListed, isLoaded: !!activeExecutions, hiddenOrders: pendingCancelOrderIdsRef, trading, futures };
};

const renderEntryOnTheChart = async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [backendThatRefusesTheCancel] });
  const wrapper = ({ children }: { children: ReactNode }): ReactElement => (
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <OptimisticOrderOverridesProvider>{children}</OptimisticOrderOverridesProvider>
      </QueryClientProvider>
    </trpc.Provider>
  );
  const { result } = renderHook(useEntryOnTheChart, { wrapper });
  await waitFor(() => expect(result.current.isListed && result.current.isLoaded).toBe(true));
  return result;
};

type EntryOnTheChart = ReturnType<typeof useEntryOnTheChart>;

const refusedCalls: Record<string, (chart: EntryOnTheChart) => Promise<unknown>> = {
  'trading.cancelOrder': ({ trading }) => trading.cancelOrder({ walletId: WALLET_ID, symbol: SYMBOL, orderId: ORDER_ID }),
  'futuresTrading.cancelOrder': ({ futures }) => futures.cancelOrder({ walletId: WALLET_ID, symbol: SYMBOL, orderId: ORDER_ID }),
  'trading.cancelTradeExecution': ({ trading }) => trading.cancelExecution(EXECUTION_ID),
  'trading.updatePendingEntry': ({ trading }) => trading.updatePendingEntry({ id: EXECUTION_ID, newPrice: NEW_PRICE }),
};

describe('entry whose cancel or move was refused', () => {
  it.each(Object.keys(refusedCalls))('is listed and no longer hidden after %s is refused', async (route) => {
    const chart = await renderEntryOnTheChart();

    await act(async () => {
      await refusedCalls[route]!(chart.current).catch(() => undefined);
    });

    await waitFor(() => expect(chart.current.isListed).toBe(true));
    expect([...chart.current.hiddenOrders.current]).toEqual([]);
  });
});

describe('cancelFailureReason', () => {
  const t = ((key: string) => `translated ${key}`) as unknown as Parameters<typeof cancelFailureReason>[1];

  it('translates that the entry already triggered', () => {
    expect(cancelFailureReason(alreadyTriggered(), t)).toBe('translated trading.order.entryAlreadyTriggered');
  });

  it('keeps the message of any other error', () => {
    expect(cancelFailureReason(new Error('Unknown order sent.'), t)).toBe('Unknown order sent.');
  });

  it('has no reason when the failure is not an error', () => {
    expect(cancelFailureReason('failed', t)).toBeUndefined();
  });
});
