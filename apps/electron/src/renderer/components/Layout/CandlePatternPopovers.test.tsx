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
vi.mock('@renderer/components/Patterns/PatternConfigDialog', () => ({ PatternConfigDialog: () => null }));
vi.mock('@renderer/hooks/useUserPatterns', async () => {
  const { BUILTIN_PATTERNS } = await import('@marketmind/trading-core');
  const patterns = BUILTIN_PATTERNS.map((definition) => ({
    id: `user-${definition.id}`,
    patternId: definition.id,
    label: definition.label,
    definition,
    isCustom: false,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  }));
  const mutation = { mutateAsync: vi.fn(), isPending: false };
  return {
    useUserPatterns: () => ({
      patterns,
      isLoading: false,
      create: mutation,
      update: mutation,
      duplicate: mutation,
      remove: mutation,
    }),
  };
});

import { useChartLayersStore } from '@renderer/store/chartLayersStore';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { usePatternStore } from '@renderer/store/patternStore';
import { LayersTogglePopover } from './LayersTogglePopover';
import { PatternTogglePopover } from './PatternTogglePopover';
import { chartLayerFlagsOf } from '../../../tests/chartLayerFlags';

const PANEL_ID = 'panel-1';

const openPopover = async (popover: 'layers' | 'patterns'): Promise<void> => {
  render(
    <ChakraProvider value={defaultSystem}>
      <ColorModeProvider>{popover === 'layers' ? <LayersTogglePopover /> : <PatternTogglePopover />}</ColorModeProvider>
    </ChakraProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: `chart.${popover}.configure` }));
  await screen.findAllByRole('checkbox', { hidden: true });
};

const getSwitch = (name: string): HTMLElement => screen.getByRole('checkbox', { name, hidden: true });
const isLayerOn = (): boolean => chartLayerFlagsOf(PANEL_ID).candlePatterns;

beforeEach(() => {
  useLayoutStore.setState({ focusedPanelId: PANEL_ID });
  useChartLayersStore.setState({ flagsByPanelId: {} });
  usePatternStore.setState({ enabledIdsByPanelId: {} });
});

describe('LayersTogglePopover', () => {
  it('shows the candle patterns switch off and the other layers on for a new panel', async () => {
    await openPopover('layers');
    expect(getSwitch('chart.layers.candlePatterns')).not.toBeChecked();
    expect(getSwitch('chart.layers.indicators')).toBeChecked();
  });

  it('shows the candle patterns switch on for a panel with saved patterns', async () => {
    usePatternStore.setState({ enabledIdsByPanelId: { [PANEL_ID]: ['user-hammer'] } });
    await openPopover('layers');
    expect(getSwitch('chart.layers.candlePatterns')).toBeChecked();
  });
});

describe('PatternTogglePopover', () => {
  it('starts with every pattern off on a new panel', async () => {
    await openPopover('patterns');
    for (const patternSwitch of screen.getAllByRole('checkbox', { hidden: true })) {
      expect(patternSwitch).not.toBeChecked();
    }
  });

  it('shows a pattern enabled on a new panel', async () => {
    await openPopover('patterns');
    fireEvent.click(getSwitch('Hammer'));
    await waitFor(() => expect(usePatternStore.getState().enabledIdsByPanelId[PANEL_ID]).toEqual(['user-hammer']));
    expect(isLayerOn()).toBe(true);
  });

  it('shows a pattern enabled after another layer was changed on the panel', async () => {
    useChartLayersStore.getState().toggleFlag(PANEL_ID, 'heatmap');
    expect(isLayerOn()).toBe(false);
    await openPopover('patterns');
    fireEvent.click(getSwitch('Hammer'));
    await waitFor(() => expect(isLayerOn()).toBe(true));
  });

  it('keeps a hidden layer hidden when a pattern is disabled', async () => {
    usePatternStore.setState({ enabledIdsByPanelId: { [PANEL_ID]: ['user-hammer', 'user-doji'] } });
    useChartLayersStore.getState().setFlag(PANEL_ID, 'candlePatterns', false);
    await openPopover('patterns');
    fireEvent.click(getSwitch('Hammer'));
    await waitFor(() => expect(usePatternStore.getState().enabledIdsByPanelId[PANEL_ID]).toEqual(['user-doji']));
    expect(isLayerOn()).toBe(false);
  });
});
