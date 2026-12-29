import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ColorModeProvider } from '@renderer/components/ui/color-mode';

vi.mock('@renderer/services/trpc', () => ({
  trpc: {
    layout: {
      get: { query: vi.fn().mockResolvedValue(null) },
      save: { mutate: vi.fn().mockResolvedValue({ success: true }) },
    },
  },
}));
const { CATALOG, useStrategyCatalog } = vi.hoisted(() => {
  const strategies = [
    { id: 'strong-candle-breakout', name: null, timeframes: ['4h'], hasArmingPrice: true },
    { id: 'hull-ma-trend', name: 'Hull MA Trend', timeframes: ['1d'], hasArmingPrice: false },
  ];
  return { CATALOG: strategies, useStrategyCatalog: vi.fn() };
});
vi.mock('@renderer/hooks/useStrategyName', () => ({
  useStrategyCatalog,
  useStrategyName: () => (strategyId: string) => strategyId,
}));

import { useChartLayersStore } from '@renderer/store/chartLayersStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { usePreferencesStore } from '@renderer/store/preferencesStore';
import { useStrategyStore } from '@renderer/store/strategyStore';
import { LayersTogglePopover } from './LayersTogglePopover';
import { StrategyTogglePopover } from './StrategyTogglePopover';

const PANEL_ID = 'panel-1';

const open = (popover: 'layers' | 'strategies'): void => {
  render(
    <ChakraProvider value={defaultSystem}>
      <ColorModeProvider>{popover === 'layers' ? <LayersTogglePopover /> : <StrategyTogglePopover />}</ColorModeProvider>
    </ChakraProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: `chart.${popover}.configure` }));
};

const findSwitch = (name: string): Promise<HTMLElement> => screen.findByRole('checkbox', { name, hidden: true });
const enabledIds = (): string[] | undefined => useStrategyStore.getState().enabledIdsByPanelId[PANEL_ID];

beforeEach(() => {
  useStrategyCatalog.mockReturnValue({ data: CATALOG, isLoading: false });
  useLayoutStore.setState({ focusedPanelId: PANEL_ID });
  useChartLayersStore.setState({ flagsByPanelId: {} });
  useStrategyStore.setState({ enabledIdsByPanelId: {} });
});

describe('StrategyTogglePopover', () => {
  it('starts with every strategy off, grouped by the chart where it appears', async () => {
    open('strategies');
    expect(await findSwitch('strong-candle-breakout')).not.toBeChecked();
    expect(await findSwitch('hull-ma-trend')).not.toBeChecked();
    expect(screen.getByText('chart.strategies.timeframes.4h')).toBeInTheDocument();
    expect(screen.getByText('chart.strategies.timeframes.1d')).toBeInTheDocument();
    expect(screen.getByText('0/2')).toBeInTheDocument();
  });

  it('turns a strategy on for the focused chart, shows the layer and saves the choice', async () => {
    const save = vi.fn();
    vi.spyOn(usePreferencesStore, 'getState').mockReturnValue({ ...usePreferencesStore.getState(), set: save });
    useChartLayersStore.getState().setFlag(PANEL_ID, 'setupMarkers', false);
    open('strategies');
    fireEvent.click(await findSwitch('strong-candle-breakout'));

    await waitFor(() => expect(enabledIds()).toEqual(['strong-candle-breakout']));
    expect(useChartLayersStore.getState().getFlags(PANEL_ID).setupMarkers).toBe(true);
    expect(save).toHaveBeenCalledWith('chart', 'strategiesByPanel', { [PANEL_ID]: ['strong-candle-breakout'] });
  });

  it('turns a strategy off without touching the layer', async () => {
    useStrategyStore.setState({ enabledIdsByPanelId: { [PANEL_ID]: ['hull-ma-trend'] } });
    useChartLayersStore.getState().setFlag(PANEL_ID, 'setupMarkers', false);
    open('strategies');
    fireEvent.click(await findSwitch('hull-ma-trend'));

    await waitFor(() => expect(enabledIds()).toEqual([]));
    expect(useChartLayersStore.getState().getFlags(PANEL_ID).setupMarkers).toBe(false);
  });

  it.each([null, undefined])('keeps the toolbar on screen when the server sends no list (%s)', (data) => {
    useStrategyCatalog.mockReturnValue({ data, isLoading: false });
    open('strategies');
    expect(screen.getByRole('button', { name: 'chart.strategies.configure' })).toBeInTheDocument();
  });

  it('asks for a focused chart when there is none', async () => {
    useLayoutStore.setState({ focusedPanelId: null });
    open('strategies');
    expect(await screen.findByText('chart.layers.noFocusedChart')).toBeInTheDocument();
  });
});

describe('strategies layer', () => {
  it('has its own switch in the layers menu', async () => {
    open('layers');
    fireEvent.click(await findSwitch('chart.layers.setupMarkers'));
    await waitFor(() => expect(useChartLayersStore.getState().getFlags(PANEL_ID).setupMarkers).toBe(false));
  });
});
