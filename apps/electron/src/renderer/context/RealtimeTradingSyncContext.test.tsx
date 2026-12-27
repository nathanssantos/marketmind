import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { RiskAlertPayload } from '@marketmind/types';
import { RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '@marketmind/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { socketHandlers, refetchedQueries, utilsThatRecordRefetches } = vi.hoisted(() => {
  const refetched: string[] = [];
  const proceduresOf = (router: string) =>
    new Proxy({}, { get: (_target, procedure) => ({ invalidate: async () => { refetched.push(`${router}.${String(procedure)}`); } }) });
  return {
    socketHandlers: new Map<string, Set<(payload: unknown) => void>>(),
    refetchedQueries: refetched,
    utilsThatRecordRefetches: new Proxy({}, { get: (_target, router) => proceduresOf(String(router)) }),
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
    useUtils: () => utilsThatRecordRefetches,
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

const receivePositionClosed = (): void => {
  act(() => {
    for (const handler of socketHandlers.get('position:closed') ?? []) {
      handler({ positionId: 'execution-1', symbol: 'BTCUSDT', side: 'LONG', exitReason: 'MANUAL', pnl: 0, pnlPercent: 0 });
    }
  });
};

const receiveRiskAlert = (alert: RiskAlertPayload): void => {
  act(() => {
    for (const handler of socketHandlers.get('risk:alert') ?? []) handler(alert);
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

describe('RealtimeTradingSyncProvider — a position that closes', () => {
  afterEach(() => {
    socketHandlers.clear();
    refetchedQueries.length = 0;
  });

  it('refetches the symbol trailing config, whose clicked price ends with the position', async () => {
    renderRealtimeSync();

    receivePositionClosed();

    await waitFor(() => expect(refetchedQueries).toContain('trading.getSymbolTrailingConfig'));
  });
});
