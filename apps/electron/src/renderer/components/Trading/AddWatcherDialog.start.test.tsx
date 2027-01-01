import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import type { MarketType, TradingProfile } from '@marketmind/types';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { startWatcher, startWatchersBulk, toastError } = vi.hoisted(() => ({
  toastError: vi.fn(),
  startWatcher: vi.fn().mockResolvedValue(undefined),
  startWatchersBulk: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@renderer/hooks/useBackendAutoTrading', () => ({
  useBackendAutoTrading: () => ({ startWatcher, startWatchersBulk, isStartingWatcher: false, isStartingWatchersBulk: false }),
}));
vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ error: toastError }) }));
vi.mock('../SymbolSelector/SymbolSelector', () => ({
  SymbolSelector: ({ value, onChange }: { value: string; onChange: (symbol: string, marketType?: MarketType) => void }) => (
    <>
      <span data-testid="symbol">{value}</span>
      <button type="button" onClick={() => onChange(' ethusdt ', 'SPOT')}>choose spot eth</button>
    </>
  ),
}));
vi.mock('../Chart/TimeframeSelector', () => ({
  TimeframeSelector: ({ selectedTimeframe, onTimeframeChange }: { selectedTimeframe: string; onTimeframeChange: (timeframe: string) => void }) => (
    <button type="button" onClick={() => onTimeframeChange('4h')}>{`interval ${selectedTimeframe}`}</button>
  ),
}));
vi.mock('./BulkSymbolSelector', () => ({
  BulkSymbolSelector: ({ selectedSymbols, onSymbolsChange, marketType, onMarketTypeChange }: {
    selectedSymbols: string[];
    onSymbolsChange: (symbols: string[]) => void;
    marketType: MarketType;
    onMarketTypeChange: (marketType: MarketType) => void;
  }) => (
    <>
      <span data-testid="bulk">{`${marketType}:${selectedSymbols.join(',')}`}</span>
      <button type="button" onClick={() => onSymbolsChange(['AUSDT', 'BUSDT'])}>choose two</button>
      <button type="button" onClick={() => onMarketTypeChange('SPOT')}>choose spot</button>
    </>
  ),
}));

import { AddWatcherDialog } from './AddWatcherDialog';

const PROFILES = [
  { id: 'p1', name: 'Calm', isDefault: true },
  { id: 'p2', name: 'Bold', isDefault: false },
] as TradingProfile[];

const renderDialog = (profiles = PROFILES) => {
  const onClose = vi.fn();
  render(
    <ChakraProvider value={defaultSystem}>
      <AddWatcherDialog isOpen onClose={onClose} walletId="w1" profiles={profiles} />
    </ChakraProvider>,
  );
  return onClose;
};

const chooseOwnProfile = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('checkbox', { hidden: true }));
  await screen.findByText('tradingProfiles.watchers.profile');
};

describe('AddWatcherDialog start', () => {
  beforeEach(() => vi.clearAllMocks());

  it('starts one watcher with the chosen symbol, market and interval, then starts over', async () => {
    const onClose = renderDialog();
    fireEvent.click(screen.getByText('choose spot eth'));
    expect(screen.queryByText('tradingProfiles.watchers.futuresWarning')).toBeNull();
    fireEvent.click(screen.getByText(/^interval/));
    fireEvent.click(screen.getByText('tradingProfiles.watchers.start'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(startWatcher).toHaveBeenCalledWith('ETHUSDT', '4h', undefined, 'SPOT');
    expect(screen.getByTestId('symbol')).toHaveTextContent('BTCUSDT');
    expect(screen.getByText('interval 1h')).toBeInTheDocument();
    expect(screen.getByText('tradingProfiles.watchers.futuresWarning')).toBeInTheDocument();
  });

  it('stays open and says why when the start is refused', async () => {
    startWatcher.mockRejectedValueOnce(new Error('not enough capital'));
    const onClose = renderDialog();
    fireEvent.click(screen.getByText('tradingProfiles.watchers.start'));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('tradingProfiles.watchers.startFailed', 'not enough capital'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('starts with the profile chosen for these watchers', async () => {
    renderDialog();
    await chooseOwnProfile();
    fireEvent.click(document.querySelector('button[aria-haspopup="listbox"]') as HTMLElement);
    const options = await screen.findAllByRole('option', { hidden: true });
    expect(options.map(({ textContent }) => textContent)).toEqual([
      'tradingProfiles.watchers.selectProfile', 'Calm (common.default)', 'Bold',
    ]);
    fireEvent.click(options[2] as HTMLElement);
    fireEvent.click(screen.getByText('tradingProfiles.watchers.start'));

    await waitFor(() => expect(startWatcher).toHaveBeenCalledWith('BTCUSDT', '1h', 'p2', 'FUTURES'));
  });

  it('says that there is no profile to choose from', async () => {
    renderDialog([]);
    await chooseOwnProfile();
    expect(screen.getByText('tradingProfiles.watchers.noProfiles')).toBeInTheDocument();
  });

  it('starts every symbol of the bulk list', async () => {
    const onClose = renderDialog();
    fireEvent.click(screen.getByText('tradingProfiles.watchers.bulkMode'));
    expect(screen.getByText('tradingProfiles.watchers.startBulk').closest('button')?.disabled).toBe(true);
    fireEvent.click(screen.getByText('choose two'));
    fireEvent.click(screen.getByText('tradingProfiles.watchers.startBulk'));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(startWatchersBulk).toHaveBeenCalledWith(['AUSDT', 'BUSDT'], '1h', undefined, 'FUTURES');
  });

  it('empties the bulk list when the market changes', () => {
    renderDialog();
    fireEvent.click(screen.getByText('tradingProfiles.watchers.bulkMode'));
    fireEvent.click(screen.getByText('choose two'));
    expect(screen.getByTestId('bulk')).toHaveTextContent('FUTURES:AUSDT,BUSDT');
    fireEvent.click(screen.getByText('choose spot'));
    expect(screen.getByTestId('bulk').textContent).toBe('SPOT:');
  });
});
