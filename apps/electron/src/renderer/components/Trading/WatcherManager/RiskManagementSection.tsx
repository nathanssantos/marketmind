import { FormSection, FormRow, Switch } from '@renderer/components/ui';
import { HStack, Stack, Text } from '@chakra-ui/react';
import { useTranslation } from 'react-i18next';
import { SliderWithValue } from './SliderWithValue';

export interface RiskManagementSectionProps {
  maxDrawdownEnabled: boolean;
  onMaxDrawdownEnabledChange: (enabled: boolean) => void;
  maxDrawdownPercent: number;
  onMaxDrawdownChange: (value: number) => void;
  maxRiskPerStopEnabled: boolean;
  onMaxRiskPerStopEnabledChange: (enabled: boolean) => void;
  maxRiskPerStopPercent: number;
  onMaxRiskPerStopChange: (value: number) => void;
  autoCancelOrphans: boolean;
  onAutoCancelOrphansChange: (enabled: boolean) => void;
}

export const RiskManagementSection = ({
  maxDrawdownEnabled,
  onMaxDrawdownEnabledChange,
  maxDrawdownPercent,
  onMaxDrawdownChange,
  maxRiskPerStopEnabled,
  onMaxRiskPerStopEnabledChange,
  maxRiskPerStopPercent,
  onMaxRiskPerStopChange,
  autoCancelOrphans,
  onAutoCancelOrphansChange,
}: RiskManagementSectionProps) => {
  const { t } = useTranslation();

  return (
    <FormSection
      title={t('watcherManager.riskManagement.title')}
      description={t('watcherManager.riskManagement.description')}
    >
      <Stack gap={4}>
        <FormRow
          label={t('watcherManager.riskManagement.maxDrawdown.title')}
          helper={t('watcherManager.riskManagement.maxDrawdown.description')}
        >
          <Switch
            checked={maxDrawdownEnabled}
            onCheckedChange={onMaxDrawdownEnabledChange}
          />
        </FormRow>

        {maxDrawdownEnabled && (
          <Stack gap={4} pl={4}>
            <SliderWithValue
              value={maxDrawdownPercent}
              onChange={onMaxDrawdownChange}
              min={5}
              max={50}
              shownValue={`${maxDrawdownPercent}%`}
            />
            <HStack justify="space-between">
              <Text fontSize="xs" color="fg.muted">5%</Text>
              <Text fontSize="xs" color="fg.muted">50%</Text>
            </HStack>
          </Stack>
        )}

        <FormRow
          label={t('watcherManager.riskManagement.maxRiskPerStop.title')}
          helper={t('watcherManager.riskManagement.maxRiskPerStop.description')}
        >
          <Switch
            checked={maxRiskPerStopEnabled}
            onCheckedChange={onMaxRiskPerStopEnabledChange}
          />
        </FormRow>

        {maxRiskPerStopEnabled && (
          <Stack gap={4} pl={4}>
            <SliderWithValue
              value={maxRiskPerStopPercent}
              onChange={onMaxRiskPerStopChange}
              min={0.5}
              max={10}
              shownValue={`${maxRiskPerStopPercent}%`}
            />
            <HStack justify="space-between">
              <Text fontSize="xs" color="fg.muted">0.5%</Text>
              <Text fontSize="xs" color="fg.muted">10%</Text>
            </HStack>
          </Stack>
        )}

        <FormRow
          label={t('watcherManager.riskManagement.autoCancelOrphans.title')}
          helper={t('watcherManager.riskManagement.autoCancelOrphans.description')}
        >
          <Switch
            checked={autoCancelOrphans}
            onCheckedChange={onAutoCancelOrphansChange}
          />
        </FormRow>
      </Stack>
    </FormSection>
  );
};
