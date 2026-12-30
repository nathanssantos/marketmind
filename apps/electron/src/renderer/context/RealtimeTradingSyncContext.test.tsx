import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { RiskAlertPayload, StreamReconnectedPayload, TradeNotificationPayload } from '@marketmind/types';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '@marketmind/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { socketHandlers, invalidatedQueries, queryUtils, openRooms } = vi.hoisted(() => {
  const invalidated: string[] = [];
  const recordingUtilsAt = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => {
        if (typeof key !== 'string' || key === 'then') return undefined;
        if (key === 'invalidate') {
          return () => {
            invalidated.push(path.join('.'));
            return Promise.resolve();
          };
        }
        return recordingUtilsAt([...path, key]);
      },
    });
  return {
    socketHandlers: new Map<string, Set<(payload: unknown) => void>>(),
    invalidatedQueries: invalidated,
    queryUtils: recordingUtilsAt([]),
    openRooms: new Set<string>(),
  };
});

vi.unmock('react-i18next');

vi.mock('../services/socketBus', () => ({
  socketBus: {
    on: (event: string, handler: (payload: unknown) => void) => {
      const handlers = socketHandlers.get(event) ?? new Set();
      handlers.add(handler);
      socketHandlers.set(event, handlers);
      return () => {
        handlers.delete(handler);
      };
    },
    emit: vi.fn(),
    subscribeRoom: ({ dedupKey }: { dedupKey: string }) => {
      openRooms.add(dedupKey);
      return () => {
        openRooms.delete(dedupKey);
      };
    },
    getSocket: () => null,
  },
}));

vi.mock('../utils/trpc', () => ({
  trpc: {
    useUtils: () => queryUtils,
    trading: {
      getTradeExecutions: { useQuery: () => ({ data: [] }) },
      getOrders: { useQuery: () => ({ data: [] }) },
    },
  },
}));

import { ToastShelf } from '../components/Toast/ToastShelf';
import '../i18n';
import { SLEEP_CHECK_INTERVAL_MS } from '../utils/sleepRecorder';
import { toaster } from '../utils/toaster';
import { RealtimeTradingSyncProvider } from './RealtimeTradingSyncContext';

const WALLET_ID = 'wallet-1';
const PROTECTION_FAILED_TITLE = 'Protection order not placed';
const STOP_LOSS_FAILURE = 'Stop loss was not placed: [-2019] Margin is insufficient.';
const TAKE_PROFIT_FAILURE = 'Take profit was not placed: Order would immediately trigger.';
const MUTED_ALERT_MESSAGE = 'Position BTCUSDT LONG has NO stop loss protection. Add SL manually!';
const HOT_REFETCH_DELAY_MS = 200;
const LOSS_NOTICE_MS = 8_000;
const DROP_THAT_SHOWS_THE_TOAST_MS = 45_000;
const LONGEST_DROP_WITHOUT_A_TOAST_MS = 30_000;
const FUTURE_THAT_STILL_OVERLAPS_THE_SLEEP_MS = 20_000;
const ONE_HOUR_MS = 3_600_000;
const NIGHT_MS = 28_800_000;
const LONGEST_SYNC_STILL_MATCHED_TO_THE_SLEEP_MS = 60_000;
const NIGHT_LONG_GAP_TOAST = expect.objectContaining({ description: 'The connection to Binance dropped for 28800 seconds. The data has been updated.' });
const GAP_TOAST = expect.objectContaining({
  type: 'info',
  title: 'Connection to Binance restored',
  description: 'The connection to Binance dropped for 45 seconds. The data has been updated.',
});
const TRADING_QUERIES_REFETCHED = ['trading.getPositions', 'trading.getTradeExecutions', 'trading.getOrders', 'wallet.list'];

const entryProtectionFailedAlert = (message: string): RiskAlertPayload => ({
  type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
  level: RISK_ALERT_LEVELS.CRITICAL,
  positionId: 'execution-1',
  symbol: 'BTCUSDT',
  message,
  timestamp: 1,
});

const liquidationAlert = (message: string): RiskAlertPayload => ({
  type: RISK_ALERT_TYPES.LIQUIDATION_RISK,
  level: RISK_ALERT_LEVELS.CRITICAL,
  positionId: 'execution-1',
  symbol: 'BTCUSDT',
  message,
  timestamp: 1,
});

const queryClient = new QueryClient();

const realtimeSyncOf = (walletId: string | undefined): ReactElement => (
  <ChakraProvider value={defaultSystem}>
    <QueryClientProvider client={queryClient}>
      <RealtimeTradingSyncProvider walletId={walletId} allWalletIds={[WALLET_ID]}>
        <ToastShelf />
      </RealtimeTradingSyncProvider>
    </QueryClientProvider>
  </ChakraProvider>
);

const renderRealtimeSync = (): void => {
  render(realtimeSyncOf(WALLET_ID));
};

const receive = (event: string, payload: unknown): void => {
  act(() => {
    for (const handler of socketHandlers.get(event) ?? []) handler(payload);
  });
};

const receiveRiskAlert = (alert: RiskAlertPayload): void => receive('risk:alert', alert);

const receivePositionClosed = (): void =>
  receive('position:closed', { positionId: 'execution-1', symbol: 'BTCUSDT', side: 'LONG', exitReason: 'MANUAL', pnl: 0, pnlPercent: 0 });

const receiveStreamReconnected = (payload: StreamReconnectedPayload): void => {
  act(() => {
    for (const handler of socketHandlers.get('stream:reconnected') ?? []) handler(payload);
  });
  act(() => {
    vi.advanceTimersByTime(HOT_REFETCH_DELAY_MS);
  });
};

describe('RealtimeTradingSyncProvider — risk alerts', () => {
  afterEach(() => {
    act(() => {
      toaster.remove();
    });
    socketHandlers.clear();
  });

  it('shows the protection-order error toast with the reason the backend sent when protection fails on a fill', async () => {
    renderRealtimeSync();

    receiveRiskAlert(entryProtectionFailedAlert(STOP_LOSS_FAILURE));

    expect(await screen.findByText(PROTECTION_FAILED_TITLE)).toBeInTheDocument();
    expect(screen.getByText(STOP_LOSS_FAILURE)).toBeInTheDocument();
    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({
        type: 'error',
        title: PROTECTION_FAILED_TITLE,
        description: STOP_LOSS_FAILURE,
        meta: { symbol: 'BTCUSDT' },
      }),
    ]);
  });

  it('joins the refused stop and target of a position in one notice that stays until it is closed', () => {
    renderRealtimeSync();

    receiveRiskAlert(entryProtectionFailedAlert(STOP_LOSS_FAILURE));
    receiveRiskAlert(entryProtectionFailedAlert(TAKE_PROFIT_FAILURE));
    receiveRiskAlert(entryProtectionFailedAlert(STOP_LOSS_FAILURE));

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({ description: `${STOP_LOSS_FAILURE}\n${TAKE_PROFIT_FAILURE}`, duration: Infinity }),
    ]);
  });

  it('shows a new failure alone after the earlier notice of the position was closed', () => {
    renderRealtimeSync();
    receiveRiskAlert(entryProtectionFailedAlert(STOP_LOSS_FAILURE));
    act(() => {
      toaster.remove(toaster.getVisibleToasts()[0]?.id);
    });

    receiveRiskAlert(entryProtectionFailedAlert(TAKE_PROFIT_FAILURE));

    expect(toaster.getVisibleToasts()).toEqual([expect.objectContaining({ description: TAKE_PROFIT_FAILURE })]);
  });

  it('keeps one notice for each position, with the newest failure in front', () => {
    renderRealtimeSync();

    receiveRiskAlert(entryProtectionFailedAlert(STOP_LOSS_FAILURE));
    receiveRiskAlert({ ...entryProtectionFailedAlert(STOP_LOSS_FAILURE), positionId: 'execution-2' });
    receiveRiskAlert(entryProtectionFailedAlert(TAKE_PROFIT_FAILURE));

    expect(toaster.getVisibleToasts().map((toast) => toast.description)).toEqual([
      `${STOP_LOSS_FAILURE}\n${TAKE_PROFIT_FAILURE}`,
      STOP_LOSS_FAILURE,
    ]);
  });

  it('gives each alert without a position its own notice', () => {
    renderRealtimeSync();

    receiveRiskAlert({ ...entryProtectionFailedAlert(STOP_LOSS_FAILURE), positionId: undefined });
    receiveRiskAlert({ ...entryProtectionFailedAlert(TAKE_PROFIT_FAILURE), positionId: undefined });

    expect(toaster.getVisibleToasts().map((toast) => toast.description)).toEqual([TAKE_PROFIT_FAILURE, STOP_LOSS_FAILURE]);
  });

  it('leaves a protection alert that is not critical with the usual duration', () => {
    renderRealtimeSync();

    receiveRiskAlert({ ...entryProtectionFailedAlert(STOP_LOSS_FAILURE), level: RISK_ALERT_LEVELS.WARNING });

    expect(toaster.getVisibleToasts()).toEqual([expect.objectContaining({ description: STOP_LOSS_FAILURE })]);
    expect(toaster.getVisibleToasts()[0]?.duration).toBeUndefined();
  });

  const refusedOrderAlert = (overrides: Partial<RiskAlertPayload>): RiskAlertPayload => ({
    type: RISK_ALERT_TYPES.ORDER_REJECTED,
    level: RISK_ALERT_LEVELS.CRITICAL,
    positionId: 'execution-1',
    symbol: 'BTCUSDT',
    message: 'text of the backend',
    translation: { key: 'stopRejected', params: { symbol: 'BTCUSDT', side: 'LONG', reason: 'Margin is insufficient.' } },
    timestamp: 1,
    ...overrides,
  });

  it('keeps one notice of a refused stop until the position closes', async () => {
    renderRealtimeSync();

    receiveRiskAlert(refusedOrderAlert({ translation: { key: 'stopRejectedWithoutReason', params: { symbol: 'BTCUSDT', side: 'LONG' } } }));
    receiveRiskAlert(refusedOrderAlert({}));
    receiveRiskAlert(refusedOrderAlert({
      translation: { key: 'targetRejected', params: { symbol: 'BTCUSDT', side: 'LONG', reason: 'Order would immediately trigger.' } },
    }));

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({ title: 'Take profit refused', duration: Infinity }),
      expect.objectContaining({
        title: 'Stop loss refused',
        description: 'BTCUSDT LONG: the exchange refused the stop loss order. The position no longer has it. Set it again. Reason: Margin is insufficient.',
        duration: Infinity,
      }),
    ]);

    expect(await screen.findByText('Take profit refused')).toBeInTheDocument();
    receivePositionClosed();

    await waitFor(() => expect(toaster.getVisibleToasts()).toEqual([]));
  });

  it('keeps the notice of a position without a stop until the position closes', async () => {
    renderRealtimeSync();

    receiveRiskAlert(refusedOrderAlert({}));
    receiveRiskAlert(refusedOrderAlert({
      type: RISK_ALERT_TYPES.UNPROTECTED_POSITION,
      translation: { key: 'positionUnprotected', params: { symbol: 'BTCUSDT', side: 'LONG', reason: 'Order refused.' } },
    }));

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({
        title: 'Position without a stop loss',
        description: 'BTCUSDT LONG: the stop loss was refused and the app could not close the position. It is still open without a stop loss. Set one or close the position. Reason: Order refused.',
        duration: Infinity,
      }),
    ]);
    expect(await screen.findByText('Position without a stop loss')).toBeInTheDocument();
    receivePositionClosed();

    await waitFor(() => expect(toaster.getVisibleToasts()).toEqual([]));
  });

  it('shows a refused entry with the usual duration', () => {
    renderRealtimeSync();

    receiveRiskAlert(refusedOrderAlert({
      level: RISK_ALERT_LEVELS.WARNING,
      positionId: undefined,
      translation: { key: 'entryRejected', params: { symbol: 'BTCUSDT', side: 'SHORT' } },
    }));

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({
        type: 'warning',
        title: 'Entry order refused',
        description: 'BTCUSDT SHORT: the exchange refused the entry order. No position was opened by it.',
      }),
    ]);
    expect(toaster.getVisibleToasts()[0]?.duration).toBeUndefined();
  });

  it('updates one notice for repeated margin calls on the same symbol and side', async () => {
    const marginCall = (positionSide: string, positionAmount: string, message: string): RiskAlertPayload => ({
      ...liquidationAlert(message),
      positionId: undefined,
      data: { positionSide, positionAmount },
    });
    renderRealtimeSync();

    receiveRiskAlert(marginCall('BOTH', '0.5', 'Margin call: mark price 100'));
    receiveRiskAlert(marginCall('LONG', '0.5', 'Margin call: mark price 99'));
    receiveRiskAlert(marginCall('BOTH', '-0.5', 'Margin call on the short'));

    expect(await screen.findByText('Margin call: mark price 99')).toBeInTheDocument();
    expect(await screen.findByText('Margin call on the short')).toBeInTheDocument();
    expect(toaster.getVisibleToasts().map((toast) => toast.description)).toEqual([
      'Margin call on the short',
      'Margin call: mark price 99',
    ]);
  });

  it('keeps the latest liquidation warning of a position until it is closed', () => {
    renderRealtimeSync();

    receiveRiskAlert(liquidationAlert('2.10% from liquidation'));
    receiveRiskAlert(liquidationAlert('1.40% from liquidation'));

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({ description: '1.40% from liquidation', duration: Infinity }),
    ]);
  });

  it.each([
    ['position:closed', { positionId: 'execution-1' }],
    ['position:update', { id: 'execution-1', status: 'closed' }],
  ])('removes the notices of a position when %s says it closed, and only those', async (event, payload) => {
    renderRealtimeSync();
    receiveRiskAlert(entryProtectionFailedAlert(STOP_LOSS_FAILURE));
    receiveRiskAlert(liquidationAlert('1.40% from liquidation'));
    receiveRiskAlert({ ...entryProtectionFailedAlert(TAKE_PROFIT_FAILURE), positionId: 'execution-2' });
    expect(await screen.findByText(STOP_LOSS_FAILURE)).toBeInTheDocument();

    receive(event, payload);

    await waitFor(() =>
      expect(toaster.getVisibleToasts().map((toast) => toast.description)).toEqual([TAKE_PROFIT_FAILURE]),
    );
  });

  it.each([
    ['LIQUIDATION', 'critical', Infinity],
    ['STOP_LOSS', 'critical', LOSS_NOTICE_MS],
    ['STOP_LOSS', 'normal', LOSS_NOTICE_MS],
  ] as const)('shows a losing close by %s with %s urgency for %s ms', (exitReason, urgency, duration) => {
    renderRealtimeSync();

    receive('trade:notification', {
      type: 'POSITION_CLOSED',
      title: 'Closed',
      body: 'LONG closed',
      urgency,
      data: { executionId: 'execution-1', symbol: 'BTCUSDT', side: 'LONG', pnl: '-10', exitReason },
    } satisfies TradeNotificationPayload);

    expect(toaster.getVisibleToasts()).toEqual([expect.objectContaining({ title: 'Closed', duration })]);
  });

  it('keeps the other risk alerts that are not critical liquidation warnings out of the toasts', async () => {
    renderRealtimeSync();

    receiveRiskAlert({
      type: RISK_ALERT_TYPES.UNPROTECTED_POSITION,
      level: RISK_ALERT_LEVELS.DANGER,
      symbol: 'BTCUSDT',
      message: MUTED_ALERT_MESSAGE,
      timestamp: 1,
    });
    receiveRiskAlert(entryProtectionFailedAlert(STOP_LOSS_FAILURE));

    expect(await screen.findByText(STOP_LOSS_FAILURE)).toBeInTheDocument();
    expect(screen.queryByText(MUTED_ALERT_MESSAGE)).not.toBeInTheDocument();
    expect(toaster.getVisibleToasts()).toHaveLength(1);
  });
});

describe('RealtimeTradingSyncProvider — a position that closes', () => {
  beforeEach(() => {
    invalidatedQueries.length = 0;
  });

  afterEach(() => {
    socketHandlers.clear();
  });

  it('refetches the symbol trailing config, whose clicked price ends with the position', async () => {
    renderRealtimeSync();

    receivePositionClosed();

    await waitFor(() => expect(invalidatedQueries).toContain('trading.getSymbolTrailingConfig'));
  });
});

describe('RealtimeTradingSyncProvider — the active wallet changes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invalidatedQueries.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    socketHandlers.clear();
  });

  const afterHotRefetchDelay = (): void => {
    act(() => {
      vi.advanceTimersByTime(HOT_REFETCH_DELAY_MS);
    });
  };

  it('listens to the new wallet and refetches its trading data, which changed unheard until then', () => {
    const { rerender } = render(realtimeSyncOf(WALLET_ID));

    rerender(realtimeSyncOf('wallet-2'));
    afterHotRefetchDelay();

    expect([...openRooms]).toEqual(expect.arrayContaining(['positions:wallet-2', 'orders:wallet-2']));
    expect(openRooms).not.toContain(`positions:${WALLET_ID}`);
    expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
  });

  it('does not refetch when the first wallet becomes known, for its lists are being read then', () => {
    const { rerender } = render(realtimeSyncOf(undefined));

    rerender(realtimeSyncOf(WALLET_ID));
    afterHotRefetchDelay();

    expect(invalidatedQueries).toEqual([]);
  });
});

describe('RealtimeTradingSyncProvider — user stream reconnects', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invalidatedQueries.length = 0;
  });

  afterEach(() => {
    act(() => {
      toaster.remove();
    });
    socketHandlers.clear();
    vi.useRealTimers();
  });

  const awakeFor = (durationMs: number): void => {
    act(() => {
      vi.advanceTimersByTime(durationMs);
    });
  };

  const sleepFor = (durationMs: number): void => {
    vi.setSystemTime(Date.now() + durationMs);
  };

  const reconnectAfterDownSince = (from: number, backendClockAheadMs = 0): void =>
    receiveStreamReconnected({
      source: 'user',
      reason: 'reconnected',
      down: { from: from + backendClockAheadMs, to: Date.now() + backendClockAheadMs },
    });

  it('refetches the trading data and tells how long the connection was down with the computer awake', () => {
    renderRealtimeSync();
    const lostAt = Date.now();
    awakeFor(DROP_THAT_SHOWS_THE_TOAST_MS);

    reconnectAfterDownSince(lostAt);

    expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
    expect(toaster.getVisibleToasts()).toEqual([GAP_TOAST]);
  });

  it('refetches the trading data without a toast after a short drop', () => {
    renderRealtimeSync();
    const lostAt = Date.now();
    awakeFor(LONGEST_DROP_WITHOUT_A_TOAST_MS);

    reconnectAfterDownSince(lostAt);

    expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
    expect(toaster.getVisibleToasts()).toEqual([]);
  });

  it('refetches the trading data without a toast when a quiet stream gets a message and never went down', () => {
    renderRealtimeSync();

    receiveStreamReconnected({ source: 'user', reason: 'recovered_message' });

    expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
    expect(toaster.getVisibleToasts()).toEqual([]);
  });

  it.each([
    ['before the first check after waking', 0],
    ['after the first check after waking', SLEEP_CHECK_INTERVAL_MS],
  ])('shows no toast when the computer slept through the drop and the news arrives %s', (_when, awakeAfterwardsMs) => {
    renderRealtimeSync();
    const lostAt = Date.now();
    sleepFor(NIGHT_MS);
    awakeFor(awakeAfterwardsMs);

    reconnectAfterDownSince(lostAt);

    expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
    expect(toaster.getVisibleToasts()).toEqual([]);
  });

  it('counts only the time awake when a long drop also contains a sleep', () => {
    renderRealtimeSync();
    const lostAt = Date.now();
    awakeFor(DROP_THAT_SHOWS_THE_TOAST_MS);
    sleepFor(NIGHT_MS);

    reconnectAfterDownSince(lostAt);

    expect(toaster.getVisibleToasts()).toEqual([GAP_TOAST]);
  });

  it('still shows a drop that began after the computer woke up', () => {
    renderRealtimeSync();
    sleepFor(NIGHT_MS);
    awakeFor(SLEEP_CHECK_INTERVAL_MS);
    const lostAt = Date.now();
    awakeFor(DROP_THAT_SHOWS_THE_TOAST_MS);

    reconnectAfterDownSince(lostAt);

    expect(toaster.getVisibleToasts()).toEqual([GAP_TOAST]);
  });

  it.each([
    ['ahead', ONE_HOUR_MS],
    ['behind', -ONE_HOUR_MS],
  ])('shows the whole drop, whatever the sleep, when the clock of the backend is far %s', (_direction, backendClockAheadMs) => {
    renderRealtimeSync();
    sleepFor(NIGHT_MS);
    awakeFor(SLEEP_CHECK_INTERVAL_MS);
    const lostAt = Date.now();
    awakeFor(DROP_THAT_SHOWS_THE_TOAST_MS);

    reconnectAfterDownSince(lostAt, backendClockAheadMs);

    expect(toaster.getVisibleToasts()).toEqual([GAP_TOAST]);
  });

  it.each([
    ['nothing while the sync after the reconnect takes up to a minute', LONGEST_SYNC_STILL_MATCHED_TO_THE_SLEEP_MS, []],
    ['the whole drop when that sync takes longer', LONGEST_SYNC_STILL_MATCHED_TO_THE_SLEEP_MS + 1, [NIGHT_LONG_GAP_TOAST]],
  ])('after a drop slept through, shows %s', (_outcome, syncMs, toasts) => {
    renderRealtimeSync();
    const lostAt = Date.now();
    sleepFor(NIGHT_MS);
    const reconnectedAt = Date.now();
    awakeFor(syncMs);

    receiveStreamReconnected({ source: 'user', reason: 'reconnected', down: { from: lostAt, to: reconnectedAt } });

    expect(toaster.getVisibleToasts()).toEqual(toasts);
  });

  it('shows a drop reported in the future even when the computer slept until now', () => {
    renderRealtimeSync();
    const lostAt = Date.now() + NIGHT_MS - DROP_THAT_SHOWS_THE_TOAST_MS;
    sleepFor(NIGHT_MS);

    reconnectAfterDownSince(lostAt, FUTURE_THAT_STILL_OVERLAPS_THE_SLEEP_MS);

    expect(toaster.getVisibleToasts()).toEqual([GAP_TOAST]);
  });

  it('refetches twice and shows one toast when a quiet stream hears that its session expired and then reconnects', () => {
    renderRealtimeSync();

    receiveStreamReconnected({ source: 'user', reason: 'recovered_message' });
    expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
    invalidatedQueries.length = 0;
    const lostAt = Date.now();
    awakeFor(DROP_THAT_SHOWS_THE_TOAST_MS);
    receiveStreamReconnected({ source: 'user', reason: 'listenkey_expired', down: { from: lostAt, to: Date.now() } });

    expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({ description: 'The Binance session expired and was renewed. The data has been updated.' }),
    ]);
  });

  it('still tells when the session with the exchange expired', () => {
    renderRealtimeSync();

    receiveStreamReconnected({ source: 'user', reason: 'listenkey_expired' });

    expect(toaster.getVisibleToasts()).toEqual([
      expect.objectContaining({ description: 'The Binance session expired and was renewed. The data has been updated.' }),
    ]);
  });
});
