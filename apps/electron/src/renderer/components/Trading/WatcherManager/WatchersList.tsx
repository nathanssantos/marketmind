import { Box, Flex, HStack, Stack } from '@chakra-ui/react';
import type { MarketType, TradingProfile } from '@marketmind/types';
import { Badge, Button, DirectionModeSelector, EmptyState, FormSection, LoadingSpinner } from '@renderer/components/ui';
import type { DirectionMode } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPause, LuPlus } from 'react-icons/lu';
import type { ActiveWatcher } from './types';
import { WatcherCardCompact } from './WatcherCardCompact';

export interface WatchersListProps {
  activeWatchers: ActiveWatcher[];
  isRunning: boolean;
  persistedWatchers: number;
  isLoading: boolean;
  onAddWatcher: () => void;
  onStopWatcher: (symbol: string, interval: string, marketType?: MarketType) => void;
  onStopAll: () => void;
  isStoppingWatcher: boolean;
  isStoppingAll: boolean;
  getProfileById: (id: string) => TradingProfile | undefined;
  directionMode: DirectionMode;
  onDirectionModeChange: (mode: DirectionMode) => void;
  isPendingConfig: boolean;
}

export const WatchersList = ({
  activeWatchers,
  isRunning,
  persistedWatchers,
  isLoading,
  onAddWatcher,
  onStopWatcher,
  onStopAll,
  isStoppingWatcher,
  isStoppingAll,
  getProfileById,
  directionMode,
  onDirectionModeChange,
  isPendingConfig,
}: WatchersListProps): ReactElement => {
  const { t } = useTranslation();

  const renderWatchers = (): ReactElement => {
    if (isLoading) {
      return (
        <Box p={4}>
          <LoadingSpinner />
        </Box>
      );
    }

    if (activeWatchers.length === 0 && persistedWatchers === 0) {
      return (
        <EmptyState
          dashed
          title={t('tradingProfiles.watchers.empty')}
          action={{ label: t('tradingProfiles.watchers.addFirst'), onClick: onAddWatcher }}
        />
      );
    }

    return (
      <Stack gap={1}>
        {activeWatchers.map((watcher) => {
          const profile = watcher.profileId ? getProfileById(watcher.profileId) : null;

          return (
            <WatcherCardCompact
              key={watcher.watcherId}
              symbol={watcher.symbol}
              interval={watcher.interval}
              profileName={profile?.name ?? watcher.profileName}
              marketType={watcher.marketType}
              isRunning={isRunning}
              onStop={() => onStopWatcher(watcher.symbol, watcher.interval, watcher.marketType)}
              isStopping={isStoppingWatcher}
            />
          );
        })}
      </Stack>
    );
  };

  return (
    <FormSection
      title={
        <HStack gap={2}>
          <span>{t('tradingProfiles.watchers.title')}</span>
          {isRunning && (
            <Badge colorPalette="green" size="xs">
              {activeWatchers.length}
            </Badge>
          )}
        </HStack>
      }
      description={t('tradingProfiles.watchers.description')}
    >
      <Stack gap={4}>
        <DirectionModeSelector value={directionMode} onChange={onDirectionModeChange} disabled={isPendingConfig} />

        <Flex justify="flex-end" gap={2}>
          {activeWatchers.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              colorPalette="red"
              onClick={onStopAll}
              loading={isStoppingAll}
            >
              <LuPause />
              {t('tradingProfiles.watchers.stopAll')}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={onAddWatcher}
            data-testid="trigger-add-watcher"
          >
            <LuPlus />
            {t('tradingProfiles.watchers.add')}
          </Button>
        </Flex>

        {renderWatchers()}
      </Stack>
    </FormSection>
  );
};
