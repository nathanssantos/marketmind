import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { INDICATORS } = vi.hoisted(() => ({
  INDICATORS: [
    { id: 'u-rsi', catalogType: 'rsi', label: 'My RSI', params: { period: 14 } },
    { id: 'u-sma', catalogType: 'sma', label: 'My SMA', params: { period: 20 } },
  ],
}));

vi.mock('@renderer/services/trpc', () => ({
  trpc: {
    layout: {
      get: { query: vi.fn().mockResolvedValue(null) },
      save: { mutate: vi.fn().mockResolvedValue({ success: true }) },
    },
  },
}));
vi.mock('@renderer/hooks', () => ({ useUserIndicators: () => ({ indicators: INDICATORS }) }));
vi.mock('../Indicators/UserIndicatorDialogs', () => ({
  UserIndicatorDialogs: ({ dialog }: { dialog: { kind: string; indicator?: { id: string } } | null }) => (
    <output>{dialog ? `${dialog.kind} ${dialog.indicator?.id ?? ''}`.trim() : 'closed'}</output>
  ),
}));

import { useIndicatorStore } from '@renderer/store/indicatorStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { IndicatorTogglePopover } from './IndicatorTogglePopover';

const PANEL_ID = 'panel-1';

const openPopover = async (): Promise<void> => {
  render(
    <ChakraProvider value={defaultSystem}>
      <IndicatorTogglePopover triggerVariant="labeled" popoverPlacement="bottom-start" />
    </ChakraProvider>,
  );
  fireEvent.click(screen.getByLabelText('chart.indicators.configure'));
  await screen.findByText('My RSI');
};

const rowSwitch = (name: string): HTMLElement => screen.getByRole('checkbox', { name, hidden: true });
const shownOnPanel = (): string[] =>
  useIndicatorStore.getState().instances.filter(({ panelId }) => panelId === PANEL_ID).map(({ userIndicatorId }) => userIndicatorId);

describe('IndicatorTogglePopover', () => {
  beforeEach(() => {
    useLayoutStore.setState({ focusedPanelId: PANEL_ID });
    useIndicatorStore.setState({ instances: [] });
  });

  it('shows and hides an indicator on the focused chart only', async () => {
    await openPopover();
    expect(screen.getByText('0/2')).toBeInTheDocument();
    fireEvent.click(rowSwitch('My RSI'));
    await waitFor(() => expect(shownOnPanel()).toEqual(['u-rsi']));
    expect(screen.getByText('1/2')).toBeInTheDocument();
    fireEvent.click(rowSwitch('My RSI'));
    await waitFor(() => expect(shownOnPanel()).toEqual([]));
  });

  it('changes nothing without a focused chart', async () => {
    useLayoutStore.setState({ focusedPanelId: null });
    await openPopover();
    await act(async () => {
      fireEvent.click(rowSwitch('My SMA'));
      await Promise.resolve();
    });
    expect(useIndicatorStore.getState().instances).toEqual([]);
  });

  it('opens the dialogs to create, edit and delete', async () => {
    await openPopover();
    const dialog = screen.getByRole('status', { hidden: true });
    fireEvent.click(screen.getByText('settings.indicators.new'));
    expect(dialog).toHaveTextContent('create');
    fireEvent.click(screen.getAllByLabelText('common.edit')[0]!);
    expect(dialog).toHaveTextContent(/^edit u-/);
    fireEvent.click(screen.getAllByLabelText('common.delete')[0]!);
    expect(dialog).toHaveTextContent(/^delete u-/);
  });
});
