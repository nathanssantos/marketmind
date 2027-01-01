import { Flex, Text } from '@chakra-ui/react';
import { Badge, IconButton, TooltipWrapper } from '@renderer/components/ui';
import { useUIStore } from '@renderer/store/uiStore';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlay, LuSlidersHorizontal } from 'react-icons/lu';

interface WatchersHeaderProps {
  runningCount: number;
  onStartWatchers: () => void;
}

export const WatchersHeader = ({ runningCount, onStartWatchers }: WatchersHeaderProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Flex justify="space-between" align="center">
      <Flex align="center" gap={2}>
        <Text fontSize="sm" fontWeight="bold">
          {t('marketSidebar.watchers.title')}
        </Text>
        <Badge colorPalette="blue" size="xs">
          {runningCount}
        </Badge>
      </Flex>
      <Flex gap={1}>
        <TooltipWrapper label={t('tradingProfiles.modalTitle')} showArrow placement="top">
          <IconButton
            size="2xs"
            variant="ghost"
            aria-label={t('tradingProfiles.modalTitle')}
            onClick={() => useUIStore.getState().setTradingProfilesDialogOpen(true)}
            data-testid="trigger-trading-profiles"
          >
            <LuSlidersHorizontal />
          </IconButton>
        </TooltipWrapper>
        <TooltipWrapper label={t('marketSidebar.watchers.startWatchers')} showArrow placement="top">
          <IconButton
            size="2xs"
            aria-label={t('marketSidebar.watchers.startWatchers')}
            onClick={onStartWatchers}
            colorPalette="green"
            variant="solid"
            data-testid="trigger-start-watchers"
          >
            <LuPlay />
          </IconButton>
        </TooltipWrapper>
      </Flex>
    </Flex>
  );
};
