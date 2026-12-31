import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import type { MarketType, TimeInterval } from '@marketmind/types';
import { Button, type DirectionMode } from '@renderer/components/ui';
import { TimeframeSelector } from '@renderer/components/Chart/TimeframeSelector';
import { DirectionBadge, type BtcTrendStatus } from '@renderer/components/Trading/DirectionBadge';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlay } from 'react-icons/lu';
import { MarketTypeToggle } from '../MarketTypeToggle';
import { WatcherCountInput } from '../WatcherCountInput';

export interface QuickStartSectionProps {
  isIB?: boolean;
  directionMode?: DirectionMode;
  marketType: MarketType;
  timeframe: TimeInterval;
  count: number;
  effectiveMax: number;
  filteredSymbolsCount: number;
  isLoadingFiltered: boolean;
  isStarting: boolean;
  btcTrendStatus?: BtcTrendStatus;
  skippedTrendCount?: number;
  showBtcTrend: boolean;
  capitalTooltip: string;
  onMarketTypeChange: (type: MarketType) => void;
  onTimeframeChange: (timeframe: TimeInterval) => void;
  onCountChange: (count: number) => void;
  onQuickStart: () => void;
}

export const QuickStartSection = ({
  isIB,
  directionMode = 'auto',
  marketType,
  timeframe,
  count,
  effectiveMax,
  filteredSymbolsCount,
  isLoadingFiltered,
  isStarting,
  btcTrendStatus,
  skippedTrendCount = 0,
  showBtcTrend,
  capitalTooltip,
  onMarketTypeChange,
  onTimeframeChange,
  onCountChange,
  onQuickStart,
}: QuickStartSectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Stack gap={3}>
      <Flex justify="space-between" align="center">
        <Text fontSize="sm" fontWeight="medium">
          {t('tradingProfiles.dynamicSelection.quickStartTitle')}
        </Text>
        <DirectionBadge
          directionMode={directionMode}
          btcTrendStatus={btcTrendStatus}
          showBtcTrend={showBtcTrend}
          skippedTrendCount={skippedTrendCount}
          isIB={isIB}
        />
      </Flex>
      <Flex gap={3} align="center">
        {!isIB && <MarketTypeToggle size="sm" value={marketType} onChange={onMarketTypeChange} />}
        <Box>
          <TimeframeSelector
            selectedTimeframe={timeframe}
            onTimeframeChange={onTimeframeChange}
          />
        </Box>
        <WatcherCountInput
          size="sm"
          count={count}
          onChange={onCountChange}
          max={effectiveMax}
          isLoadingMax={isLoadingFiltered}
          tooltip={capitalTooltip}
        />
        <Text fontSize="sm" color="fg.muted" flex={1}>
          {effectiveMax === 0
            ? t('tradingProfiles.dynamicSelection.insufficientCapital')
            : t('tradingProfiles.dynamicSelection.quickStartDescription')}
        </Text>
        <Button
          size="sm"
          colorPalette="green"
          onClick={onQuickStart}
          loading={isStarting}
          disabled={isLoadingFiltered || filteredSymbolsCount === 0 || effectiveMax === 0}
        >
          <LuPlay />
          {t('tradingProfiles.dynamicSelection.quickStartButton', { count: Math.min(count, effectiveMax) })}
        </Button>
      </Flex>
    </Stack>
  );
};
