import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const WALLET_ID = 'wallet-1';

const { socketHandlers, openRooms, showNativeNotification } = vi.hoisted(() => ({
  socketHandlers: new Map<string, Set<(payload: unknown) => void>>(),
  openRooms: new Set<string>(),
  showNativeNotification: vi.fn(),
}));

vi.mock('react-i18next', () => {
  const t = (key: string): string => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../utils/trpc', async (importOriginal) => importOriginal<typeof import('../utils/trpc')>());
vi.mock('../services/socketBus', () => ({
  socketBus: {
    on: (event: string, handler: (payload: unknown) => void) => {
      const handlers = socketHandlers.get(event) ?? new Set();
      socketHandlers.set(event, handlers.add(handler));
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
vi.mock('../adapters/factory', () => ({
  createPlatformAdapter: () => Promise.resolve({ notification: { isSupported: () => Promise.resolve(true), show: showNativeNotification } }),
}));
vi.mock('../hooks/usePollingInterval', () => ({ usePollingInterval: () => false }));
vi.mock('../hooks/useBackendAutoTrading', () => ({ useBackendAutoTrading: () => ({ watcherStatus: undefined }) }));
vi.mock('../hooks/useCustomSymbolsOnSpot', () => ({ useCustomSymbolsOnSpot: vi.fn() }));
vi.mock('../hooks/useIsCustomSymbol', () => ({ useIsCustomSymbol: () => false }));
vi.mock('../hooks/useLayoutSync', () => ({ useLayoutSync: () => ({ effectiveSymbol: 'BTCUSDT', effectiveMarketType: 'FUTURES', effectiveTimeframe: '1h' }) }));
vi.mock('../store/currencyStore', () => ({ useCurrencyAutoRefresh: vi.fn() }));
vi.mock('../components/PreferencesHydrator', () => ({ PreferencesHydrator: ({ children }: { children: ReactNode }) => children }));
vi.mock('../components/Layout/Toolbar', () => ({ Toolbar: () => null }));
vi.mock('../components/Layout/SymbolTabBar', () => ({ SymbolTabBar: () => null }));
vi.mock('../components/Layout/ChartToolsToolbar', () => ({ ChartToolsToolbar: () => null }));
vi.mock('../components/Layout/LayoutTabBar', () => ({ LayoutTabBar: () => null }));
vi.mock('../components/Layout/MinimizedPanelBar', () => ({ MinimizedPanelBar: () => null }));
vi.mock('../components/Layout/TradeTicket', () => ({ TradeTicket: () => null }));
vi.mock('../components/Layout/ChartGrid', async () => {
  const { useChartTradingData } = await import('../components/Chart/ChartCanvas/useChartTradingData');
  const ChartGrid = (): ReactElement => {
    const { allExecutions } = useChartTradingData({ symbol: 'BTCUSDT', marketType: 'FUTURES' });
    return <ul>{allExecutions.map(({ id, stopLoss }) => <li key={id}>{`${id} ${stopLoss}`}</li>)}</ul>;
  };
  return { ChartGrid };
});

import { trpc } from '../utils/trpc';
import { toaster } from '../utils/toaster';
import { ChartWindow } from './ChartWindow';

type BackendLink = Parameters<typeof trpc.createClient>[0]['links'][number];

const TRADE = {
  id: 'trade', walletId: WALLET_ID, symbol: 'BTCUSDT', side: 'LONG', status: 'open', entryPrice: '100', quantity: '1', stopLoss: '95', takeProfit: '110',
  setupType: null, marketType: 'FUTURES', openedAt: new Date(0).toISOString(),
};

const LISTS: Record<string, unknown> = {
  'wallet.list': [{ id: WALLET_ID, exchange: 'BINANCE' }],
  'autoTrading.getActiveExecutions': [TRADE],
};

const backendLink: BackendLink = () => ({ op }) =>
  observable((observer) => {
    observer.next({ result: { type: 'data', data: LISTS[op.path] ?? null } });
    observer.complete();
  });

const receive = (event: string, payload: unknown): void => {
  act(() => socketHandlers.get(event)?.forEach((handler) => handler(payload)));
};

const openChartWindow = async (): Promise<void> => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <trpc.Provider client={trpc.createClient({ links: [backendLink] })} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <ChartWindow />
      </QueryClientProvider>
    </trpc.Provider>,
  );
  await screen.findByText('trade 95');
};

describe('ChartWindow', () => {
  afterEach(() => {
    socketHandlers.clear();
    openRooms.clear();
  });

  it('draws the open trades and follows a stop changed anywhere', async () => {
    await openChartWindow();
    await waitFor(() => expect(openRooms).toContain(`positions:${WALLET_ID}`));

    receive('position:update', { id: 'trade', stopLoss: '97' });

    expect(await screen.findByText('trade 97')).toBeInTheDocument();
  });

  it('leaves the notices of a trade to the main window', async () => {
    await openChartWindow();
    await waitFor(() => expect(openRooms).toContain(`positions:${WALLET_ID}`));
    const createToast = vi.spyOn(toaster, 'create');

    receive('trade:notification', { type: 'POSITION_OPENED', title: 'opened', body: 'opened', urgency: 'normal', data: { symbol: 'BTCUSDT' } });
    receive('notification', { type: 'info', title: 'news', message: 'news' });
    await act(() => new Promise((resolve) => { setImmediate(resolve); }));

    expect(createToast).not.toHaveBeenCalled();
    expect(showNativeNotification).not.toHaveBeenCalled();
  });
});
