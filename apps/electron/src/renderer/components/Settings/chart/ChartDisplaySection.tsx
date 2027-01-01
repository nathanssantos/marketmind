import { FormSection } from '@renderer/components/ui';
import { useChartPref, useTradingPref } from '@renderer/store/preferencesStore';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingSwitchRow } from '../SettingSwitchRow';

interface ChartSwitch {
  prefKey: string;
  isOnByDefault: boolean;
  labelKey: string;
  helperKey?: string;
  testId: string;
}

const CHART_ELEMENT_SWITCHES: ChartSwitch[] = [
  { prefKey: 'showGrid', isOnByDefault: true, labelKey: 'chart.controls.grid', testId: 'chart-show-grid' },
  { prefKey: 'showCurrentPriceLine', isOnByDefault: true, labelKey: 'chart.controls.currentPrice', testId: 'chart-show-current-price' },
  { prefKey: 'showCrosshair', isOnByDefault: true, labelKey: 'chart.controls.crosshair', testId: 'chart-show-crosshair' },
  { prefKey: 'stackPriceTags', isOnByDefault: true, labelKey: 'chart.controls.stackPriceTags', helperKey: 'chart.controls.stackPriceTagsHelper', testId: 'chart-stack-price-tags' },
  { prefKey: 'chartFlipped', isOnByDefault: false, labelKey: 'chart.controls.flipVertical', helperKey: 'chart.controls.flipVerticalHelper', testId: 'chart-flipped' },
];

const BREAKEVEN_LINES_SWITCH: ChartSwitch = {
  prefKey: 'showBreakevenLines',
  isOnByDefault: false,
  labelKey: 'chart.controls.showBreakevenLines',
  helperKey: 'chart.controls.showBreakevenLinesHelper',
  testId: 'chart-show-breakeven-lines',
};

const ChartSwitchRow = ({ prefKey, isOnByDefault, labelKey, helperKey, testId }: ChartSwitch): ReactElement => {
  const { t } = useTranslation();
  const [isOn, setIsOn] = useChartPref<boolean>(prefKey, isOnByDefault);

  return (
    <SettingSwitchRow
      label={t(labelKey)}
      helper={helperKey && t(helperKey)}
      checked={isOn}
      onCheckedChange={setIsOn}
      size="sm"
      testId={testId}
    />
  );
};

export const ChartDisplaySection = (): ReactElement => {
  const { t } = useTranslation();
  const [skipMarketConfirm, setSkipMarketConfirm] = useTradingPref<boolean>('ticketSkipMarketConfirm', false);
  const [liquidityColorMode, setLiquidityColorMode] = useChartPref<'colored' | 'intensity'>('liquidityColorMode', 'colored');

  return (
    <FormSection title={t('settings.chart.displayOptions')}>
      <SettingSwitchRow
        label={t('settings.chart.skipMarketConfirm')}
        helper={t('settings.chart.skipMarketConfirmHelper')}
        checked={skipMarketConfirm}
        onCheckedChange={setSkipMarketConfirm}
        size="sm"
        testId="chart-skip-market-confirm"
      />
      {CHART_ELEMENT_SWITCHES.map((chartSwitch) => <ChartSwitchRow key={chartSwitch.prefKey} {...chartSwitch} />)}
      <SettingSwitchRow
        label={t('settings.chart.liquidityIntensity')}
        helper={t('settings.chart.liquidityIntensityHelper')}
        checked={liquidityColorMode === 'intensity'}
        onCheckedChange={(checked) => setLiquidityColorMode(checked ? 'intensity' : 'colored')}
        size="sm"
        testId="chart-liquidity-intensity"
      />
      <ChartSwitchRow {...BREAKEVEN_LINES_SWITCH} />
    </FormSection>
  );
};
