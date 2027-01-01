import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { ColorModeProvider } from '@renderer/components/ui';
import { DEFAULT_CHART_APPEARANCE } from '@renderer/constants/defaults';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChartSettingsTab } from './ChartSettingsTab';

const { setPref } = vi.hoisted(() => ({ setPref: vi.fn() }));

vi.mock('@renderer/store/preferencesStore', () => {
  const prefHook = (category: string) => (key: string, defaultValue: unknown) => [
    defaultValue,
    (value: unknown) => { setPref(category, key, value); },
  ];
  return { useChartPref: prefHook('chart'), useUIPref: prefHook('ui'), useTradingPref: prefHook('trading') };
});

const onConfigChange = vi.fn();

const renderTab = () => {
  render(
    <ChakraProvider value={defaultSystem}>
      <ColorModeProvider>
        <ChartSettingsTab config={DEFAULT_CHART_APPEARANCE} onConfigChange={onConfigChange} />
      </ColorModeProvider>
    </ChakraProvider>,
  );
};

const switchInput = (testId: string): HTMLElement => {
  const input = screen.getByTestId(testId).querySelector('input');
  if (!input) throw new Error(`${testId} has no input`);
  return input;
};

describe('ChartSettingsTab preferences', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['chart-skip-market-confirm', 'trading', 'ticketSkipMarketConfirm', true],
    ['chart-show-grid', 'chart', 'showGrid', false],
    ['chart-show-current-price', 'chart', 'showCurrentPriceLine', false],
    ['chart-show-crosshair', 'chart', 'showCrosshair', false],
    ['chart-stack-price-tags', 'chart', 'stackPriceTags', false],
    ['chart-flipped', 'chart', 'chartFlipped', true],
    ['chart-liquidity-intensity', 'chart', 'liquidityColorMode', 'intensity'],
    ['chart-show-breakeven-lines', 'chart', 'showBreakevenLines', true],
  ])('saves the opposite of the default when %s is switched', async (testId, category, key, value) => {
    renderTab();

    fireEvent.click(switchInput(testId));

    await waitFor(() => { expect(setPref.mock.calls).toEqual([[category, key, value]]); });
  });

  it('saves the chosen palette', () => {
    renderTab();

    fireEvent.click(screen.getByTestId('chart-palette-binance'));

    expect(setPref.mock.calls).toEqual([['chart', 'chartColorPalette', 'binance']]);
  });

  it('saves a positive risk warning threshold and ignores anything else', () => {
    renderTab();
    const input = screen.getByTestId('chart-risk-warning-threshold');

    for (const value of ['0', '', '4.5']) fireEvent.change(input, { target: { value } });

    expect(setPref.mock.calls).toEqual([['ui', 'riskWarningThresholdPct', 4.5]]);
  });

  it('waits for the typing to stop before saving a dimension', () => {
    vi.useFakeTimers();
    renderTab();
    const [rightMargin] = screen.getAllByRole('spinbutton');
    if (!rightMargin) throw new Error('no number field');

    fireEvent.change(rightMargin, { target: { value: '90' } });
    fireEvent.change(rightMargin, { target: { value: '95' } });
    expect(onConfigChange).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(300); });

    expect(onConfigChange.mock.calls).toEqual([[{ ...DEFAULT_CHART_APPEARANCE, rightMargin: 95 }]]);
  });
});
