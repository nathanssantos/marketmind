import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { RiskAlertPayload, StreamReconnectedPayload } from '@marketmind/types';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '@marketmind/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { socketHandlers, invalidatedQueries, queryUtils } = vi.hoisted(() => {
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
  };
});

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
    subscribeRoom: () => () => undefined,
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
import { toaster } from '../utils/toaster';
import { RealtimeTradingSyncProvider } from './RealtimeTradingSyncContext';

const WALLET_ID = 'wallet-1';
const PROTECTION_FAILED_TITLE = 'trading.order.protectionFailed';
const STOP_LOSS_FAILURE = 'Stop loss was not placed: [-2019] Margin is insufficient.';
const TAKE_PROFIT_FAILURE = 'Take profit was not placed: Order would immediately trigger.';
const MUTED_ALERT_MESSAGE = 'Position BTCUSDT LONG has NO stop loss protection. Add SL manually!';
const HOT_REFETCH_DELAY_MS = 200;
const SILENCE_THAT_SHOWS_THE_TOAST_MS = 45_000;
const LONGEST_SILENCE_WITHOUT_A_TOAST_MS = 30_000;
const TRADING_QUERIES_REFETCHED = ['trading.getPositions', 'trading.getTradeExecutions', 'trading.getOrders', 'wallet.list'];

const entryProtectionFailedAlert = (message: string): RiskAlertPayload => ({
  type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
  level: RISK_ALERT_LEVELS.CRITICAL,
  positionId: 'execution-1',
  symbol: 'BTCUSDT',
  message,
  timestamp: 1,
});

const renderRealtimeSync = (): void => {
  render(
    <ChakraProvider value={defaultSystem}>
      <QueryClientProvider client={new QueryClient()}>
        <RealtimeTradingSyncProvider walletId={WALLET_ID} allWalletIds={[WALLET_ID]}>
          <ToastShelf />
        </RealtimeTradingSyncProvider>
      </QueryClientProvider>
    </ChakraProvider>,
  );
};

const receiveRiskAlert = (alert: RiskAlertPayload): void => {
  act(() => {
    for (const handler of socketHandlers.get('risk:alert') ?? []) handler(alert);
  });
};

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

  it('shows one toast for each protection order that was not placed', async () => {
    renderRealtimeSync();

    receiveRiskAlert(entryProtectionFailedAlert(STOP_LOSS_FAILURE));
    receiveRiskAlert(entryProtectionFailedAlert(TAKE_PROFIT_FAILURE));

    expect(await screen.findByText(STOP_LOSS_FAILURE)).toBeInTheDocument();
    expect(await screen.findByText(TAKE_PROFIT_FAILURE)).toBeInTheDocument();
    expect(toaster.getVisibleToasts()).toHaveLength(2);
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

  it.each(['recovered_message', 'reconnected'] as const)(
    'refetches the trading data and shows the gap toast when the stream reports %s after a long silence',
    (reason) => {
      renderRealtimeSync();

      receiveStreamReconnected({ source: 'user', reason, silenceMs: SILENCE_THAT_SHOWS_THE_TOAST_MS });

      expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
      expect(toaster.getVisibleToasts()).toEqual([
        expect.objectContaining({ type: 'info', title: 'Trading data refreshed', description: 'Reconnected after 45s gap.' }),
      ]);
    },
  );

  it('refetches the trading data without a toast when the stream reconnected after a short silence', () => {
    renderRealtimeSync();

    receiveStreamReconnected({ source: 'user', reason: 'reconnected', silenceMs: LONGEST_SILENCE_WITHOUT_A_TOAST_MS });

    expect(invalidatedQueries).toEqual(expect.arrayContaining(TRADING_QUERIES_REFETCHED));
    expect(toaster.getVisibleToasts()).toEqual([]);
  });
});
