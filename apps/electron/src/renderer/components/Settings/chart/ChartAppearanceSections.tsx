import { HStack, Stack } from '@chakra-ui/react';
import { Field, FormSection, NumberInput, Select } from '@renderer/components/ui';
import { useDebounceCallback } from '@renderer/hooks/useDebounceCallback';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import { useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

interface AppearanceNumber {
  configKey: Exclude<keyof ChartAppearanceConfig, 'currentPriceLineStyle'>;
  labelKey: string;
  helperKey?: string;
  min: number;
  max: number;
  step?: number;
}

const PLOT_DIMENSIONS: AppearanceNumber[] = [
  { configKey: 'rightMargin', labelKey: 'settings.chart.rightMargin', helperKey: 'settings.chart.rightMarginHelper', min: 0, max: 500 },
  { configKey: 'volumeHeightRatio', labelKey: 'settings.chart.volumeHeightRatio', helperKey: 'settings.chart.volumeHeightRatioHelper', min: 0, max: 1, step: 0.05 },
];

const KLINE_DIMENSIONS: AppearanceNumber[] = [
  { configKey: 'klineSpacing', labelKey: 'settings.chart.klineSpacing', helperKey: 'settings.chart.klineSpacingHelper', min: 2, max: 30 },
  { configKey: 'klineWickWidth', labelKey: 'settings.chart.wickWidth', helperKey: 'settings.chart.wickWidthHelper', min: 1, max: 10 },
];

const LINE_WIDTHS: AppearanceNumber[] = [
  { configKey: 'gridLineWidth', labelKey: 'settings.chart.gridLineWidth', helperKey: 'settings.chart.gridLineWidthHelper', min: 1, max: 5 },
  { configKey: 'currentPriceLineWidth', labelKey: 'settings.chart.lineWidth', helperKey: 'settings.chart.lineWidthHelper', min: 1, max: 5 },
];

const VERTICAL_PADDINGS: AppearanceNumber[] = [
  { configKey: 'paddingTop', labelKey: 'settings.chart.topPadding', min: 0, max: 100 },
  { configKey: 'paddingBottom', labelKey: 'settings.chart.bottomPadding', min: 0, max: 100 },
];

const HORIZONTAL_PADDINGS: AppearanceNumber[] = [
  { configKey: 'paddingLeft', labelKey: 'settings.chart.leftPadding', min: 0, max: 100 },
  { configKey: 'paddingRight', labelKey: 'settings.chart.rightPadding', min: 0, max: 100 },
];

const SAVE_DEBOUNCE_MS = 300;

interface AppearanceNumbersProps {
  numbers: AppearanceNumber[];
  config: ChartAppearanceConfig;
  onChange: (configKey: AppearanceNumber['configKey'], typed: string) => void;
}

const AppearanceNumbers = ({ numbers, config, onChange }: AppearanceNumbersProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <HStack gap={3} align="flex-start" w="100%">
      {numbers.map(({ configKey, labelKey, helperKey, ...range }) => (
        <Field key={configKey} label={t(labelKey)} helperText={helperKey && t(helperKey)}>
          <NumberInput value={config[configKey]} onChange={(e) => onChange(configKey, e.target.value)} {...range} size="xs" />
        </Field>
      ))}
    </HStack>
  );
};

interface ChartAppearanceSectionsProps {
  config: ChartAppearanceConfig;
  onConfigChange: (config: ChartAppearanceConfig) => void;
}

export const ChartAppearanceSections = ({ config, onConfigChange }: ChartAppearanceSectionsProps): ReactElement => {
  const { t } = useTranslation();
  const unsaved = useRef<Partial<ChartAppearanceConfig>>({});
  const saveWhenTypingStops = useDebounceCallback(() => {
    onConfigChange({ ...config, ...unsaved.current });
    unsaved.current = {};
  }, SAVE_DEBOUNCE_MS);

  const changeNumber: AppearanceNumbersProps['onChange'] = (configKey, typed) => {
    const value = parseFloat(typed);
    if (isNaN(value)) return;
    unsaved.current = { ...unsaved.current, [configKey]: value };
    saveWhenTypingStops();
  };

  return (
    <>
      <FormSection title={t('settings.chart.chartDimensions')}>
        <Stack gap={3}>
          <AppearanceNumbers numbers={PLOT_DIMENSIONS} config={config} onChange={changeNumber} />
          <AppearanceNumbers numbers={KLINE_DIMENSIONS} config={config} onChange={changeNumber} />
        </Stack>
      </FormSection>

      <FormSection title={t('settings.chart.gridSettings')}>
        <Stack gap={3}>
          <AppearanceNumbers numbers={LINE_WIDTHS} config={config} onChange={changeNumber} />
          <Field label={t('settings.chart.lineStyle')} helperText={t('settings.chart.lineStyleHelper')}>
            <Select
              value={config.currentPriceLineStyle}
              onChange={(style) => onConfigChange({ ...config, currentPriceLineStyle: style as ChartAppearanceConfig['currentPriceLineStyle'] })}
              options={[
                { value: 'solid', label: t('settings.chart.solid') },
                { value: 'dashed', label: t('settings.chart.dashed') },
                { value: 'dotted', label: t('settings.chart.dotted') },
              ]}
              size="xs"
            />
          </Field>
        </Stack>
      </FormSection>

      <FormSection title={t('settings.chart.chartPadding')}>
        <Stack gap={3}>
          <AppearanceNumbers numbers={VERTICAL_PADDINGS} config={config} onChange={changeNumber} />
          <AppearanceNumbers numbers={HORIZONTAL_PADDINGS} config={config} onChange={changeNumber} />
        </Stack>
      </FormSection>
    </>
  );
};
