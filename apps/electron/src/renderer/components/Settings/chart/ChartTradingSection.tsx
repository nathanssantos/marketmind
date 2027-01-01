import { Box, Text } from '@chakra-ui/react';
import { FormRow, FormSection, NumberInput, Switch } from '@renderer/components/ui';
import { useUIPref } from '@renderer/store/preferencesStore';
import { useUIStore } from '@renderer/store/uiStore';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const DEFAULT_RISK_WARNING_THRESHOLD_PCT = 2;

export const ChartTradingSection = (): ReactElement => {
  const { t } = useTranslation();
  const [riskWarningThresholdPct, setRiskWarningThresholdPct] = useUIPref<number>('riskWarningThresholdPct', DEFAULT_RISK_WARNING_THRESHOLD_PCT);
  const enableShiftAltOrderEntry = useUIStore((state) => state.enableShiftAltOrderEntry);
  const setEnableShiftAltOrderEntry = useUIStore((state) => state.setEnableShiftAltOrderEntry);

  const changeRiskWarningThreshold = (typed: string): void => {
    const threshold = parseFloat(typed);
    if (Number.isFinite(threshold) && threshold > 0) setRiskWarningThresholdPct(threshold);
  };

  return (
    <FormSection title={t('settings.chart.trading')}>
      <Box>
        <Switch checked={enableShiftAltOrderEntry} onCheckedChange={setEnableShiftAltOrderEntry}>
          {t('settings.chart.enableShiftAltOrderEntry')}
        </Switch>
        <Text fontSize="2xs" color="fg.muted" mt={1} ml={11}>
          {t('settings.chart.enableShiftAltOrderEntryHelper')}
        </Text>
      </Box>
      <FormRow
        label={t('chart.controls.riskWarningThresholdPct')}
        helper={t('chart.controls.riskWarningThresholdPctHelper')}
      >
        <NumberInput
          value={String(riskWarningThresholdPct)}
          onChange={(e) => changeRiskWarningThreshold(e.target.value)}
          min={0.1}
          max={100}
          step={0.5}
          width="90px"
          size="sm"
          data-testid="chart-risk-warning-threshold"
        />
      </FormRow>
    </FormSection>
  );
};
