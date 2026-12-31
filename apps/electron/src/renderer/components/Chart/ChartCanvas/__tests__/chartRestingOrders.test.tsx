import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import type { ReactElement, ReactNode } from 'react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const REFUSAL = 'Too many requests.';
const OPEN_TRADE_ID = 'trade-open';
const SECOND_OPEN_TRADE_ID = 'trade-open-2';
const RESTING_TRADE_ID = 'trade-resting';
const RESTING_ENTRY_ORDER_ID = '7001';
const OTHER_RESTING_TRADE_ID = 'trade-resting-2';
const ROWLESS_LIMIT_ID = '9001';
const ROWLESS_CONDITIONAL_ID = '9002';
const LIMIT_LINE = `exchange-order-${ROWLESS_LIMIT_ID}`;
const CONDITIONAL_LINE = `exchange-algo-${ROWLESS_CONDITIONAL_ID}`;

const { toastError, account } = vi.hoisted(() => ({ toastError: vi.fn(), account: { walletType: 'live', marketType: 'FUTURES' as 'FUTURES' | 'SPOT', exchange: 'BINANCE' } }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@renderer/utils/trpc', async (importOriginal) => importOriginal<typeof import('@renderer/utils/trpc')>());
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: WALLET_ID, ...account } }) }));
vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({ useBackendAutoTrading: () => ({ watcherStatus: undefined }) }));
vi.mock('@renderer/hooks/usePollingInterval', () => ({ usePollingInterval: () => false }));
vi.mock('@renderer/hooks/useIndicatorVisibility', () => ({
  useIndicatorVisibility: () => ({ needsOrderFlowMetrics: false, needsVolumeProfile: false }),
}));
vi.mock('@renderer/hooks/socket', () => ({ useSocketEvent: () => undefined, useSymbolStreamSubscription: () => undefined }));
vi.mock('@renderer/hooks/useOrderQuantity', () => ({
  useOrderQuantity: () => ({ getQuantity: () => '0', getShareOfHolding: (held: number) => String(held / 2), isReady: account.marketType === 'FUTURES', notReadyReason: undefined }),
}));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ warning: vi.fn(), error: toastError }) }));

import { useOptimisticOrderOverrides } from '@renderer/context/OptimisticOrderOverridesContext';
import { OptimisticOrderOverridesProvider } from '@renderer/context/OptimisticOrderOverridesProvider';
import { useBackendFuturesTrading } from '@renderer/hooks/useBackendFuturesTrading';
import { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { trpc } from '@renderer/utils/trpc';
import type { BackendExecution } from '../../useOrderLinesRenderer';
import { useChartTradingActions } from '../useChartTradingActions';
import { useChartTradingData } from '../useChartTradingData';

type BackendLink = Parameters<typeof trpc.createClient>[0]['links'][number];
type Answer = (input: unknown) => Promise<unknown>;

const trade = (id: string, status: 'open' | 'pending', over: Record<string, unknown> = {}) => ({
  id, walletId: WALLET_ID, symbol: SYMBOL, side: 'LONG', status, entryPrice: '100', quantity: '1', stopLoss: '95', takeProfit: '110',
  setupType: null, marketType: 'FUTURES', openedAt: new Date(0).toISOString(), entryOrderId: null, ...over,
});

const OPEN_TRADES = [
  trade(OPEN_TRADE_ID, 'open', { stopLossAlgoId: '8001' }),
  trade(SECOND_OPEN_TRADE_ID, 'open', { stopLossAlgoId: '8002' }),
];
const RESTING_TRADES = [
  trade(RESTING_TRADE_ID, 'pending', { entryPrice: '90', entryOrderId: RESTING_ENTRY_ORDER_ID }),
  trade(OTHER_RESTING_TRADE_ID, 'pending', { entryPrice: '80', entryOrderId: '7002' }),
];
const restingLimit = (orderId: string, price: string) => ({
  id: orderId, orderId, symbol: SYMBOL, side: 'SELL', type: 'LIMIT', price, origQty: '1', executedQty: '0', time: 0, reduceOnly: true,
});

const createBackend = () => {
  const lists: Record<string, unknown> = {
    'autoTrading.getActiveExecutions': [...OPEN_TRADES, ...RESTING_TRADES],
    'futuresTrading.getOpenOrders': [restingLimit(RESTING_ENTRY_ORDER_ID, '90'), restingLimit('7002', '80'), restingLimit(ROWLESS_LIMIT_ID, '120')],
    'futuresTrading.getOpenAlgoOrders': [{
      algoId: ROWLESS_CONDITIONAL_ID, symbol: SYMBOL, side: 'BUY', type: 'STOP_MARKET', triggerPrice: '130', quantity: '1', reduceOnly: false,
    }],
    'futuresTrading.getOpenDbOrderIds': [],
  };
  return { lists, areListsHeld: false, answers: {} as Record<string, Answer>, sent: [] as Array<{ path: string; input: unknown }> };
};

type Backend = ReturnType<typeof createBackend>;

const answerOf = async (backend: Backend, type: string, path: string, input: unknown): Promise<unknown> => {
  if (type === 'mutation') {
    backend.sent.push({ path, input });
    const answer = backend.answers[path];
    if (!answer) throw new Error(`No answer for ${path}`);
    return answer(input);
  }
  if (backend.areListsHeld) return new Promise(() => undefined);
  return backend.lists[path] ?? null;
};

const linkTo = (backend: Backend): BackendLink => () => ({ op }) =>
  observable((observer) => {
    answerOf(backend, op.type, op.path, op.input).then(
      (data) => {
        observer.next({ result: { type: 'data', data } });
        observer.complete();
      },
      (error: unknown) => observer.error(TRPCClientError.from(error as Error)),
    );
  });

const manager = { markDirty: vi.fn(), getKlines: () => [] } as unknown as CanvasManager;

const useChart = (marketType: 'FUTURES' | 'SPOT' = 'FUTURES') => {
  const data = useChartTradingData({ symbol: SYMBOL, marketType });
  const actions = useChartTradingActions({
    ...data,
    symbol: SYMBOL,
    marketType,
    manager,
    backendExecutions: data.backendExecutions as unknown as BackendExecution[] | undefined,
    latestKlinesPriceRef: useRef(100),
    setOrderToClose: () => undefined,
  });
  const { cancelOrder } = useBackendTradingMutations();
  const { cancelAllOrders } = useBackendFuturesTrading(WALLET_ID, SYMBOL);
  const { pendingCancelOrderIdsRef } = useOptimisticOrderOverrides();
  return { ...data, ...actions, cancelOrder, cancelAllOrders, hiddenOrderIds: () => [...pendingCancelOrderIdsRef.current] };
};

const EVERY_LINE = [OPEN_TRADE_ID, SECOND_OPEN_TRADE_ID, RESTING_TRADE_ID, OTHER_RESTING_TRADE_ID, LIMIT_LINE, CONDITIONAL_LINE];

const openChart = async (backend: Backend, { marketType = 'FUTURES', lines = EVERY_LINE }: { marketType?: 'FUTURES' | 'SPOT'; lines?: string[] } = {}) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [linkTo(backend)] });
  const wrapper = ({ children }: { children: ReactNode }): ReactElement => (
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <OptimisticOrderOverridesProvider>{children}</OptimisticOrderOverridesProvider>
      </QueryClientProvider>
    </trpc.Provider>
  );
  const { result } = renderHook(() => useChart(marketType), { wrapper });
  const lineOf = (id: string) => result.current.allExecutions.find((execution) => execution.id === id);
  const lineIds = () => result.current.allExecutions.map(({ id }) => id).sort();
  await waitFor(() => expect(lineIds()).toEqual([...lines].sort()));
  backend.areListsHeld = true;
  return { chart: result, lineOf, lineIds };
};

describe('the resting orders of the chart', () => {
  let backend: Backend;

  beforeEach(() => {
    toastError.mockClear();
    backend = createBackend();
  });

  it('keep their trade after the stop of an open position moves', async () => {
    const { chart, lineOf, lineIds } = await openChart(backend);
    const before = lineIds();
    backend.answers['trading.updateTradeExecutionSLTP'] = async () => ({
      walletId: WALLET_ID, openExecutions: [{ ...OPEN_TRADES[0], stopLoss: '97' }, OPEN_TRADES[1]],
    });

    act(() => chart.current.handleUpdateOrder(OPEN_TRADE_ID, { stopLoss: 97 }));
    await waitFor(() => expect(chart.current.backendExecutions?.[0]?.stopLoss).toBe('97'));

    expect(lineIds()).toEqual(before);
    expect(lineOf(RESTING_TRADE_ID)).toMatchObject({ status: 'pending', entryPrice: '90', stopLoss: '95', takeProfit: '110' });
  });

  const restingTradesInTheList = (chart: { current: ReturnType<typeof useChart> }) =>
    chart.current.backendExecutions?.filter(({ status }) => status === 'pending').map(({ id }) => id);

  it('lose only the entry cancelled with the X', async () => {
    const { chart } = await openChart(backend);
    backend.answers['trading.cancelTradeExecution'] = async () => ({ walletId: WALLET_ID, openExecutions: OPEN_TRADES });

    act(() => chart.current.handleOrderCloseRequest(RESTING_TRADE_ID));

    await waitFor(() => expect(restingTradesInTheList(chart)).toEqual([OTHER_RESTING_TRADE_ID]));
  });

  it.each([
    { status: 'CANCELED', left: [OTHER_RESTING_TRADE_ID] },
    { status: 'EXECUTED', left: [RESTING_TRADE_ID, OTHER_RESTING_TRADE_ID] },
    { status: 'NOT_CONFIRMED', left: [RESTING_TRADE_ID, OTHER_RESTING_TRADE_ID] },
  ])('keep $left after a cancel by order id answers $status', async ({ status, left }) => {
    const { chart } = await openChart(backend);
    const openAfter = [{ ...OPEN_TRADES[0], quantity: '3' }];
    backend.answers['trading.cancelOrder'] = async () => ({ status, walletId: WALLET_ID, openExecutions: openAfter });

    await act(() => chart.current.cancelOrder({ walletId: WALLET_ID, symbol: SYMBOL, orderId: RESTING_ENTRY_ORDER_ID }));

    await waitFor(() => expect(chart.current.backendExecutions?.[0]?.quantity).toBe('3'));
    expect(restingTradesInTheList(chart)).toEqual(left);
  });

  it.each([
    { status: 'EXECUTED', isListedAgain: true },
    { status: 'NOT_CONFIRMED', isListedAgain: true },
    { status: 'CANCELED', isListedAgain: false },
  ])('are read again after a cancel by order id only when it was not cancelled: $status', async ({ status, isListedAgain }) => {
    const { chart } = await openChart(backend);
    const isListed = () => chart.current.exchangeOpenOrders?.some(({ orderId }) => orderId === ROWLESS_LIMIT_ID);
    const openAfter = [{ ...OPEN_TRADES[0], quantity: '3' }];
    backend.answers['trading.cancelOrder'] = async () => ({ status, walletId: WALLET_ID, openExecutions: openAfter });
    backend.areListsHeld = false;
    expect(isListed()).toBe(true);

    await act(() => chart.current.cancelOrder({ walletId: WALLET_ID, symbol: SYMBOL, orderId: ROWLESS_LIMIT_ID }));

    await waitFor(() => expect(isListed()).toBe(isListedAgain));
    await waitFor(() => expect(chart.current.hiddenOrderIds()).toEqual(isListedAgain ? [] : [ROWLESS_LIMIT_ID]));
  });

  it.each([LIMIT_LINE, CONDITIONAL_LINE])('refuse the drag of %s, which has no trade, and send nothing', async (line) => {
    const { chart, lineOf, lineIds } = await openChart(backend);
    const before = { line: lineOf(line), ids: lineIds() };

    act(() => chart.current.handleUpdateOrder(line, { entryPrice: 125 }));

    expect(toastError.mock.calls).toEqual([['trading.order.entryUpdateFailed', 'trading.order.orderWithoutTradeNotMoved']]);
    expect({ line: lineOf(line), ids: lineIds() }).toEqual(before);
    await act(async () => { await Promise.resolve(); });
    expect(backend.sent).toEqual([]);
  });

  it.each([
    { line: LIMIT_LINE, request: { orderId: ROWLESS_LIMIT_ID } },
    { line: CONDITIONAL_LINE, request: { orderId: ROWLESS_CONDITIONAL_ID, isAlgo: true } },
  ])('come back at once when the X on $line is refused', async ({ line, request }) => {
    const { chart, lineOf } = await openChart(backend);
    const before = lineOf(line);
    backend.answers['futuresTrading.cancelOrder'] = async () => { throw new Error(REFUSAL); };

    act(() => chart.current.handleOrderCloseRequest(line));
    await waitFor(() => expect(toastError.mock.calls).toEqual([['trading.order.cancelFailed', REFUSAL]]));

    expect(backend.sent).toEqual([{ path: 'futuresTrading.cancelOrder', input: { walletId: WALLET_ID, symbol: SYMBOL, ...request } }]);
    await waitFor(() => expect(lineOf(line)).toEqual(before));
  });
});

describe('the open orders of the symbol when all are cancelled', () => {
  const WHOLE_SYMBOL = { walletId: WALLET_ID, symbol: SYMBOL };
  const listedIds = (chart: { current: ReturnType<typeof useChart> }) => [
    ...(chart.current.exchangeOpenOrders ?? []).map(({ orderId }) => String(orderId)),
    ...(chart.current.exchangeAlgoOrders ?? []).map(({ algoId }) => String(algoId)),
  ];

  it('are all visible again at once when some could not be cancelled', async () => {
    const backend = createBackend();
    const { chart, lineIds } = await openChart(backend);
    const before = { lines: lineIds(), ids: listedIds(chart) };
    let refuse: () => void = () => undefined;
    backend.answers['futuresTrading.cancelAllOrders'] = () => new Promise((_resolve, reject) => { refuse = () => reject(new Error(REFUSAL)); });

    let cancelling: Promise<unknown> = Promise.resolve();
    act(() => { cancelling = chart.current.cancelAllOrders(WHOLE_SYMBOL).catch(() => undefined); });
    await waitFor(() => expect(listedIds(chart)).toEqual([]));
    await act(async () => {
      refuse();
      await cancelling;
    });

    await waitFor(() => expect({ lines: lineIds(), ids: listedIds(chart) }).toEqual(before));
    expect(chart.current.hiddenOrderIds()).toEqual([]);
  });

  it('keep only the ones that were not cancelled when the answer is a success', async () => {
    const backend = createBackend();
    const { chart, lineIds } = await openChart(backend);
    const cancelledOrderIds = [RESTING_ENTRY_ORDER_ID, '7002', ROWLESS_LIMIT_ID];
    backend.answers['futuresTrading.cancelAllOrders'] = async () => ({ success: true, cancelled: cancelledOrderIds.length, cancelledOrderIds });

    await act(() => chart.current.cancelAllOrders(WHOLE_SYMBOL));

    await waitFor(() => expect(listedIds(chart)).toEqual([ROWLESS_CONDITIONAL_ID]));
    await waitFor(() => expect(lineIds()).toContain(CONDITIONAL_LINE));
    expect(lineIds()).not.toContain(LIMIT_LINE);
  });
});

describe('the stop of a position whose cancel is answered per trade', () => {
  let backend: Backend;

  beforeEach(() => {
    toastError.mockClear();
    backend = createBackend();
  });

  const cancelBothStops = async (results: unknown[], openExecutions: unknown[]) => {
    const opened = await openChart(backend);
    backend.answers['trading.cancelIndividualProtectionOrder'] = async () => ({ results, walletId: WALLET_ID, openExecutions });
    await act(() => opened.chart.current.handleConfirmCloseOrder(`sltp:stopLoss:${OPEN_TRADE_ID},${SECOND_OPEN_TRADE_ID}`));
    return opened;
  };

  it('comes back, with the reason, only on the trade where it was refused', async () => {
    const { lineOf } = await cancelBothStops(
      [{ executionId: OPEN_TRADE_ID, success: true }, { executionId: SECOND_OPEN_TRADE_ID, success: false, error: REFUSAL }],
      [{ ...OPEN_TRADES[0], stopLoss: null }, OPEN_TRADES[1]],
    );

    expect(toastError.mock.calls).toEqual([['trading.order.cancelFailed', REFUSAL]]);
    expect(lineOf(OPEN_TRADE_ID)?.stopLoss).toBeNull();
    expect(lineOf(SECOND_OPEN_TRADE_ID)?.stopLoss).toBe('95');
  });

  it('keeps hidden only the order that was cancelled', async () => {
    const { chart } = await cancelBothStops(
      [{ executionId: OPEN_TRADE_ID, success: true }, { executionId: SECOND_OPEN_TRADE_ID, success: false, error: REFUSAL }],
      OPEN_TRADES,
    );

    expect(chart.current.hiddenOrderIds()).toEqual(['8001']);
  });

  it('hides no order when the whole request fails', async () => {
    const { chart } = await openChart(backend);
    backend.answers['trading.cancelIndividualProtectionOrder'] = async () => { throw new Error(REFUSAL); };
    await act(() => chart.current.handleConfirmCloseOrder(`sltp:stopLoss:${OPEN_TRADE_ID},${SECOND_OPEN_TRADE_ID}`));

    expect(chart.current.hiddenOrderIds()).toEqual([]);
  });

  it('says a shared reason once', async () => {
    await cancelBothStops(
      [OPEN_TRADE_ID, SECOND_OPEN_TRADE_ID].map((executionId) => ({ executionId, success: false, error: REFUSAL })),
      OPEN_TRADES,
    );

    expect(toastError.mock.calls).toEqual([['trading.order.cancelFailed', REFUSAL]]);
  });

  it('goes away without a message when every trade accepted', async () => {
    const { lineOf } = await cancelBothStops(
      [OPEN_TRADE_ID, SECOND_OPEN_TRADE_ID].map((executionId) => ({ executionId, success: true })),
      OPEN_TRADES.map((row) => ({ ...row, stopLoss: null })),
    );

    expect(toastError).not.toHaveBeenCalled();
    expect(lineOf(SECOND_OPEN_TRADE_ID)?.stopLoss).toBeNull();
  });
});

describe('the chart of a live spot wallet', () => {
  const HELD = trade(OPEN_TRADE_ID, 'open', { marketType: 'SPOT', quantity: '0.4', stopLossOrderId: '8101', takeProfitOrderId: '8102' });
  let backend: Backend;

  beforeEach(() => {
    toastError.mockClear();
    account.marketType = 'SPOT';
    backend = createBackend();
    backend.lists['autoTrading.getActiveExecutions'] = [HELD];
    backend.lists['futuresTrading.getOpenOrders'] = [restingLimit('8101', '95'), restingLimit('8102', '110'), restingLimit(ROWLESS_LIMIT_ID, '120')];
    backend.lists['futuresTrading.getOpenAlgoOrders'] = [];
  });

  afterEach(() => {
    account.marketType = 'FUTURES';
  });

  it('draws a resting sale once and never the stop and target as entries', async () => {
    const { lineOf } = await openChart(backend, { marketType: 'SPOT', lines: [OPEN_TRADE_ID, LIMIT_LINE] });

    expect(lineOf(LIMIT_LINE)).toMatchObject({ marketType: 'SPOT', side: 'SHORT', entryPrice: '120' });
  });

  it('draws no order of the spot account on a futures chart', async () => {
    await openChart(backend, { marketType: 'FUTURES', lines: [] });
  });

  it('sells a share of the coins held, even with no free balance', async () => {
    const { chart } = await openChart(backend, { marketType: 'SPOT', lines: [OPEN_TRADE_ID, LIMIT_LINE] });
    backend.answers['trading.createOrder'] = async () => ({ orderId: '1', walletId: WALLET_ID, openExecutions: [HELD] });

    await act(() => chart.current.handleShortEntry(130));

    expect(backend.sent).toMatchObject([{ path: 'trading.createOrder', input: { side: 'SELL', type: 'LIMIT', price: '130.000', quantity: '0.2', marketType: 'SPOT' } }]);
  });
});
