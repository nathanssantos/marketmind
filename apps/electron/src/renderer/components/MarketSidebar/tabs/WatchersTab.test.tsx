import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ColorModeContext } from '@renderer/components/ui/color-mode-context';

const { backend, saveConfig, toastError } = vi.hoisted(() => ({
  toastError: vi.fn(),
  saveConfig: vi.fn(),
  backend: { current: {} as Record<string, unknown> },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@renderer/hooks/useBackendAuth', () => ({ useBackendAuth: () => ({ currentUser: { id: 1 } }) }));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ error: toastError }) }));
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: 'wallet-1' } }) }));
vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({ useBackendAutoTrading: () => backend.current }));
vi.mock('@renderer/hooks/useSignalSuggestions', () => ({
  useSignalSuggestions: () => ({ suggestions: [], isLoading: false }),
}));
vi.mock('@renderer/hooks/useTradingProfiles', () => ({
  useTradingProfiles: () => ({ profiles: [], assignToWatcher: vi.fn() }),
}));
vi.mock('@renderer/components/Trading/StartWatchersDialog', () => ({ StartWatchersDialog: () => null }));
vi.mock('@renderer/hooks/useSaveAutoTradingConfig', () => ({
  useSaveAutoTradingConfig: () => ({ mutate: saveConfig, isPending: false }),
}));

import { WatchersTab } from './WatchersTab';

const WATCHERS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'].map((symbol) => ({
  watcherId: `wallet-1-${symbol}`,
  symbol,
  interval: '1d',
  marketType: 'FUTURES' as const,
}));

const renderTab = (data: Record<string, unknown>) => {
  backend.current = data;
  render(
    <ChakraProvider value={defaultSystem}>
      <ColorModeContext.Provider value={{ colorMode: 'dark', setColorMode: vi.fn(), toggleColorMode: vi.fn() }}>
        <WatchersTab />
      </ColorModeContext.Provider>
    </ChakraProvider>,
  );
};

describe('WatchersTab', () => {
  it('ends the auto-trade size at the limit of the wallet', () => {
    renderTab({ config: { positionSizePercent: '50', maxPositionSize: '15' } });

    const slider = screen.getByRole('slider', { hidden: true });
    expect(slider).toHaveAttribute('aria-valuemax', '15');
    expect(slider).toHaveAttribute('aria-valuenow', '15');
    expect(screen.getByText('15%')).toBeInTheDocument();
  });

  it('counts only the watchers that run, and still lists the stored ones', () => {
    renderTab({ watcherStatus: { active: false, watchers: 0, activeWatchers: WATCHERS, persistedWatchers: WATCHERS.length } });

    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('ETHUSDT')).toBeInTheDocument();
  });

  it('saves the auto-trade size of the slider', async () => {
    renderTab({ config: { positionSizePercent: '5', maxPositionSize: '15' } });
    const slider = screen.getByRole('slider', { hidden: true });
    fireEvent.focus(slider);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });

    await waitFor(() => expect(saveConfig).toHaveBeenCalledWith({ walletId: 'wallet-1', positionSizePercent: expect.any(String) }));
  });

  it('stops every watcher', () => {
    const stopAllWatchers = vi.fn().mockResolvedValue(undefined);
    renderTab({ stopAllWatchers, watcherStatus: { active: true, watchers: 3, activeWatchers: WATCHERS, persistedWatchers: 0 } });
    fireEvent.click(screen.getByText('marketSidebar.watchers.stopAll'));

    expect(stopAllWatchers).toHaveBeenCalledTimes(1);
  });

  it('says why the watchers could not be stopped', async () => {
    const stopAllWatchers = vi.fn().mockRejectedValue(new Error('offline'));
    renderTab({ stopAllWatchers, watcherStatus: { active: true, watchers: 3, activeWatchers: WATCHERS, persistedWatchers: 0 } });
    fireEvent.click(screen.getByText('marketSidebar.watchers.stopAll'));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('tradingProfiles.watchers.stopFailed', 'offline'));
  });
});
