import { render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { passThrough, changeHandler } = vi.hoisted(() => ({
  passThrough: ({ children }: { children?: ReactNode }): ReactNode => children,
  changeHandler: vi.fn(),
}));

vi.mock('@renderer/services/trpc', () => ({
  trpc: {
    layout: {
      get: { query: vi.fn().mockResolvedValue(null) },
      save: { mutate: vi.fn().mockResolvedValue({ success: true }) },
    },
  },
}));
vi.mock('./utils/trpc', () => ({
  trpc: {
    useUtils: () => ({
      wallet: { list: { prefetch: vi.fn() } },
      tradingProfiles: { list: { prefetch: vi.fn() } },
      userPatterns: { list: { invalidate: vi.fn() } },
    }),
    userPatterns: {
      list: { useQuery: () => ({ data: [{ id: 'user-hammer', patternId: 'hammer' }], isLoading: false }) },
      create: { useMutation: vi.fn() },
      update: { useMutation: vi.fn() },
      duplicate: { useMutation: vi.fn() },
      delete: { useMutation: vi.fn() },
      reset: { useMutation: vi.fn() },
    },
  },
}));
vi.mock('./components/PreferencesHydrator', () => ({ PreferencesHydrator: passThrough }));
vi.mock('./components/ErrorBoundary', () => ({ ErrorBoundary: passThrough }));
vi.mock('./components/Chart/PinnedControlsContext', () => ({ PinnedControlsProvider: passThrough }));
vi.mock('./context/ChartContext', () => ({ ChartProvider: passThrough }));
vi.mock('./context/RealtimeTradingSyncContext', () => ({ RealtimeTradingSyncProvider: passThrough }));
vi.mock('./context/OptimisticOrderOverridesContext', () => ({ OptimisticOrderOverridesProvider: passThrough }));
vi.mock('./components/KeyboardShortcutDispatcher', () => ({ KeyboardShortcutDispatcher: () => null }));
vi.mock('./components/Help/KeyboardShortcutHelpDialog', () => ({ KeyboardShortcutHelpDialog: () => null }));
vi.mock('./components/Toast/ToastShelf', () => ({ ToastShelf: () => null }));
vi.mock('./components/Update/UpdateNotification', () => ({ UpdateNotification: () => null }));
vi.mock('./components/Layout/MainLayout', () => ({ MainLayout: () => <div data-testid="main-layout" /> }));
vi.mock('./hooks/useGlobalKeyboardShortcuts', () => ({ useGlobalKeyboardShortcuts: vi.fn() }));
vi.mock('./hooks/useBackendWallet', () => ({ useBackendWallet: () => ({ wallets: [] }) }));
vi.mock('./hooks/useKlinePagination', () => ({ useKlinePagination: () => ({ allKlines: [], refetch: vi.fn() }) }));
vi.mock('./hooks/useKlineLiveStream', () => ({ useKlineLiveStream: () => ({ displayKlines: [] }) }));
vi.mock('./hooks/useChartData', () => ({ useChartData: vi.fn() }));
vi.mock('./hooks/useCustomSymbolsOnSpot', () => ({ useCustomSymbolsOnSpot: vi.fn() }));
vi.mock('./hooks/useOrderNotifications', () => ({ useOrderNotifications: vi.fn() }));
vi.mock('./hooks/useSetupToasts', () => ({ useSetupToasts: vi.fn() }));
vi.mock('./hooks/useAutoActivateDefaultIndicators', () => ({ useAutoActivateDefaultIndicators: vi.fn() }));
vi.mock('./store/currencyStore', () => ({ useCurrencyAutoRefresh: vi.fn() }));
vi.mock('./hooks/useLayoutSync', () => ({
  useLayoutSync: () => ({
    effectiveSymbol: 'BTCUSDT',
    effectiveMarketType: 'FUTURES',
    effectiveTimeframe: '1h',
    handleSymbolChange: changeHandler,
    handleTimeframeChange: changeHandler,
    handleChartTypeChange: changeHandler,
    handleMarketTypeChange: changeHandler,
  }),
}));

import App from './App';
import { usePatternStore } from './store/patternStore';

beforeEach(() => {
  usePatternStore.setState({ enabledIdsByPanelId: {} });
});

describe('App first run', () => {
  it('leaves every candle pattern disabled on the seeded layouts of a new user', async () => {
    const { getByTestId } = render(<App />);
    await waitFor(() => expect(getByTestId('main-layout')).toBeInTheDocument());
    expect(usePatternStore.getState().enabledIdsByPanelId).toEqual({});
  });
});
