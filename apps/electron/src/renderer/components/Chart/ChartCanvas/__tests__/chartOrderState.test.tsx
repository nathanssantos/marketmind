import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const MARKET_PRICE = 100;
const ACTIVE_EXECUTIONS = 'autoTrading.getActiveExecutions';
const TRADE_EXECUTIONS = 'trading.getTradeExecutions';
const OPEN_ORDERS = 'futuresTrading.getOpenOrders';
const OPEN_ALGO_ORDERS = 'futuresTrading.getOpenAlgoOrders';
const OPEN_DB_ORDER_IDS = 'futuresTrading.getOpenDbOrderIds';
const MOVE_PROTECTION = 'trading.updateTradeExecutionSLTP';

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/utils/trpc', async (importOriginal) => importOriginal<typeof import('@renderer/utils/trpc')>());
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: WALLET_ID } }) }));
vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({ useBackendAutoTrading: () => ({ watcherStatus: undefined }) }));
vi.mock('@renderer/hooks/usePollingInterval', () => ({ usePollingInterval: () => false }));
vi.mock('@renderer/hooks/useIndicatorVisibility', () => ({
  useIndicatorVisibility: () => ({ needsScalpingMetrics: false, needsVolumeProfile: false }),
}));
vi.mock('@renderer/hooks/socket', () => ({ useSocketEvent: () => undefined }));
vi.mock('@renderer/hooks/useOrderQuantity', () => ({
  useOrderQuantity: () => ({ getQuantity: () => '1', isReady: true, notReadyReason: undefined }),
}));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ warning: vi.fn(), error: toastError }) }));

import { OptimisticOrderOverridesProvider, useOptimisticOrderOverrides } from '@renderer/context/OptimisticOrderOverridesContext';
import { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { trpc } from '@renderer/utils/trpc';
import type { BackendExecution } from '../../useOrderLinesRenderer';
import { useChartTradingActions } from '../useChartTradingActions';
import { useChartTradingData } from '../useChartTradingData';

type BackendLink = Parameters<typeof trpc.createClient>[0]['links'][number];
type Row = Record<string, unknown>;

const trade = (id: string, over: Row = {}): Row => ({
  id, walletId: WALLET_ID, symbol: SYMBOL, side: 'LONG', status: 'open', entryPrice: '100', quantity: '1', stopLoss: '95', takeProfit: '110',
  setupType: null, marketType: 'FUTURES', openedAt: new Date(0).toISOString(), entryOrderId: null, stopLossOrderId: null, stopLossAlgoId: null,
  takeProfitOrderId: null, takeProfitAlgoId: null, trailingStopAlgoId: null, ...over,
});

interface HeldAnswer {
  input: Row;
  accept: (data: unknown) => void;
  refuse: (error: Error) => void;
}

const createBackend = (executions: Row[]) => ({
  lists: {
    [ACTIVE_EXECUTIONS]: executions,
    [TRADE_EXECUTIONS]: executions,
    [OPEN_ORDERS]: [],
    [OPEN_ALGO_ORDERS]: [],
    [OPEN_DB_ORDER_IDS]: [],
  } as Record<string, unknown[]>,
  reads: [] as string[],
  areReadsHeld: false,
  heldReads: [] as Array<() => void>,
  requests: {} as Record<string, HeldAnswer[]>,
});

type Backend = ReturnType<typeof createBackend>;

const answerOf = (backend: Backend, type: string, path: string, input: Row): Promise<unknown> => {
  if (type === 'mutation') {
    return new Promise((accept, refuse) => {
      backend.requests[path] = [...(backend.requests[path] ?? []), { input, accept, refuse }];
    });
  }
  backend.reads.push(path);
  const asRead = backend.lists[path]?.filter((row) => !input['symbol'] || (row as Row)['symbol'] === input['symbol']) ?? null;
  if (!backend.areReadsHeld) return Promise.resolve(asRead);
  return new Promise((resolve) => { backend.heldReads.push(() => resolve(asRead)); });
};

const linkTo = (backend: Backend): BackendLink => () => ({ op }) =>
  observable((observer) => {
    answerOf(backend, op.type, op.path, op.input as Row).then(
      (data) => {
        observer.next({ result: { type: 'data', data } });
        observer.complete();
      },
      (error: unknown) => observer.error(TRPCClientError.from(error as Error)),
    );
  });

const manager = { markDirty: vi.fn(), getKlines: () => [] } as unknown as CanvasManager;

const useChart = (symbol: string) => {
  const data = useChartTradingData({ symbol, marketType: 'FUTURES' });
  const actions = useChartTradingActions({
    ...data,
    symbol,
    marketType: 'FUTURES',
    manager,
    backendExecutions: data.backendExecutions as unknown as BackendExecution[] | undefined,
    latestKlinesPriceRef: useRef(MARKET_PRICE),
    setOrderToClose: () => undefined,
  });
  const { createOrder, cancelOrder } = useBackendTradingMutations();
  const { pendingCancelOrderIdsRef } = useOptimisticOrderOverrides();
  return { ...data, ...actions, createOrder, cancelOrder, hiddenOrderIds: () => [...pendingCancelOrderIdsRef.current] };
};

type Chart = ReturnType<typeof useChart>;

const ChartOf = ({ symbol, charts }: { symbol: string; charts: Map<string, Chart> }): null => {
  const chart = useChart(symbol);
  useLayoutEffect(() => { charts.set(symbol, chart); });
  return null;
};

const pass = (ms = 50): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(ms));

const openCharts = async (backend: Backend, symbols: string[] = [SYMBOL]) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [linkTo(backend)] });
  const charts = new Map<string, Chart>();
  const page: ReactElement = (
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <OptimisticOrderOverridesProvider>
          {symbols.map((symbol) => <ChartOf key={symbol} symbol={symbol} charts={charts} />)}
        </OptimisticOrderOverridesProvider>
      </QueryClientProvider>
    </trpc.Provider>
  );
  render(page);
  const chart = (symbol = SYMBOL): Chart => charts.get(symbol)!;
  await waitFor(() => {
    for (const symbol of symbols) {
      expect(chart(symbol).backendExecutions).toBeDefined();
      expect(chart(symbol).exchangeOpenOrders).toBeDefined();
      expect(chart(symbol).exchangeAlgoOrders).toBeDefined();
    }
  });
  const line = (id: string, symbol = SYMBOL) => chart(symbol).allExecutions.find((execution) => execution.id === id);
  const requestsTo = async (path: string, count: number): Promise<HeldAnswer[]> => {
    await waitFor(() => expect(backend.requests[path]).toHaveLength(count));
    return backend.requests[path]!;
  };
  return { queryClient, chart, line, requestsTo };
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  toastError.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the lines of a stop or target after it was moved', () => {
  it('stay at the new price on both trades of a shared stop when each answer was read before the other write', async () => {
    const [first, second] = [trade('first'), trade('second')];
    const backend = createBackend([first, second]);
    const { chart, line, requestsTo } = await openCharts(backend);
    backend.areReadsHeld = true;

    act(() => {
      chart().handleUpdateOrder('first', { stopLoss: 97 });
      chart().handleUpdateOrder('second', { stopLoss: 97 });
    });
    const [ofFirst, ofSecond] = await requestsTo(MOVE_PROTECTION, 2);
    ofFirst!.accept({ walletId: WALLET_ID, stopLoss: '97', openExecutions: [{ ...first, stopLoss: '97' }, second] });
    ofSecond!.accept({ walletId: WALLET_ID, stopLoss: '97', openExecutions: [first, { ...second, stopLoss: '97' }] });
    await pass();

    expect([line('first')?.stopLoss, line('second')?.stopLoss]).toEqual(['97', '97']);
  });

  it('stay at the new prices when the answer of the stop arrives after the answer of the target', async () => {
    const row = trade('first');
    const backend = createBackend([row]);
    const { chart, line, requestsTo } = await openCharts(backend);
    backend.areReadsHeld = true;

    act(() => chart().handleUpdateOrder('first', { stopLoss: 97 }));
    act(() => chart().handleUpdateOrder('first', { takeProfit: 115 }));
    const [ofStop, ofTarget] = await requestsTo(MOVE_PROTECTION, 2);
    ofTarget!.accept({ walletId: WALLET_ID, takeProfit: '115', openExecutions: [{ ...row, stopLoss: '97', takeProfit: '115' }] });
    await pass();
    ofStop!.accept({ walletId: WALLET_ID, stopLoss: '97', openExecutions: [{ ...row, stopLoss: '97' }] });
    await pass();

    expect(line('first')).toMatchObject({ stopLoss: '97', takeProfit: '115' });
  });

  it('are at the price the exchange took on an entry that still rests', async () => {
    const backend = createBackend([trade('resting', { status: 'pending', entryPrice: '90', stopLoss: '85' })]);
    const { chart, line, requestsTo } = await openCharts(backend);
    backend.areReadsHeld = true;

    act(() => chart().handleUpdateOrder('resting', { stopLoss: 86.04 }));
    const [move] = await requestsTo(MOVE_PROTECTION, 1);
    move!.accept({ walletId: WALLET_ID, stopLoss: '86', openExecutions: [] });
    await pass();

    expect(line('resting')).toMatchObject({ status: 'pending', stopLoss: '86' });
  });
});
