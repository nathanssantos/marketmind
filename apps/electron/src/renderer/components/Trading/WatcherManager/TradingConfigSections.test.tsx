import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mutate, state } = vi.hoisted(() => ({
  mutate: vi.fn(),
  state: { config: {} as Record<string, unknown> },
}));

vi.mock('@renderer/hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }) }));
vi.mock('@renderer/store/preferencesStore', () => ({ useTradingPref: (_key: string, fallback: unknown) => [fallback, vi.fn()] }));
vi.mock('../SetupToggleSection', () => ({ SetupToggleSection: () => null }));
vi.mock('./OpportunityCostSection', () => ({ OpportunityCostSection: () => null }));
vi.mock('./PyramidingSection', () => ({ PyramidingSection: () => null }));
vi.mock('./PositionSizeSection', () => ({ PositionSizeSection: () => null }));
vi.mock('./EntrySettingsSection', () => ({ EntrySettingsSection: () => null }));
vi.mock('@renderer/components/Chart/TimeframeSelector', () => ({
  TimeframeSelector: ({ selectedTimeframe, onTimeframeChange, unsetOption }: {
    selectedTimeframe: string | null;
    onTimeframeChange: (timeframe: string) => void;
    unsetOption?: { label: string; onSelect: () => void };
  }) => (
    <>
      <span data-testid="interval">{selectedTimeframe ?? 'none'}</span>
      <button type="button" onClick={() => onTimeframeChange('4h')}>use 4h</button>
      <button type="button" onClick={unsetOption?.onSelect}>{unsetOption?.label}</button>
    </>
  ),
}));
vi.mock('@renderer/utils/trpc', () => ({
  trpc: {
    useUtils: () => ({ autoTrading: { getConfig: { invalidate: vi.fn(), cancel: vi.fn(), setData: vi.fn() } } }),
    autoTrading: {
      getConfig: { useQuery: () => ({ data: state.config }) },
      updateConfig: { useMutation: () => ({ mutate, isPending: false }) },
    },
  },
}));

import { useWatcherConfig } from './hooks/useWatcherConfig';
import { TradingConfigSections } from './TradingConfigSections';

const TRAILING = 'watcherManager.trailingStop';
const SETTINGS = 'settings.algorithmicAutoTrading';

const EditedSections = (): ReactElement => <TradingConfigSections editor={useWatcherConfig('w1')} walletId="w1" walletType="paper" />;

const renderSections = (config: Record<string, unknown>): void => {
  state.config = config;
  render(
    <ChakraProvider value={defaultSystem}>
      <EditedSections />
    </ChakraProvider>,
  );
};

const expectSaved = (changes: Record<string, unknown>): Promise<void> =>
  waitFor(() => expect(mutate).toHaveBeenCalledWith({ walletId: 'w1', ...changes }), { timeout: 3000 });

const controlOf = (label: string, selector: string): HTMLElement => {
  let block = screen.getByText(label).parentElement;
  while (block && !block.querySelector(selector)) block = block.parentElement;
  return block?.querySelector(selector) as HTMLElement;
};

const pick = async (label: string, option: string): Promise<void> => {
  fireEvent.click(controlOf(label, 'button[aria-haspopup="listbox"]'));
  const options = await screen.findAllByRole('option', { hidden: true });
  fireEvent.click(options.find(({ textContent }) => textContent?.includes(option)) as HTMLElement);
};

const stepRight = (label: string): void => {
  const slider = controlOf(label, '[role="slider"]');
  fireEvent.focus(slider);
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
};

describe('TradingConfigSections', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves the trailing ratios as text', async () => {
    renderSections({ trailingActivationPercentLong: '0.5', trailingDistancePercentShort: '0.2' });
    stepRight(`${TRAILING}.activationLong`);
    stepRight(`${TRAILING}.trailingDistanceShort`);
    await expectSaved({ trailingActivationPercentLong: '0.501', trailingDistancePercentShort: '0.201' });
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('saves the trailing modes and hides the ratio of a side activated by hand', async () => {
    renderSections({ trailingActivationModeLong: 'manual' });
    expect(screen.queryByText(`${TRAILING}.activationLong`)).toBeNull();
    expect(screen.getByText(`${TRAILING}.activationShort`)).toBeInTheDocument();
    fireEvent.click(screen.getAllByText(`${TRAILING}.modeManual`)[1] as HTMLElement);
    fireEvent.click(screen.getByText(`${TRAILING}.stopOffsetModeAuto`));
    await expectSaved({ trailingActivationModeShort: 'manual', trailingDistanceMode: 'auto' });
  });

  it('follows the interval of the trade until another one is chosen', async () => {
    renderSections({});
    expect(screen.getByTestId('interval')).toHaveTextContent('none');
    fireEvent.click(screen.getByText('use 4h'));
    await expectSaved({ trailingStopIndicatorInterval: '4h' });
    fireEvent.click(screen.getByText(`${TRAILING}.sameAsTrade`));
    await expectSaved({ trailingStopIndicatorInterval: null });
  });

  it('shows only the switch while the trailing stop is off', async () => {
    renderSections({ trailingStopEnabled: false });
    expect(screen.queryByText(`${TRAILING}.adaptiveMode`)).toBeNull();
    fireEvent.click(controlOf(`${TRAILING}.enabled`, 'input'));
    await expectSaved({ trailingStopEnabled: true });
  });

  it('saves the target and stop modes', async () => {
    renderSections({ tpCalculationMode: 'fibonacci' });
    await pick(`${SETTINGS}.tpMode.swingRange.title`, `${SETTINGS}.tpMode.swingRange.extended`);
    await pick(`${SETTINGS}.tpMode.fibonacciLevel.titleLong`, '261.8%');
    await pick(`${SETTINGS}.tpMode.fibonacciLevel.titleShort`, '100%');
    await pick(`${SETTINGS}.stopMode.label`, `${SETTINGS}.stopMode.nearestSwing`);
    await pick(`${SETTINGS}.tpMode.calculationLabel`, `${SETTINGS}.tpMode.default`);
    await waitFor(() => expect(Object.assign({}, ...mutate.mock.calls.map(([sent]) => sent as object))).toEqual({
      walletId: 'w1',
      fibonacciSwingRange: 'extended',
      fibonacciTargetLevelLong: '2.618',
      fibonacciTargetLevelShort: '1',
      initialStopMode: 'nearest_swing',
      tpCalculationMode: 'default',
    }), { timeout: 3000 });
  });

  it('starts the targets from the shared level when a side has none', () => {
    renderSections({ tpCalculationMode: 'fibonacci', fibonacciTargetLevel: '2', fibonacciTargetLevelShort: '1.272' });
    expect(controlOf(`${SETTINGS}.tpMode.fibonacciLevel.titleLong`, 'button[aria-haspopup="listbox"]')).toHaveTextContent('200%');
    expect(controlOf(`${SETTINGS}.tpMode.fibonacciLevel.titleShort`, 'button[aria-haspopup="listbox"]')).toHaveTextContent('127.2%');
  });

  it.each([
    ['mtf', 'useMtfFilter'],
    ['btcCorrelation', 'useBtcCorrelationFilter'],
    ['marketRegime', 'useMarketRegimeFilter'],
    ['trend', 'useTrendFilter'],
    ['direction', 'useDirectionFilter'],
    ['momentumTiming', 'useMomentumTimingFilter'],
    ['stochastic', 'useStochasticFilter'],
    ['stochasticRecovery', 'useStochasticRecoveryFilter'],
    ['stochasticHtf', 'useStochasticHtfFilter'],
    ['stochasticRecoveryHtf', 'useStochasticRecoveryHtfFilter'],
    ['adx', 'useAdxFilter'],
    ['volume', 'useVolumeFilter'],
    ['funding', 'useFundingFilter'],
    ['confluence', 'useConfluenceScoring'],
    ['choppiness', 'useChoppinessFilter'],
    ['session', 'useSessionFilter'],
    ['bollingerSqueeze', 'useBollingerSqueezeFilter'],
    ['vwap', 'useVwapFilter'],
    ['supertrend', 'useSuperTrendFilter'],
  ])('turns the %s filter on', async (filter, field) => {
    renderSections({ trailingStopEnabled: false });
    fireEvent.click(controlOf(`${SETTINGS}.filters.${filter}.title`, 'input'));
    await expectSaved({ [field]: true });
  });

  it('offers the exceptions of the direction filter while it is on', async () => {
    renderSections({ trailingStopEnabled: false, useDirectionFilter: true });
    fireEvent.click(controlOf(`${SETTINGS}.filters.direction.enableLongInBear`, 'input'));
    fireEvent.click(controlOf(`${SETTINGS}.filters.direction.enableShortInBull`, 'input'));
    await expectSaved({ enableLongInBearMarket: true, enableShortInBullMarket: true });
    expect(mutate).toHaveBeenCalledTimes(1);
  });
});
