import { Box, Flex, HStack, Spinner, Stack, Text } from '@chakra-ui/react';
import { Button, Callout, FormRow, FormSection, Switch } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChartBar, LuRefreshCw, LuZap } from 'react-icons/lu';
import type { QuickStart } from '../useQuickStart';
import { QuickStartSection } from './QuickStartSection';

interface RotationStatus {
  isActive: boolean;
  nextRotation: string | null;
}

export interface DynamicSelectionSectionProps {
  quickStart: QuickStart;
  isStarting: boolean;
  isAutoRotationEnabled: boolean;
  onAutoRotationToggle: (value: boolean) => void;
  rotationStatus?: RotationStatus;
  isLoadingRotationStatus: boolean;
  onTriggerRotation: () => void;
  isTriggeringRotation: boolean;
  onViewRankings: () => void;
  isPending: boolean;
}

const RotationStatusLine = ({ isLoading, status }: { isLoading: boolean; status?: RotationStatus }): ReactElement => {
  const { t } = useTranslation();
  if (isLoading) return <Spinner size="xs" />;
  if (!status?.isActive) {
    return (
      <Text fontSize="xs" color="fg.muted">
        {t('tradingProfiles.dynamicSelection.rotationInactive')}
      </Text>
    );
  }
  return (
    <Text fontSize="xs" color="green.fg">
      {t('tradingProfiles.dynamicSelection.nextRotation', {
        time: status.nextRotation ? new Date(status.nextRotation).toLocaleTimeString() : '-',
      })}
    </Text>
  );
};

export const DynamicSelectionSection = ({
  quickStart,
  isStarting,
  isAutoRotationEnabled,
  onAutoRotationToggle,
  rotationStatus,
  isLoadingRotationStatus,
  onTriggerRotation,
  isTriggeringRotation,
  onViewRankings,
  isPending,
}: DynamicSelectionSectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <FormSection
      title={
        <HStack gap={2}>
          <span>{t('tradingProfiles.dynamicSelection.title')}</span>
          {isAutoRotationEnabled && (
            <Box px={2} py={0.5} bg="blue.subtle" color="blue.fg" borderRadius="full" fontSize="xs" fontWeight="medium">
              <Flex align="center" gap={1}>
                <LuZap size={10} />
                {t('tradingProfiles.dynamicSelection.autoRotation')}
              </Flex>
            </Box>
          )}
        </HStack>
      }
      description={t('tradingProfiles.dynamicSelection.description')}
    >
      <Stack gap={4}>
        <QuickStartSection quickStart={quickStart} isStarting={isStarting} />

        <FormRow
          label={t('tradingProfiles.dynamicSelection.autoRotation')}
          helper={t('tradingProfiles.dynamicSelection.autoRotationDescription')}
        >
          <Switch
            checked={isAutoRotationEnabled}
            onCheckedChange={onAutoRotationToggle}
            disabled={isPending}
          />
        </FormRow>

        {isAutoRotationEnabled && (
          <Flex justify="space-between" align="center" pl={4}>
            <Box>
              <Text fontSize="sm" fontWeight="medium">
                {t('tradingProfiles.dynamicSelection.rotationStatus')}
              </Text>
              <RotationStatusLine isLoading={isLoadingRotationStatus} status={rotationStatus} />
            </Box>
            <Button
              size="sm"
              variant="outline"
              onClick={onTriggerRotation}
              loading={isTriggeringRotation}
              disabled={isPending}
            >
              <LuRefreshCw />
              {t('tradingProfiles.dynamicSelection.triggerNow')}
            </Button>
          </Flex>
        )}

        <Flex justify="space-between" align="center" gap={2}>
          <Box flex={1}>
            <Callout tone="info" icon={<LuZap />} compact>
              {t('tradingProfiles.dynamicSelection.infoText')}
            </Callout>
          </Box>
          <Button
            size="sm"
            variant="ghost"
            onClick={onViewRankings}
            ml={2}
          >
            <LuChartBar />
            {t('tradingProfiles.dynamicSelection.viewRankings')}
          </Button>
        </Flex>
      </Stack>
    </FormSection>
  );
};
