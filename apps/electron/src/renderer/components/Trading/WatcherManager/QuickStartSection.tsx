import { Flex, Stack, Text } from '@chakra-ui/react';
import { Button } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlay } from 'react-icons/lu';
import { QuickStartControls } from '../QuickStartControls';
import { QuickStartHeading } from '../QuickStartHeading';
import type { QuickStart } from '../useQuickStart';
import { useWatcherReports } from '../useWatcherReports';

interface QuickStartSectionProps {
  quickStart: QuickStart;
  isStarting: boolean;
}

export const QuickStartSection = ({ quickStart, isStarting }: QuickStartSectionProps): ReactElement => {
  const { t } = useTranslation();
  const { reportStart } = useWatcherReports();

  return (
    <Stack gap={3}>
      <QuickStartHeading quickStart={quickStart} fontWeight="medium" />
      <Flex gap={3} align="center">
        <QuickStartControls quickStart={quickStart} size="sm" />
        <Text fontSize="sm" color="fg.muted" flex={1}>
          {quickStart.effectiveMax === 0
            ? t('tradingProfiles.dynamicSelection.insufficientCapital')
            : t('tradingProfiles.dynamicSelection.quickStartDescription')}
        </Text>
        <Button
          size="sm"
          colorPalette="green"
          onClick={() => { void reportStart(quickStart.start); }}
          loading={isStarting}
          disabled={!quickStart.canStart}
        >
          <LuPlay />
          {t('tradingProfiles.dynamicSelection.quickStartButton', { count: quickStart.countToStart })}
        </Button>
      </Flex>
    </Stack>
  );
};
