import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { startWatchersBulk, asked, market, toastError } = vi.hoisted(() => ({
  startWatchersBulk: vi.fn().mockResolvedValue(undefined),
  asked: vi.fn(),
  toastError: vi.fn(),
  market: { symbols: ['BTCUSDT', 'ETHUSDT', 'XUSDT'], max: 7 },
}));

vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({
  useBackendAutoTrading: () => ({ startWatchersBulk, isStartingWatchersBulk: false }),
  useCapitalLimits: () => ({ formatCapitalTooltip: () => 'capital info' }),
  useFilteredSymbolsForQuickStart: (query: unknown) => {
    asked(query);
    return { filteredSymbols: market.symbols, maxAffordableWatchers: market.max, isLoadingFiltered: false };
  },
}));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ error: toastError }) }));
vi.mock('@renderer/hooks/useActiveWallet', () => ({ useActiveWallet: () => ({ activeWallet: { id: 'w1' } }) }));
vi.mock('@renderer/hooks/useDebounce', () => ({ useDebounce: <T,>(value: T) => value }));
vi.mock('@renderer/hooks/useSaveAutoTradingConfig', () => ({ useSaveAutoTradingConfig: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    autoTrading: {
      getConfig: { useQuery: () => ({ data: { directionMode: 'auto', useFundingFilter: true, useBtcCorrelationFilter: true } }) },
      getBtcTrendStatus: { useQuery: () => ({ data: undefined }) },
      getBatchFundingRates: { useQuery: () => ({ data: [{ symbol: 'XUSDT', isExtreme: true }] }) },
    },
  },
}));
vi.mock('@renderer/context/GlobalActionsContext', () => ({ useGlobalActionsOptional: () => null }));
vi.mock('@renderer/components/Chart/TimeframeSelector', () => ({
  TimeframeSelector: ({ onTimeframeChange }: { onTimeframeChange: (timeframe: string) => void }) => (
    <button type="button" onClick={() => onTimeframeChange('4h')}>use 4h</button>
  ),
}));

import { StartWatchersDialog } from './StartWatchersDialog';

const renderDialog = () => {
  const onClose = vi.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <StartWatchersDialog isOpen onClose={onClose} />
    </ChakraProvider>,
  );
  return onClose;
};

const startButton = (): HTMLButtonElement =>
  screen.getByText('tradingProfiles.dynamicSelection.quickStartButton').closest('button') as HTMLButtonElement;

describe('StartWatchersDialog start', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    market.symbols = ['BTCUSDT', 'ETHUSDT', 'XUSDT'];
    market.max = 7;
  });

  it('starts the filtered symbols without the ones of extreme funding, then closes', async () => {
    const onClose = renderDialog();
    fireEvent.click(screen.getByText('use 4h'));
    fireEvent.click(startButton());

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(startWatchersBulk).toHaveBeenCalledWith(['BTCUSDT', 'ETHUSDT'], '4h', undefined, 'FUTURES', 20);
  });

  it('stays open and says why when the start is refused', async () => {
    startWatchersBulk.mockRejectedValueOnce(new Error('not enough capital'));
    const onClose = renderDialog();
    fireEvent.click(startButton());

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('tradingProfiles.watchers.startFailed', 'not enough capital'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks for the symbols of the chosen market and keeps the ones of extreme funding on spot', async () => {
    renderDialog();
    fireEvent.click(screen.getByText('trading.wallets.marketSpot'));
    expect(asked).toHaveBeenLastCalledWith({
      walletId: 'w1', marketType: 'SPOT', interval: expect.any(String), limit: 20, useBtcCorrelationFilter: true,
    });
    fireEvent.click(startButton());
    await waitFor(() => expect(startWatchersBulk).toHaveBeenCalledWith(market.symbols, expect.any(String), undefined, 'SPOT', 20));
  });

  it('cannot start without symbols', () => {
    market.symbols = [];
    renderDialog();
    expect(startButton().disabled).toBe(true);
  });

  it('says that the capital is not enough for one watcher', () => {
    market.max = 0;
    renderDialog();
    expect(screen.getByText('tradingProfiles.dynamicSelection.insufficientCapital')).toBeInTheDocument();
    expect(startButton().disabled).toBe(true);
  });
});
