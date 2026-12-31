import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import type { ReactElement, ReactNode } from 'react';
import { useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { formatChartPrice } from '@renderer/utils/formatters';

const WALLET_ID = 'wallet-1';
const SYMBOL = 'BTCUSDT';
const EXECUTION_ID = 'exec-1';
const ENTRY_PRICE = 100;
const STOP_LOSS = 95;
const TAKE_PROFIT = 110;
const DRAGGED_STOP_LOSS = 97;
const DRAGGED_TAKE_PROFIT = 115;
const TARGET_REJECTION = 'Target would immediately trigger.';
const EXCHANGE_REJECTION = 'Order would immediately trigger.';
const ACTIVE_EXECUTIONS = 'autoTrading.getActiveExecutions';
const TRADE_EXECUTIONS = 'trading.getTradeExecutions';
const OPEN_ALGO_ORDERS = 'futuresTrading.getOpenAlgoOrders';
const OPEN_ORDERS = 'futuresTrading.getOpenOrders';
const SL_TP_UPDATE = 'trading.updateTradeExecutionSLTP';
const TRAILING_UPDATE = 'trading.updateSymbolTrailingConfig';
const PRICE_REFUSAL = 'The trailing activation price must be positive with up to 8 decimals, received "1e-9"';
const PATHS_ANSWERED_WITH_A_LIST = new Set([OPEN_ORDERS, OPEN_ALGO_ORDERS, 'futuresTrading.getOpenDbOrderIds']);

vi.unmock('react-i18next');

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock('@renderer/utils/trpc', async (importOriginal) => importOriginal<typeof import('@renderer/utils/trpc')>());
vi.mock('@renderer/utils/canvas/priceTagUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/utils/canvas/priceTagUtils')>();
  return { ...actual, drawPriceTag: vi.fn(() => ({ width: 64, height: 18 })) };
});
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: WALLET_ID } }) }));
vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({ useBackendAutoTrading: () => ({ watcherStatus: undefined }) }));
vi.mock('@renderer/hooks/usePollingInterval', () => ({ usePollingInterval: () => false }));
vi.mock('@renderer/hooks/useIndicatorVisibility', () => ({
  useIndicatorVisibility: () => ({ needsOrderFlowMetrics: false, needsVolumeProfile: false }),
}));
vi.mock('@renderer/hooks/socket', () => ({ useSocketEvent: () => undefined, useSymbolStreamSubscription: () => undefined }));
vi.mock('@renderer/hooks/useOrderQuantity', () => ({
  useOrderQuantity: () => ({ getQuantity: () => '0', isReady: true, notReadyReason: undefined }),
}));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ warning: vi.fn(), error: toastError }) }));

import '@renderer/i18n';
import i18n from 'i18next';
import { OptimisticOrderOverridesProvider } from '@renderer/context/OptimisticOrderOverridesContext';
import { drawPriceTag } from '@renderer/utils/canvas/priceTagUtils';
import { trpc } from '@renderer/utils/trpc';
import type { BackendExecution } from '../../orderLineTypes';
import { useOrderLinesRenderer } from '../../useOrderLinesRenderer';
import { useChartTradingActions } from '../useChartTradingActions';
import { useChartTradingData } from '../useChartTradingData';

type BackendLink = Parameters<typeof trpc.createClient>[0]['links'][number];

interface StoredExecution {
  id: string;
  walletId: string;
  symbol: string;
  side: 'LONG';
  entryPrice: string;
  quantity: string;
  stopLoss: string;
  takeProfit: string;
  status: 'open';
  setupType: null;
  marketType: 'FUTURES';
  openedAt: string;
}

interface SlTpUpdateRequest {
  id: string;
  stopLoss?: number;
  takeProfit?: number;
}

interface FakeBackend {
  row: StoredExecution;
  timesAnswered: Map<string, number>;
  holdTheLists: boolean;
  slowReads: Array<() => void> | null;
  answerSlTpUpdate: ReturnType<typeof vi.fn<(request: SlTpUpdateRequest) => Promise<unknown>>>;
}

const createFakeBackend = (): FakeBackend => ({
  row: {
    id: EXECUTION_ID,
    walletId: WALLET_ID,
    symbol: SYMBOL,
    side: 'LONG',
    entryPrice: String(ENTRY_PRICE),
    quantity: '1',
    stopLoss: String(STOP_LOSS),
    takeProfit: String(TAKE_PROFIT),
    status: 'open',
    setupType: null,
    marketType: 'FUTURES',
    openedAt: new Date(0).toISOString(),
  },
  timesAnswered: new Map(),
  holdTheLists: false,
  slowReads: null,
  answerSlTpUpdate: vi.fn<(request: SlTpUpdateRequest) => Promise<unknown>>(),
});

const answerOf = async (backend: FakeBackend, path: string, input: unknown): Promise<unknown> => {
  if (path === SL_TP_UPDATE) return backend.answerSlTpUpdate(input as SlTpUpdateRequest);
  if (path === TRAILING_UPDATE) throw new Error(PRICE_REFUSAL);
  if (backend.holdTheLists) return new Promise(() => undefined);
  if (path === ACTIVE_EXECUTIONS || path === TRADE_EXECUTIONS) {
    const rowAsRead = { ...backend.row };
    const { slowReads } = backend;
    if (slowReads) await new Promise<void>((resolve) => { slowReads.push(resolve); });
    return [rowAsRead];
  }
  if (PATHS_ANSWERED_WITH_A_LIST.has(path)) return [];
  return null;
};

const linkTo = (backend: FakeBackend): BackendLink => () => ({ op }) =>
  observable((observer) => {
    answerOf(backend, op.path, op.input).then(
      (data) => {
        backend.timesAnswered.set(op.path, (backend.timesAnswered.get(op.path) ?? 0) + 1);
        observer.next({ result: { type: 'data', data } });
        observer.complete();
      },
      (error: unknown) => {
        observer.error(TRPCClientError.from(error instanceof Error ? error : new Error(String(error))));
      },
    );
  });

const createCanvasManager = (): CanvasManager => {
  const context = {
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    arcTo: vi.fn(), stroke: vi.fn(), fill: vi.fn(), fillText: vi.fn(), fillRect: vi.fn(), closePath: vi.fn(),
    rect: vi.fn(), clip: vi.fn(), setLineDash: vi.fn(), measureText: vi.fn(() => ({ width: 50 })),
    roundRect: vi.fn(), arc: vi.fn(), bezierCurveTo: vi.fn(), globalAlpha: 1,
    lineWidth: 1, strokeStyle: '', fillStyle: '', font: '', lineCap: 'butt', lineJoin: 'miter',
    textAlign: 'left', textBaseline: 'alphabetic',
  };
  return {
    getContext: () => context,
    getDimensions: () => ({ width: 800, height: 600, chartWidth: 728, chartHeight: 575 }),
    getViewport: () => ({ start: 0, end: 5, klineWidth: 100 }),
    priceToY: (price: number) => 300 - (price - ENTRY_PRICE) * 5,
    getKlines: () => [{ openTime: 1000, closeTime: 2000, open: '100', high: '105', low: '95', close: '102', volume: '1000' }],
    indexToX: (index: number) => index * 140,
    indexToCenterX: (index: number) => index * 140 + 70,
    isFlipped: () => false,
    markDirty: vi.fn(),
  } as unknown as CanvasManager;
};

const useChartSlTpLines = (manager: CanvasManager) => {
  const tradingData = useChartTradingData({ symbol: SYMBOL, marketType: 'FUTURES' });
  trpc.trading.getTradeExecutions.useQuery({ walletId: WALLET_ID, status: 'open', limit: 500 });
  const { handleUpdateOrder, updateTsConfig } = useChartTradingActions({
    symbol: SYMBOL,
    marketType: 'FUTURES',
    manager,
    backendWalletId: tradingData.backendWalletId,
    backendExecutions: tradingData.backendExecutions as unknown as BackendExecution[] | undefined,
    allExecutions: tradingData.allExecutions,
    setOptimisticExecutions: tradingData.setOptimisticExecutions,
    orderLoadingMapRef: tradingData.orderLoadingMapRef,
    orderFlashMapRef: tradingData.orderFlashMapRef,
    closingSnapshotsRef: tradingData.closingSnapshotsRef,
    setClosingVersion: tradingData.setClosingVersion,
    applyOptimistic: tradingData.applyOptimistic,
    clearOptimistic: tradingData.clearOptimistic,
    blockOrderId: tradingData.blockOrderId,
    unblockOrderId: tradingData.unblockOrderId,
    latestKlinesPriceRef: useRef(ENTRY_PRICE),
    setOrderToClose: () => undefined,
  });
  const { renderOrderLines } = useOrderLinesRenderer({
    manager,
    hasTradingEnabled: tradingData.hasTradingEnabled,
    hoveredOrderIdRef: useRef<string | null>(null),
    executions: tradingData.allExecutions,
    orderLoadingMapRef: tradingData.orderLoadingMapRef,
    orderFlashMapRef: tradingData.orderFlashMapRef,
    trailingStopLines: tradingData.trailingStopLines,
  });
  return { handleUpdateOrder, updateTsConfig, renderOrderLines };
};

const renderChartSlTpLines = (backend: FakeBackend) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const trpcClient = trpc.createClient({ links: [linkTo(backend)] });
  const manager = createCanvasManager();
  const wrapper = ({ children }: { children: ReactNode }): ReactElement => (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <OptimisticOrderOverridesProvider>{children}</OptimisticOrderOverridesProvider>
      </QueryClientProvider>
    </trpc.Provider>
  );
  const { result } = renderHook(() => useChartSlTpLines(manager), { wrapper });

  const drawnPrices = (): string[] => {
    vi.mocked(drawPriceTag).mockClear();
    result.current.renderOrderLines();
    return vi.mocked(drawPriceTag).mock.calls.map(([, priceText]) => priceText);
  };
  const dragTo = (prices: { stopLoss?: number; takeProfit?: number }): void => {
    act(() => {
      result.current.handleUpdateOrder(EXECUTION_ID, prices);
    });
  };

  const placeTrailingAt = (price: string): void => {
    act(() => {
      result.current.updateTsConfig.mutate({ walletId: WALLET_ID, symbol: SYMBOL, trailingActivationModeLong: 'manual', trailingActivationPriceLong: price });
    });
  };

  const readTheListsAgain = (): Promise<void> => act(() => queryClient.invalidateQueries());

  const startReadingTheLists = (): void => void queryClient.invalidateQueries();

  return { drawnPrices, dragTo, placeTrailingAt, readTheListsAgain, startReadingTheLists };
};

const priceOf = (price: number): string => formatChartPrice(price);

const chartShowingTheStoredLines = async (backend: FakeBackend) => {
  const chart = renderChartSlTpLines(backend);
  await waitFor(() => expect(chart.drawnPrices()).toEqual(expect.arrayContaining([priceOf(STOP_LOSS), priceOf(TAKE_PROFIT)])));
  return chart;
};

describe('chart SL and TP lines after a rejected update', () => {
  beforeEach(() => {
    toastError.mockClear();
  });

  it('draws each line where the row has it when the call moved only the take profit', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockImplementation(async () => {
      backend.row = { ...backend.row, takeProfit: String(DRAGGED_TAKE_PROFIT) };
      throw new Error(EXCHANGE_REJECTION);
    });

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS, takeProfit: DRAGGED_TAKE_PROFIT });

    await waitFor(() => expect(chart.drawnPrices()).toEqual(expect.arrayContaining([priceOf(STOP_LOSS), priceOf(DRAGGED_TAKE_PROFIT)])));
    expect(chart.drawnPrices()).not.toContain(priceOf(DRAGGED_STOP_LOSS));
    expect(chart.drawnPrices()).not.toContain(priceOf(TAKE_PROFIT));
  });

  it('draws the stop loss where the row has it when a rejected call did move it', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockImplementation(async () => {
      backend.row = { ...backend.row, stopLoss: String(DRAGGED_STOP_LOSS) };
      throw new Error(EXCHANGE_REJECTION);
    });

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS });

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(chart.drawnPrices()).toContain(priceOf(DRAGGED_STOP_LOSS)));
    expect(chart.drawnPrices()).not.toContain(priceOf(STOP_LOSS));
  });

  it('puts the stop loss back where it was when the rejected call changed nothing', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockRejectedValue(new Error(EXCHANGE_REJECTION));

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS });

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(chart.drawnPrices()).toContain(priceOf(STOP_LOSS)));
    expect(chart.drawnPrices()).not.toContain(priceOf(DRAGGED_STOP_LOSS));
  });

  it('keeps the error toast it had', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockRejectedValue(new Error(EXCHANGE_REJECTION));

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS });

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith('Failed to update SL/TP', EXCHANGE_REJECTION);
  });

  const refusedByTheExchange = (protectionUpdate: unknown): TRPCClientError<never> =>
    TRPCClientError.from({
      error: { message: EXCHANGE_REJECTION, code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, protectionUpdate } },
    });
  const refusedStop = { leg: 'stopLoss', reason: EXCHANGE_REJECTION };
  const refusedTarget = { leg: 'takeProfit', reason: TARGET_REJECTION };

  it.each([
    [
      'the stop loss',
      { refused: [refusedStop], changed: [{ leg: 'takeProfit', price: '115' }] },
      ['Stop loss not changed', `The exchange refused the stop loss. The take profit was changed. Reason: ${EXCHANGE_REJECTION}`],
    ],
    [
      'the take profit',
      { refused: [refusedTarget], changed: [{ leg: 'stopLoss', price: '97' }] },
      ['Take profit not changed', `The exchange refused the take profit. The stop loss was changed. Reason: ${TARGET_REJECTION}`],
    ],
    [
      'both',
      { refused: [refusedStop, refusedTarget], changed: [] },
      ['Stop loss and take profit not changed', `The exchange refused both. Stop loss: ${EXCHANGE_REJECTION}. Take profit: ${TARGET_REJECTION}`],
    ],
    ['the only one that was sent', { refused: [refusedStop], changed: [] }, ['Failed to update SL/TP', EXCHANGE_REJECTION]],
  ])('says in the toast that the exchange refused %s', async (_refused, protectionUpdate, toast) => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockRejectedValue(refusedByTheExchange(protectionUpdate));

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS, takeProfit: DRAGGED_TAKE_PROFIT });

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith(...toast);
  });

  it('keeps the accepted take profit on screen, at the price of the exchange, before the lists are read again', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.holdTheLists = true;
    backend.answerSlTpUpdate.mockRejectedValue(refusedByTheExchange({ refused: [refusedStop], changed: [{ leg: 'takeProfit', price: '114.5' }] }));

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS, takeProfit: DRAGGED_TAKE_PROFIT });
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));

    expect(chart.drawnPrices()).toEqual(expect.arrayContaining([priceOf(STOP_LOSS), priceOf(114.5)]));
    expect(chart.drawnPrices()).not.toContain(priceOf(TAKE_PROFIT));
    expect(chart.drawnPrices()).not.toContain(priceOf(DRAGGED_STOP_LOSS));
  });

  it('follows the take profit when it moves again after a call that changed only the take profit', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockImplementation(async () => {
      backend.row = { ...backend.row, takeProfit: '115.00000000' };
      throw refusedByTheExchange({ refused: [refusedStop], changed: [{ leg: 'takeProfit', price: '115' }] });
    });
    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS, takeProfit: DRAGGED_TAKE_PROFIT });
    await waitFor(() => expect(backend.timesAnswered.get(ACTIVE_EXECUTIONS)).toBe(2));
    await waitFor(() => expect(chart.drawnPrices()).toContain(priceOf(DRAGGED_TAKE_PROFIT)));

    backend.row = { ...backend.row, takeProfit: '118.00000000' };
    await chart.readTheListsAgain();

    await waitFor(() => expect(chart.drawnPrices()).toContain(priceOf(118)));
    expect(chart.drawnPrices()).not.toContain(priceOf(DRAGGED_TAKE_PROFIT));
  });

  it('draws the price the exchange has when it rounded the dragged one', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockImplementation(async () => {
      backend.row = { ...backend.row, stopLoss: '97.50000000' };
      return { success: true, stopLoss: '97.5', walletId: WALLET_ID, openExecutions: [{ ...backend.row }] };
    });

    chart.dragTo({ stopLoss: 97.46 });

    await waitFor(() => expect(chart.drawnPrices()).toContain(priceOf(97.5)));
    expect(chart.drawnPrices()).not.toContain(priceOf(97.46));
  });

  it('keeps the moved take profit when a list read before the move answers after it', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    await waitFor(() => expect(backend.timesAnswered.get(TRADE_EXECUTIONS)).toBe(1));
    const slowReads: Array<() => void> = [];
    backend.slowReads = slowReads;
    chart.startReadingTheLists();
    await waitFor(() => expect(slowReads).toHaveLength(2));
    backend.slowReads = null;
    backend.answerSlTpUpdate.mockImplementation(async () => {
      backend.row = { ...backend.row, takeProfit: String(DRAGGED_TAKE_PROFIT) };
      return { success: true, takeProfit: String(DRAGGED_TAKE_PROFIT), walletId: WALLET_ID, openExecutions: [{ ...backend.row }] };
    });

    chart.dragTo({ takeProfit: DRAGGED_TAKE_PROFIT });
    await waitFor(() => expect(backend.timesAnswered.get(SL_TP_UPDATE)).toBe(1));
    await act(async () => {
      slowReads.forEach((answer) => answer());
      await Promise.resolve();
    });

    await waitFor(() => expect(backend.timesAnswered.get(ACTIVE_EXECUTIONS)).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(backend.timesAnswered.get(TRADE_EXECUTIONS)).toBeGreaterThanOrEqual(2));
    expect(chart.drawnPrices()).toContain(priceOf(DRAGGED_TAKE_PROFIT));
    expect(chart.drawnPrices()).not.toContain(priceOf(TAKE_PROFIT));
  });

  it('draws the line at the dragged price while the call is in flight', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockReturnValue(new Promise(() => undefined));

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS });

    await waitFor(() => expect(backend.answerSlTpUpdate).toHaveBeenCalledTimes(1));
    expect(chart.drawnPrices()).toContain(priceOf(DRAGGED_STOP_LOSS));
    expect(chart.drawnPrices()).not.toContain(priceOf(STOP_LOSS));
  });

  it('asks the backend again for every list that holds the row or its orders', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    await waitFor(() => expect(backend.timesAnswered.get(TRADE_EXECUTIONS)).toBe(1));
    await waitFor(() => expect(backend.timesAnswered.get(OPEN_ALGO_ORDERS)).toBe(1));
    await waitFor(() => expect(backend.timesAnswered.get(OPEN_ORDERS)).toBe(1));
    backend.answerSlTpUpdate.mockRejectedValue(new Error(EXCHANGE_REJECTION));

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS });

    await waitFor(() => expect(backend.timesAnswered.get(ACTIVE_EXECUTIONS)).toBe(2));
    await waitFor(() => expect(backend.timesAnswered.get(TRADE_EXECUTIONS)).toBe(2));
    await waitFor(() => expect(backend.timesAnswered.get(OPEN_ALGO_ORDERS)).toBe(2));
    await waitFor(() => expect(backend.timesAnswered.get(OPEN_ORDERS)).toBe(2));
  });

  it('sends the dragged prices to the backend', async () => {
    const backend = createFakeBackend();
    const chart = await chartShowingTheStoredLines(backend);
    backend.answerSlTpUpdate.mockRejectedValue(new Error(EXCHANGE_REJECTION));

    chart.dragTo({ stopLoss: DRAGGED_STOP_LOSS, takeProfit: DRAGGED_TAKE_PROFIT });

    await waitFor(() => expect(backend.answerSlTpUpdate).toHaveBeenCalledTimes(1));
    expect(backend.answerSlTpUpdate).toHaveBeenCalledWith({ id: EXECUTION_ID, stopLoss: DRAGGED_STOP_LOSS, takeProfit: DRAGGED_TAKE_PROFIT });
  });
});

describe('chart trailing placement after a refused price', () => {
  beforeEach(() => {
    toastError.mockClear();
  });

  it('shows the error toast with the reason the backend gave', async () => {
    const chart = await chartShowingTheStoredLines(createFakeBackend());

    chart.placeTrailingAt('1e-9');

    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith(i18n.t('positionTrailingStop.activationFailed'), PRICE_REFUSAL);
  });
});
