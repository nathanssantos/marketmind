import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const ENTRY_ID = 'trade-resting';
const ORDER_ID = '9001';
const LONGER_THAN_ANY_POLL_MS = 60_000;

const { socketHandlers } = vi.hoisted(() => ({ socketHandlers: new Map<string, Set<(payload: unknown) => void>>() }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/utils/trpc', async (importOriginal) => importOriginal<typeof import('@renderer/utils/trpc')>());
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: WALLET_ID } }) }));
vi.mock('@renderer/hooks/useIndicatorVisibility', () => ({
  useIndicatorVisibility: () => ({ needsOrderFlowMetrics: false, needsVolumeProfile: false }),
}));
vi.mock('@renderer/services/socketBus', () => ({
  socketBus: {
    on: (event: string, handler: (payload: unknown) => void) => {
      const handlers = socketHandlers.get(event) ?? new Set();
      socketHandlers.set(event, handlers.add(handler));
      return () => handlers.delete(handler);
    },
    emit: vi.fn(),
    subscribeRoom: () => () => undefined,
    getSocket: () => null,
  },
}));

import { OptimisticOrderOverridesProvider } from '@renderer/context/OptimisticOrderOverridesProvider';
import { RealtimeTradingSyncProvider } from '@renderer/context/RealtimeTradingSyncContext';
import { useConnectionStore } from '@renderer/store/connectionStore';
import { trpc } from '@renderer/utils/trpc';
import { useChartTradingData } from '../useChartTradingData';

const RESTING_ENTRY = {
  id: ENTRY_ID, walletId: WALLET_ID, symbol: SYMBOL, side: 'LONG', status: 'pending', entryPrice: '90', quantity: '1', stopLoss: '85', takeProfit: '110',
  setupType: null, marketType: 'FUTURES', openedAt: new Date(0).toISOString(), entryOrderId: ORDER_ID,
};
const ORDER = { id: ORDER_ID, orderId: ORDER_ID, symbol: SYMBOL, side: 'BUY', type: 'LIMIT', status: 'NEW', price: '90', origQty: '1', executedQty: '0', time: 0, reduceOnly: false };

describe('an entry found on the exchange after its answer was lost, with the socket up', () => {
  let lists: Record<string, unknown[]>;
  let areListsHeld: boolean;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    useConnectionStore.setState({ wsConnected: true });
    lists = {};
    areListsHeld = false;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    queryClient.clear();
    useConnectionStore.setState({ wsConnected: false });
    socketHandlers.clear();
    vi.useRealTimers();
  });

  const openChart = () => {
    const client = trpc.createClient({
      links: [() => ({ op }) => observable((observer) => {
        if (areListsHeld) return;
        observer.next({ result: { type: 'data', data: lists[op.path] ?? [] } });
        observer.complete();
      })],
    });
    const wrapper = ({ children }: { children: ReactNode }): ReactElement => (
      <trpc.Provider client={client} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <RealtimeTradingSyncProvider walletId={WALLET_ID}>
            <OptimisticOrderOverridesProvider>{children}</OptimisticOrderOverridesProvider>
          </RealtimeTradingSyncProvider>
        </QueryClientProvider>
      </trpc.Provider>
    );
    return renderHook(() => useChartTradingData({ symbol: SYMBOL, marketType: 'FUTURES' }), { wrapper }).result;
  };

  const receive = (event: string, payload: unknown): void => {
    act(() => {
      for (const handler of socketHandlers.get(event) ?? []) handler(payload);
    });
  };

  it('has no line until the backend announces it, and one line right after', async () => {
    const chart = openChart();
    await waitFor(() => expect(chart.current.exchangeOpenOrders).toEqual([]));
    lists = { 'autoTrading.getActiveExecutions': [RESTING_ENTRY], 'futuresTrading.getOpenOrders': [ORDER] };
    await act(() => vi.advanceTimersByTimeAsync(LONGER_THAN_ANY_POLL_MS));
    expect(chart.current.allExecutions).toEqual([]);

    receive('order:created', ORDER);
    receive('position:update', RESTING_ENTRY);

    await waitFor(() => expect(chart.current.allExecutions).toMatchObject([{ id: ENTRY_ID, status: 'pending', stopLoss: '85' }]));
    expect(chart.current.exchangeOpenOrders).toMatchObject([{ orderId: ORDER_ID }]);
  });

  it('is on the chart with its event, before any list is read again', async () => {
    const chart = openChart();
    await waitFor(() => expect(chart.current.backendExecutions).toEqual([]));
    areListsHeld = true;

    receive('position:update', {
      ...RESTING_ENTRY, stopLossOrderId: null, stopLossAlgoId: null, takeProfitOrderId: null, takeProfitAlgoId: null, trailingStopAlgoId: null,
    });

    await waitFor(() => expect(chart.current.allExecutions).toMatchObject([{ id: ENTRY_ID, status: 'pending', entryPrice: '90' }]));
  });

  it('shows an order that only reduces after its order event alone', async () => {
    const chart = openChart();
    await waitFor(() => expect(chart.current.exchangeOpenOrders).toEqual([]));
    lists = { 'futuresTrading.getOpenOrders': [{ ...ORDER, reduceOnly: true }] };

    receive('order:created', ORDER);

    await waitFor(() => expect(chart.current.allExecutions).toMatchObject([{ id: `exchange-order-${ORDER_ID}` }]));
  });
});
