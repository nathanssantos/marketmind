import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { calls, state } = vi.hoisted(() => ({
  calls: { refetch: vi.fn(), saveScreener: vi.fn().mockResolvedValue(undefined), deleteScreener: vi.fn().mockResolvedValue(undefined) },
  state: { overrides: {} as Record<string, unknown> },
}));

vi.mock('../../hooks/useScreener', () => ({
  useScreener: () => ({
    results: { results: [], totalMatched: 0, totalSymbolsScanned: 10, executionTimeMs: 5 },
    isLoading: false,
    isFetching: false,
    error: null,
    presets: [{ id: 'p1', name: 'Oversold', description: '' }],
    indicators: [],
    savedScreeners: [{ id: 's1', name: 'My scan', config: { filters: [{ id: 'f9', indicator: 'ADX', operator: 'ABOVE', value: 25 }] } }],
    isSaving: false,
    isDeleting: false,
    ...calls,
    ...state.overrides,
  }),
}));
vi.mock('../../store/savePreference', () => ({ savePreferenceOnceHydrated: vi.fn() }));
vi.mock('./ScreenerResultsTable', () => ({
  ScreenerResultsTable: ({ onSort, onSymbolClick }: { onSort: (key: string) => void; onSymbolClick?: (symbol: string) => void }) => (
    <>
      <button type="button" onClick={() => onSort('rsi')}>sort by rsi</button>
      <button type="button" onClick={() => onSymbolClick?.('BTCUSDT')}>open btc</button>
    </>
  ),
}));
vi.mock('./FilterBuilder', () => ({ FilterBuilder: () => <span>filter builder</span> }));

import { useScreenerStore } from '../../store/screenerStore';
import { ScreenerDialog } from './ScreenerDialog';

const FILTER = { id: 'f1', indicator: 'RSI', operator: 'BELOW', value: 30 } as const;

const renderDialog = (onSymbolClick = vi.fn()) => {
  render(
    <ChakraProvider value={defaultSystem}>
      <ScreenerDialog onSymbolClick={onSymbolClick} />
    </ChakraProvider>,
  );
  return onSymbolClick;
};

const buttonOf = (label: string): HTMLButtonElement => screen.getByText(label).closest('button') as HTMLButtonElement;

const pick = async (shown: string, option: string): Promise<void> => {
  const trigger = [...document.querySelectorAll('button[aria-haspopup="listbox"]')].find(({ textContent }) => textContent?.startsWith(shown));
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await user.click(trigger as HTMLElement);
  const options = await screen.findAllByRole('option', { hidden: true });
  await user.click(options.find(({ textContent }) => textContent === option) as HTMLElement);
};

describe('ScreenerDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.overrides = {};
    useScreenerStore.setState({
      isScreenerOpen: true, activePresetId: null, customFilters: [], marketType: 'FUTURES', interval: '30m', sortBy: 'compositeScore', sortDirection: 'desc',
    });
  });

  it('cannot save before a filter or a preset is chosen', () => {
    renderDialog();
    expect(buttonOf('screener.actions.save').disabled).toBe(true);
  });

  it('drops the own filters when a preset is chosen and brings the builder back with none', () => {
    useScreenerStore.setState({ customFilters: [FILTER] });
    renderDialog();
    fireEvent.click(screen.getByText('screener.presets.names.p1'));
    expect(useScreenerStore.getState()).toMatchObject({ activePresetId: 'p1', customFilters: [] });
    expect(screen.queryByText('filter builder')).toBeNull();
    fireEvent.click(screen.getByText('screener.presets.custom'));
    expect(useScreenerStore.getState().activePresetId).toBeNull();
    expect(screen.getByText('filter builder')).toBeInTheDocument();
  });

  it('loads a saved screener as own filters', () => {
    useScreenerStore.setState({ activePresetId: 'p1' });
    renderDialog();
    fireEvent.click(screen.getByLabelText('screener.saved.load'));
    expect(useScreenerStore.getState()).toMatchObject({ activePresetId: null, customFilters: [{ id: 'f9' }] });
    fireEvent.click(screen.getByLabelText('common.delete'));
    expect(calls.deleteScreener).toHaveBeenCalledWith('s1');
  });

  it('changes the market and the interval of the scan', async () => {
    renderDialog();
    await pick('trading.wallets.marketFutures', 'trading.wallets.marketSpot');
    await pick('30m', '4h');
    expect(useScreenerStore.getState()).toMatchObject({ marketType: 'SPOT', interval: '4h' });
  });

  it('sorts, opens a symbol, scans again and closes', async () => {
    const onSymbolClick = renderDialog();
    fireEvent.click(screen.getByText('sort by rsi'));
    expect(useScreenerStore.getState()).toMatchObject({ sortBy: 'rsi', sortDirection: 'desc' });
    fireEvent.click(screen.getByText('open btc'));
    expect(onSymbolClick).toHaveBeenCalledWith('BTCUSDT', 'FUTURES');
    fireEvent.click(buttonOf('screener.actions.refresh'));
    expect(calls.refetch).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector('[data-part="close-trigger"]') as HTMLElement);
    await waitFor(() => expect(useScreenerStore.getState().isScreenerOpen).toBe(false));
  });

  it('asks for a name before it saves', async () => {
    useScreenerStore.setState({ customFilters: [FILTER] });
    renderDialog();
    fireEvent.click(buttonOf('screener.actions.save'));
    fireEvent.change(await screen.findByTestId('save-screener-name-input'), { target: { value: 'Dips' } });
    fireEvent.click(screen.getByText('screener.dialogs.saveScreener.submit'));
    await waitFor(() => expect(calls.saveScreener).toHaveBeenCalledWith('Dips'));
  });

  it('shows the failure of the scan', () => {
    state.overrides = { error: { message: 'x' }, results: undefined };
    renderDialog();
    expect(screen.getByText('screener.error')).toBeInTheDocument();
    expect(screen.queryByText('screener.footer.results')).toBeNull();
  });
});
