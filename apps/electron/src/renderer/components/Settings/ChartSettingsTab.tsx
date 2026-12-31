import { Stack } from '@chakra-ui/react';
import { Button, Field, FormSection, Select } from '@renderer/components/ui';
import { DEFAULT_CHART_APPEARANCE } from '@renderer/constants/defaults';
import { useChartPref } from '@renderer/store/preferencesStore';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuRefreshCw } from 'react-icons/lu';
import { ChartAppearanceSections } from './chart/ChartAppearanceSections';
import { ChartDisplaySection } from './chart/ChartDisplaySection';
import { ChartPaletteSection } from './chart/ChartPaletteSection';
import { ChartTradingSection } from './chart/ChartTradingSection';

interface ChartSettingsTabProps {
  config: ChartAppearanceConfig;
  onConfigChange: (config: ChartAppearanceConfig) => void;
}

export const ChartSettingsTab = ({ config, onConfigChange }: ChartSettingsTabProps): ReactElement => {
  const { t } = useTranslation();
  const [chartType, setChartType] = useChartPref<'kline' | 'line'>('chartType', 'kline');

  return (
    <Stack gap={5}>
      <FormSection
        title={t('settings.chart.chartType')}
        description={t('settings.chart.defaultChartTypeHelper')}
        action={
          <Button variant="outline" size="2xs" onClick={() => onConfigChange(DEFAULT_CHART_APPEARANCE)}>
            <LuRefreshCw />
            {t('settings.resetToDefaults')}
          </Button>
        }
      >
        <Field label={t('settings.chart.defaultChartType')}>
          <Select
            value={chartType}
            onChange={(value) => setChartType(value as 'kline' | 'line')}
            options={[
              { value: 'kline', label: t('chart.controls.klineChart') },
              { value: 'line', label: t('chart.controls.lineChart') },
            ]}
            size="sm"
          />
        </Field>
      </FormSection>

      <ChartDisplaySection />
      <ChartPaletteSection />
      <ChartAppearanceSections config={config} onConfigChange={onConfigChange} />
      <ChartTradingSection />
    </Stack>
  );
};
