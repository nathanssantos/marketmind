import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const OTHER_SYMBOL = 'ETHUSDT';
const MARKET_PRICE = 100;
const ACTIVE_EXECUTIONS = 'autoTrading.getActiveExecutions';
const TRADE_EXECUTIONS = 'trading.getTradeExecutions';
const OPEN_ORDERS = 'futuresTrading.getOpenOrders';
const OPEN_ALGO_ORDERS = 'futuresTrading.getOpenAlgoOrders';
const OPEN_DB_ORDER_IDS = 'futuresTrading.getOpenDbOrderIds';
const MOVE_PROTECTION = 'trading.updateTradeExecutionSLTP';
const MOVE_ENTRY = 'trading.updatePendingEntry';
const CREATE_ORDER = 'trading.createOrder';
const CANCEL_ORDER = 'trading.cancelOrder';
const SYMBOL_FILTERS = 'trading.getSymbolFilters';
const TICK_SIZE = 0.1;
const LONGEST_HIDDEN_MS = 30_000;
const LONGEST_OVERRIDE_MS = 30_000;
const LONGEST_ENTRY_WITHOUT_ROW_MS = 8_000;

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/utils/trpc', async (importOriginal) => importOriginal<typeof import('@renderer/utils/trpc')>());
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: WALLET_ID } }) }));
vi.mock('@renderer/hooks/usePollingInterval', () => ({ usePollingInterval: () => false }));
vi.mock('@renderer/hooks/socket', () => ({ useSocketEvent: () => undefined, useSymbolStreamSubscription: () => undefined }));
vi.mock('@renderer/hooks/useOrderQuantity', () => ({
  useOrderQuantity: () => ({ getQuantity: () => '1', isReady: true, notReadyReason: undefined }),
}));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ warning: vi.fn(), error: toastError }) }));

import { useOptimisticOrderOverrides } from '@renderer/context/OptimisticOrderOverridesContext';
import { OptimisticOrderOverridesProvider } from '@renderer/context/OptimisticOrderOverridesProvider';
import { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { trpc } from '@renderer/utils/trpc';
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
  } as Record<string, (Row | string)[]>,
  reads: [] as string[],
  areReadsHeld: false,
  heldReads: [] as Array<() => void>,
  requests: {} as Record<string, HeldAnswer[]>,
});

type Backend = ReturnType<typeof createBackend>;

const answerOf = (backend: Backend, type: string, path: string, input: Row): Promise<unknown> => {
  if (path === SYMBOL_FILTERS) return Promise.resolve({ minNotional: 5, minQty: 0, stepSize: 0, tickSize: TICK_SIZE });
  if (type === 'mutation') {
    return new Promise((accept, refuse) => {
      backend.requests[path] = [...(backend.requests[path] ?? []), { input, accept, refuse }];
    });
  }
  backend.reads.push(path);
  const asRead = backend.lists[path]?.filter((row) => !input['symbol'] || typeof row === 'string' || row['symbol'] === input['symbol']) ?? null;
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
    backendExecutions: data.backendExecutions,
    latestKlinesPriceRef: useRef(MARKET_PRICE),
    setOrderToClose: () => undefined,
  });
  trpc.trading.getTradeExecutions.useQuery({ walletId: WALLET_ID, status: 'open', limit: 500 });
  const { createOrder, cancelOrder } = useBackendTradingMutations();
  const { hiddenOrderIds, patchesByExecution } = useOptimisticOrderOverrides();
  return { ...data, ...actions, createOrder, cancelOrder, hiddenOrderIds: () => [...hiddenOrderIds], patchesByExecution };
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
  const pendingPrices = () =>
    chart().allExecutions.filter(({ status }) => status === 'pending').map(({ entryPrice }) => Number(entryPrice)).sort((a, b) => b - a);
  return { queryClient, chart, line, pendingPrices, requestsTo };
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

describe('the target of a trade moved right after its stop', () => {
  const moveStopThenTarget = async () => {
    const row = trade('first');
    const backend = createBackend([row]);
    const charts = await openCharts(backend);
    backend.areReadsHeld = true;
    act(() => charts.chart().handleUpdateOrder('first', { stopLoss: 97 }));
    act(() => charts.chart().handleUpdateOrder('first', { takeProfit: 115 }));
    const [ofStop, ofTarget] = await charts.requestsTo(MOVE_PROTECTION, 2);
    const isBusy = () => charts.chart().orderLoadingMapRef.current.has('first');
    return { ...charts, row, ofStop: ofStop!, ofTarget: ofTarget!, isBusy };
  };

  it('stays where it was dropped, and busy, after the answer of the stop', async () => {
    const { row, line, ofStop, ofTarget, isBusy } = await moveStopThenTarget();

    ofStop.accept({ walletId: WALLET_ID, stopLoss: '97', openExecutions: [{ ...row, stopLoss: '97' }] });
    await pass();
    expect(line('first')).toMatchObject({ stopLoss: '97', takeProfit: '115' });
    expect(isBusy()).toBe(true);

    ofTarget.accept({ walletId: WALLET_ID, takeProfit: '115', openExecutions: [{ ...row, stopLoss: '97', takeProfit: '115' }] });
    await pass();
    expect(line('first')).toMatchObject({ stopLoss: '97', takeProfit: '115' });
    expect(isBusy()).toBe(false);
  });

  it('stays where it was dropped when the stop is refused', async () => {
    const { line, ofStop, isBusy } = await moveStopThenTarget();

    ofStop.refuse(new Error('Order would immediately trigger.'));
    await pass();

    expect(line('first')).toMatchObject({ stopLoss: '95', takeProfit: '115' });
    expect(isBusy()).toBe(true);
  });
});

describe('a stop being moved with two symbols on screen', () => {
  it('stays where it was dropped when the lists are read again before the answer', async () => {
    const [ofThisSymbol, ofTheOther] = [trade('btc'), trade('eth', { symbol: OTHER_SYMBOL })];
    const backend = createBackend([ofThisSymbol, ofTheOther]);
    const { queryClient, chart, line } = await openCharts(backend, [SYMBOL, OTHER_SYMBOL]);

    act(() => chart(OTHER_SYMBOL).handleUpdateOrder('eth', { stopLoss: 97 }));
    backend.lists[ACTIVE_EXECUTIONS] = [{ ...ofThisSymbol, quantity: '2' }, ofTheOther];
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(line('btc')?.quantity).toBe('2'));

    expect(line('eth', OTHER_SYMBOL)?.stopLoss).toBe('97');
  });
});

const restingOrder = (orderId: string, price: string, over: Row = {}): Row => ({
  id: orderId, orderId, symbol: SYMBOL, side: 'BUY', type: 'LIMIT', price, origQty: '1', executedQty: '0', time: 0, reduceOnly: false, ...over,
});

describe('an order that was cancelled', () => {
  const LIMIT_ID = '9001';
  const CONDITIONAL_ID = '9002';
  const CONDITIONAL_ORDER = { algoId: CONDITIONAL_ID, symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', triggerPrice: '130', quantity: '1', reduceOnly: false };

  const openWithBothOrders = async () => {
    const backend = createBackend([]);
    backend.lists[OPEN_ORDERS] = [restingOrder(LIMIT_ID, '90')];
    backend.lists[OPEN_ALGO_ORDERS] = [CONDITIONAL_ORDER];
    return { backend, ...await openCharts(backend) };
  };

  it('stays hidden from a read that began before the cancel, until a later one no longer has it', async () => {
    const { backend, queryClient, chart, line, requestsTo } = await openWithBothOrders();
    backend.areReadsHeld = true;
    void queryClient.invalidateQueries();
    await waitFor(() => expect(backend.heldReads.length).toBeGreaterThan(0));

    act(() => { void chart().cancelOrder({ walletId: WALLET_ID, symbol: SYMBOL, orderId: LIMIT_ID }); });
    const [cancel] = await requestsTo(CANCEL_ORDER, 1);
    cancel!.accept({ status: 'CANCELED', walletId: WALLET_ID, openExecutions: [] });
    await pass();
    backend.heldReads.forEach((answer) => answer());
    await pass();
    expect(chart().hiddenOrderIds()).toEqual([LIMIT_ID]);
    expect(line(`exchange-order-${LIMIT_ID}`)).toBeUndefined();

    backend.areReadsHeld = false;
    backend.lists[OPEN_ORDERS] = [];
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(chart().hiddenOrderIds()).toEqual([]));
    expect(line(`exchange-order-${LIMIT_ID}`)).toBeUndefined();
  });

  it('stays hidden while a read that began after the cancel still has it', async () => {
    const { backend, queryClient, chart } = await openWithBothOrders();

    act(() => { void chart().cancelOrder({ walletId: WALLET_ID, symbol: SYMBOL, orderId: LIMIT_ID }); });
    backend.reads.length = 0;
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(backend.reads).toEqual(expect.arrayContaining([OPEN_ORDERS, OPEN_ALGO_ORDERS])));
    await pass();

    expect(chart().hiddenOrderIds()).toEqual([LIMIT_ID]);
  });

  it.each([
    { line: `exchange-order-${LIMIT_ID}`, orderId: LIMIT_ID, left: [CONDITIONAL_ID] },
    { line: `exchange-algo-${CONDITIONAL_ID}`, orderId: CONDITIONAL_ID, left: [LIMIT_ID] },
  ])('with the X of $line leaves its list and stays hidden for at most 30 seconds', async ({ line, orderId, left }) => {
    const { backend, chart } = await openWithBothOrders();
    backend.areReadsHeld = true;

    act(() => chart().handleOrderCloseRequest(line));
    await pass();

    const listedIds = [
      ...(chart().exchangeOpenOrders ?? []).map((order) => order.orderId),
      ...(chart().exchangeAlgoOrders ?? []).map((order) => String(order.algoId)),
    ];
    expect(listedIds).toEqual(left);
    expect(chart().hiddenOrderIds()).toEqual([orderId]);

    await pass(LONGEST_HIDDEN_MS);
    expect(chart().hiddenOrderIds()).toEqual([]);
  });
});

describe('an entry after it was moved', () => {
  const RESTING = trade('resting', { status: 'pending', entryPrice: '90', entryOrderId: '7001' });

  const moveTheEntry = async () => {
    const backend = createBackend([RESTING]);
    const charts = await openCharts(backend);
    act(() => charts.chart().handleUpdateOrder('resting', { entryPrice: 91.234 }));
    const [move] = await charts.requestsTo(MOVE_ENTRY, 1);
    return { backend, move: move!, ...charts };
  };

  it.each([
    { wallet: 'live', newOrderId: '7003', oldOrderId: '7001', orderIdAfter: '7003' },
    { wallet: 'paper', newOrderId: null, oldOrderId: null, orderIdAfter: '7001' },
  ])('is at the price of the answer on a $wallet wallet, before the lists are read again', async ({ newOrderId, oldOrderId, orderIdAfter }) => {
    const { backend, chart, line, move } = await moveTheEntry();
    backend.areReadsHeld = true;

    move.accept({ success: true, oldOrderId, newOrderId, symbol: SYMBOL, newPrice: '91.2', newQty: '1' });
    await pass();

    expect(line('resting')?.entryPrice).toBe('91.2');
    expect(chart().backendExecutions?.[0]).toMatchObject({ entryPrice: '91.2', entryOrderId: orderIdAfter });
    expect(chart().patchesByExecution.size).toBe(0);
  });

  it('shows the price it filled at, before and after the answer of the move', async () => {
    const { backend, queryClient, line, move } = await moveTheEntry();
    backend.lists[ACTIVE_EXECUTIONS] = [{ ...RESTING, status: 'open', entryPrice: '90.05' }];
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(line('resting')).toMatchObject({ status: 'open', entryPrice: '90.05' }));

    backend.areReadsHeld = true;
    move.accept({ success: true, oldOrderId: '7001', newOrderId: '7003', symbol: SYMBOL, newPrice: '91.2', newQty: '1' });
    await pass();

    expect(line('resting')).toMatchObject({ status: 'open', entryPrice: '90.05' });
  });

});

describe('a stop whose move is never answered', () => {
  it('goes back to where the lists have it after 30 seconds', async () => {
    const backend = createBackend([trade('first')]);
    const { chart, line, requestsTo } = await openCharts(backend);
    act(() => chart().handleUpdateOrder('first', { stopLoss: 97 }));
    await requestsTo(MOVE_PROTECTION, 1);
    expect(line('first')?.stopLoss).toBe('97');

    await pass(LONGEST_OVERRIDE_MS);

    expect(line('first')?.stopLoss).toBe('95');
  });
});

describe('a new entry whose order the lists never show', () => {
  it('leaves the chart by itself', async () => {
    const backend = createBackend([]);
    const { chart, pendingPrices, requestsTo } = await openCharts(backend);

    act(() => { void chart().handleLongEntry(99); });
    const [create] = await requestsTo(CREATE_ORDER, 1);
    create!.accept({ orderId: '7009', status: 'NEW', walletId: WALLET_ID, openExecutions: [] });
    await pass();
    expect(pendingPrices()).toEqual([99]);

    await pass(LONGEST_ENTRY_WITHOUT_ROW_MS);

    expect(pendingPrices()).toEqual([]);
  });
});

describe('an order accepted by the exchange', () => {
  it('sent by the ticket is on the chart after the answer, with every list that holds it read again', async () => {
    const backend = createBackend([]);
    const { chart, line, requestsTo } = await openCharts(backend);

    act(() => {
      void chart().createOrder({ walletId: WALLET_ID, symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', stopPrice: '105', quantity: '1', marketType: 'FUTURES' });
    });
    const [create] = await requestsTo(CREATE_ORDER, 1);
    const entry = trade('new-entry', { status: 'pending', entryPrice: '105', entryOrderId: '7009' });
    backend.lists[ACTIVE_EXECUTIONS] = [entry];
    backend.reads.length = 0;
    create!.accept({ orderId: '7009', status: 'NEW', walletId: WALLET_ID, openExecutions: [] });

    await waitFor(() => expect(line('new-entry')).toMatchObject({ status: 'pending', entryPrice: '105' }));
    expect(backend.reads.sort()).toEqual([ACTIVE_EXECUTIONS, OPEN_ALGO_ORDERS, OPEN_DB_ORDER_IDS, OPEN_ORDERS, TRADE_EXECUTIONS].sort());
  });

  it('that only reduces a position is on the chart, although it has no trade', async () => {
    const backend = createBackend([trade('short', { side: 'SHORT' })]);
    const { chart, requestsTo } = await openCharts(backend);

    act(() => { void chart().handleLongEntry(90); });
    const [create] = await requestsTo(CREATE_ORDER, 1);
    expect(create!.input).toMatchObject({ reduceOnly: true });
    backend.lists[OPEN_ORDERS] = [restingOrder('9100', '90', { reduceOnly: true })];
    backend.lists[OPEN_DB_ORDER_IDS] = [];
    create!.accept({ orderId: '9100', status: 'NEW', walletId: WALLET_ID, openExecutions: [backend.lists[ACTIVE_EXECUTIONS]![0]] });

    await waitFor(() => expect(chart().allExecutions.map(({ id }) => id)).toEqual(['short', 'exchange-order-9100']));
  });
});

describe('a conditional order of the chart that only reduces a position', () => {
  it('stays on the chart after the answer, and can be told apart from the stop of the trade', async () => {
    const backend = createBackend([trade('short', { side: 'SHORT', stopLossAlgoId: '8001' })]);
    const { chart, requestsTo } = await openCharts(backend);

    act(() => { void chart().handleLongEntry(110); });
    const [create] = await requestsTo(CREATE_ORDER, 1);
    const algo = { symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', quantity: '1', reduceOnly: true };
    backend.lists[OPEN_ALGO_ORDERS] = [{ ...algo, algoId: '9200', triggerPrice: '110' }, { ...algo, algoId: '8001', triggerPrice: '120' }];
    backend.lists[OPEN_DB_ORDER_IDS] = ['9200'];
    create!.accept({ orderId: '9200', status: 'NEW', walletId: WALLET_ID, openExecutions: [backend.lists[ACTIVE_EXECUTIONS]![0]] });

    await waitFor(() => expect(chart().allExecutions.map(({ id }) => id)).toEqual(['short', 'exchange-algo-9200']));
  });
});

describe('a new entry before the lists have it', () => {
  it('is drawn beside an open trade of the same side at almost the same price', async () => {
    const backend = createBackend([trade('open')]);
    const { chart, pendingPrices, requestsTo } = await openCharts(backend);

    act(() => { void chart().handleLongEntry(99.5); });
    await requestsTo(CREATE_ORDER, 1);
    await pass();

    expect(pendingPrices()).toEqual([99.5]);
  });

  it('is drawn beside a resting entry that was already at the same price', async () => {
    const backend = createBackend([trade('resting', { status: 'pending', entryPrice: '99.5' })]);
    const { chart, pendingPrices, requestsTo } = await openCharts(backend);

    act(() => { void chart().handleLongEntry(99.5); });
    await requestsTo(CREATE_ORDER, 1);
    await pass();

    expect(pendingPrices()).toEqual([99.5, 99.5]);
  });

  it('is drawn for every line of a grid while the first ones are being accepted', async () => {
    const backend = createBackend([]);
    const { chart, pendingPrices, requestsTo } = await openCharts(backend);

    act(() => { void chart().handleGridConfirm([99.5, 99, 98.5], 'BUY'); });
    const [first] = await requestsTo(CREATE_ORDER, 1);
    backend.lists[ACTIVE_EXECUTIONS] = [trade('grid-1', { status: 'pending', entryPrice: '99.5', entryOrderId: '1' })];
    first!.accept({ orderId: '1', status: 'NEW', walletId: WALLET_ID, openExecutions: [] });
    await requestsTo(CREATE_ORDER, 2);
    await waitFor(() => expect(chart().allExecutions.map(({ id }) => id)).toContain('grid-1'));
    await pass();

    expect(pendingPrices()).toEqual([99.5, 99, 98.5]);
  });

  it('gives its place to the row at the price the exchange rounded to, before the answer', async () => {
    const backend = createBackend([]);
    const { queryClient, chart, line, pendingPrices, requestsTo } = await openCharts(backend);

    act(() => { void chart().handleLongEntry(99.547); });
    await requestsTo(CREATE_ORDER, 1);
    backend.lists[ACTIVE_EXECUTIONS] = [trade('new-entry', { status: 'pending', entryPrice: '99.50000000' })];
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(line('new-entry')).toBeDefined());

    expect(pendingPrices()).toEqual([99.5]);
  });

  it('leaves when the order filled at once', async () => {
    const backend = createBackend([]);
    const { chart, requestsTo } = await openCharts(backend);

    act(() => { void chart().handleLongEntry(99); });
    const [create] = await requestsTo(CREATE_ORDER, 1);
    const position = trade('position', { entryPrice: '98.7', entryOrderId: '7009' });
    backend.lists[ACTIVE_EXECUTIONS] = [position];
    create!.accept({ orderId: '7009', status: 'FILLED', walletId: WALLET_ID, openExecutions: [position] });
    await pass();

    expect(chart().allExecutions.map(({ id }) => id)).toEqual(['position']);
  });
});
