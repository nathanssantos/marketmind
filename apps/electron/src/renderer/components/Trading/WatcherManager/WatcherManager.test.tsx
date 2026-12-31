import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { MarketType } from '@marketmind/types';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { calls, state, toastError } = vi.hoisted(() => ({
  toastError: vi.fn(),
  calls: {
    startWatchersBulk: vi.fn().mockResolvedValue(undefined),
    stopWatcher: vi.fn().mockResolvedValue(undefined),
    stopAllWatchers: vi.fn().mockResolvedValue(undefined),
    emergencyStop: vi.fn().mockResolvedValue({ success: true }),
    triggerRotation: vi.fn().mockResolvedValue(undefined),
    handleTradingModeChange: vi.fn(),
    handleConfigUpdate: vi.fn(),
  },
  state: { wallet: { id: 'w1', name: 'Mine' } as { id: string; name: string } | null },
}));

vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ error: toastError }) }));
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: state.wallet }) }));
vi.mock('@renderer/hooks/useTradingProfiles', () => ({ useTradingProfiles: () => ({ profiles: [], getProfileById: vi.fn() }) }));
vi.mock('@renderer/hooks/useDebounce', () => ({ useDebounce: <T,>(value: T) => value }));
vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({
  useBackendAutoTrading: () => ({
    ...calls,
    watcherStatus: { active: true, activeWatchers: [{ watcherId: '1', symbol: 'BTCUSDT', interval: '1h' }], persistedWatchers: 1 },
  }),
  useRotationStatus: () => ({ rotationStatus: { isActive: false, nextRotation: null }, isLoadingRotationStatus: false }),
  useTriggerRotation: () => ({ triggerRotation: calls.triggerRotation, isTriggeringRotation: false }),
  useCapitalLimits: (_walletId: string, marketType: MarketType) => ({ formatCapitalTooltip: () => `capital ${marketType}` }),
  useFilteredSymbolsForQuickStart: () => ({
    filteredSymbols: ['BTCUSDT', 'ETHUSDT'], maxAffordableWatchers: 9, isLoadingFiltered: false,
  }),
}));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    autoTrading: {
      getBtcTrendStatus: { useQuery: () => ({ data: undefined }) },
      getBatchFundingRates: { useQuery: () => ({ data: undefined }) },
    },
  },
}));
vi.mock('./hooks/useWatcherConfig', () => ({
  useWatcherConfig: () => ({
    config: { tradingMode: 'auto', enableAutoRotation: true },
    isSaving: false,
    handleTradingModeChange: calls.handleTradingModeChange,
    handleConfigUpdate: calls.handleConfigUpdate,
    handleDirectionModeChange: vi.fn(),
    handleAutoRotationToggle: vi.fn(),
  }),
}));
vi.mock('./TradingConfigSections', () => ({ TradingConfigSections: () => null }));
vi.mock('./WatchersList', () => ({
  WatchersList: ({ onAddWatcher, onStopWatcher, onStopAll }: {
    onAddWatcher: () => void;
    onStopWatcher: (symbol: string, interval: string, marketType?: MarketType) => void;
    onStopAll: () => void;
  }) => (
    <>
      <button type="button" onClick={onAddWatcher}>add watcher</button>
      <button type="button" onClick={() => onStopWatcher('BTCUSDT', '1h', 'SPOT')}>stop one</button>
      <button type="button" onClick={onStopAll}>stop all</button>
    </>
  ),
}));
vi.mock('../AddWatcherDialog', () => ({
  AddWatcherDialog: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? <button type="button" onClick={onClose}>close add dialog</button> : null,
}));
vi.mock('../DynamicSymbolRankings', () => ({
  DynamicSymbolRankings: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? <button type="button" onClick={onClose}>close rankings</button> : null,
}));
vi.mock('@renderer/components/Chart/TimeframeSelector', () => ({
  TimeframeSelector: ({ onTimeframeChange }: { onTimeframeChange: (timeframe: string) => void }) => (
    <button type="button" onClick={() => onTimeframeChange('4h')}>use 4h</button>
  ),
}));

import { WatcherManager } from './index';

const renderManager = () => render(
  <ChakraProvider value={defaultSystem}>
    <WatcherManager />
  </ChakraProvider>,
);

describe('WatcherManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.wallet = { id: 'w1', name: 'Mine' };
  });

  it('asks for a wallet', () => {
    state.wallet = null;
    renderManager();
    expect(screen.getByText('tradingProfiles.noWallet')).toBeInTheDocument();
  });

  it('starts the quick selection with the chosen market and interval', async () => {
    renderManager();
    expect(screen.getByTitle('capital FUTURES')).toBeInTheDocument();
    fireEvent.click(screen.getByText('trading.wallets.marketSpot'));
    fireEvent.click(screen.getByText('use 4h'));
    expect(screen.getByTitle('capital SPOT').parentElement?.querySelector('input')).toHaveAttribute('max', '9');
    fireEvent.click(screen.getByText('tradingProfiles.dynamicSelection.quickStartButton'));
    await waitFor(() => expect(calls.startWatchersBulk).toHaveBeenCalledWith(['BTCUSDT', 'ETHUSDT'], '4h', undefined, 'SPOT', 20));
  });

  it('asks before it stops everything and hides the question afterwards', async () => {
    renderManager();
    fireEvent.click(screen.getByText('tradingProfiles.emergencyStop.button'));
    expect(calls.emergencyStop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('tradingProfiles.emergencyStop.confirm'));
    expect(await screen.findByText('tradingProfiles.emergencyStop.button')).toBeInTheDocument();
    expect(calls.emergencyStop).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a start', 'startWatchersBulk', 'tradingProfiles.dynamicSelection.quickStartButton', 'startFailed'],
    ['the stop of one watcher', 'stopWatcher', 'stop one', 'stopFailed'],
    ['the stop of all watchers', 'stopAllWatchers', 'stop all', 'stopFailed'],
    ['a rotation', 'triggerRotation', 'tradingProfiles.dynamicSelection.triggerNow', 'rotationFailed'],
  ] as const)('says why %s was refused', async (_action, call, button, failure) => {
    calls[call].mockRejectedValueOnce(new Error('offline'));
    renderManager();
    fireEvent.click(screen.getByText(button));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(`tradingProfiles.watchers.${failure}`, 'offline'));
  });

  it('opens and closes the dialogs to add a watcher and to see the rankings', () => {
    renderManager();
    fireEvent.click(screen.getByText('add watcher'));
    fireEvent.click(screen.getByText('close add dialog'));
    expect(screen.queryByText('close add dialog')).toBeNull();
    fireEvent.click(screen.getByText('tradingProfiles.dynamicSelection.viewRankings'));
    fireEvent.click(screen.getByText('close rankings'));
    expect(screen.queryByText('close rankings')).toBeNull();
  });

  it('stops one watcher, stops them all and rotates now', () => {
    renderManager();
    fireEvent.click(screen.getByText('stop one'));
    expect(calls.stopWatcher).toHaveBeenCalledWith('BTCUSDT', '1h', 'SPOT');
    fireEvent.click(screen.getByText('stop all'));
    expect(calls.stopAllWatchers).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('tradingProfiles.dynamicSelection.triggerNow'));
    expect(calls.triggerRotation).toHaveBeenCalledTimes(1);
  });
});
