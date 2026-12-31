import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react';
import { Button, Callout, DialogShell, type DirectionMode } from '@renderer/components/ui';
import type { DialogControlProps, MarketType, TimeInterval } from '@marketmind/types';
import { DEFAULT_TIMEFRAME } from '@renderer/constants/defaults';
import { TimeframeSelector } from '@renderer/components/Chart/TimeframeSelector';
import { useBackendAutoTrading, useCapitalLimits } from '@renderer/hooks/useBackendAutoTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useSaveAutoTradingConfig } from '@renderer/hooks/useSaveAutoTradingConfig';
import { trpc } from '@renderer/utils/trpc';
import { memo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuArrowUpDown, LuPlay, LuSettings, LuTrendingDown, LuTrendingUp } from 'react-icons/lu';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { DirectionBadge } from './DirectionBadge';
import { MarketTypeToggle } from './MarketTypeToggle';
import { useQuickStartSymbols } from './useQuickStartSymbols';
import { QUICK_START_COUNT } from './WatcherManager/constants';
import { WatcherCountInput } from './WatcherCountInput';

interface DirectionButtonsProps {
  value: DirectionMode;
  onChange: (mode: DirectionMode) => void;
  disabled: boolean;
}

const DIRECTIONS: { mode: DirectionMode; labelKey: string; icon: ReactNode; selectedPalette: string }[] = [
  { mode: 'short_only', labelKey: 'shortOnly', icon: <LuTrendingDown />, selectedPalette: 'red' },
  { mode: 'auto', labelKey: 'auto', icon: <LuArrowUpDown />, selectedPalette: 'gray' },
  { mode: 'long_only', labelKey: 'longOnly', icon: <LuTrendingUp />, selectedPalette: 'green' },
];

const DirectionButtons = ({ value, onChange, disabled }: DirectionButtonsProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <HStack gap={1}>
      {DIRECTIONS.map(({ mode, labelKey, icon, selectedPalette }) => {
        const isSelected = value === mode;
        return (
          <Button
            key={mode}
            size="xs"
            variant={isSelected ? 'solid' : 'outline'}
            colorPalette={isSelected ? selectedPalette : 'gray'}
            onClick={() => onChange(isSelected ? 'auto' : mode)}
            disabled={disabled}
            flex={1}
          >
            {icon}
            {t(`settings.algorithmicAutoTrading.directionMode.${labelKey}`)}
          </Button>
        );
      })}
    </HStack>
  );
};

export const StartWatchersDialog = memo(({ isOpen, onClose }: DialogControlProps) => {
  const { t } = useTranslation();
  const globalActions = useGlobalActionsOptional();

  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id ?? '';

  const [marketType, setMarketType] = useState<MarketType>('FUTURES');
  const [timeframe, setTimeframe] = useState<TimeInterval>(DEFAULT_TIMEFRAME);
  const [count, setCount] = useState(QUICK_START_COUNT);

  const { startWatchersBulk, isStartingWatchersBulk } = useBackendAutoTrading(walletId);
  const { formatCapitalTooltip } = useCapitalLimits(walletId, marketType);

  const { data: config } = trpc.autoTrading.getConfig.useQuery(
    { walletId },
    { enabled: !!walletId }
  );
  const updateConfig = useSaveAutoTradingConfig();

  const handleDirectionModeChange = (mode: DirectionMode): void => {
    if (!walletId) return;
    updateConfig.mutate({ walletId, directionMode: mode });
  };

  const useTrendFilter = config?.useTrendFilter ?? false;
  const { symbols, effectiveMax, isLoading, skippedTrendCount, btcTrendStatus } = useQuickStartSymbols({
    walletId,
    marketType,
    timeframe,
    count,
    config,
    followsBtcTrend: useTrendFilter,
  });

  const handleQuickStart = async (): Promise<void> => {
    if (!walletId || symbols.length === 0) return;
    await startWatchersBulk(symbols, timeframe, undefined, marketType, count);
    onClose();
  };

  const handleOpenSettings = (): void => {
    globalActions?.openSettings();
    onClose();
  };

  if (!walletId) {
    return (
      <DialogShell
        isOpen={isOpen}
        onClose={onClose}
        size="md"
        title={t('marketSidebar.watchers.startWatchers')}
        hideFooter
      >
        <Callout tone="warning" compact>
          {t('trading.portfolio.noWallet')}
        </Callout>
      </DialogShell>
    );
  }

  return (
    <DialogShell
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={t('marketSidebar.watchers.startWatchers')}
      footer={
        <>
          <Button variant="ghost" onClick={handleOpenSettings} size="xs">
            <LuSettings />
            {t('header.settings')}
          </Button>
          <Box flex={1} />
          <Button variant="outline" onClick={onClose} size="xs">
            {t('common.cancel')}
          </Button>
          <Button
            colorPalette="green"
            onClick={() => void handleQuickStart()}
            loading={isStartingWatchersBulk}
            disabled={isLoading || symbols.length === 0 || effectiveMax === 0}
            size="xs"
          >
            <LuPlay />
            {t('tradingProfiles.dynamicSelection.quickStartButton', { count: Math.min(count, effectiveMax) })}
          </Button>
        </>
      }
    >
      <Stack gap={3}>
        <Flex justify="space-between" align="center">
          <Text fontSize="sm" fontWeight="semibold">
            {t('tradingProfiles.dynamicSelection.quickStartTitle')}
          </Text>
          <DirectionBadge
            directionMode={config?.directionMode ?? 'auto'}
            btcTrendStatus={btcTrendStatus}
            showBtcTrend={useTrendFilter || config?.useBtcCorrelationFilter === true}
            skippedTrendCount={skippedTrendCount}
          />
        </Flex>

        <Stack gap={3}>
          <Flex gap={3} align="center" wrap="wrap">
            <MarketTypeToggle size="xs" value={marketType} onChange={setMarketType} />
            <Box>
              <TimeframeSelector
                selectedTimeframe={timeframe}
                onTimeframeChange={setTimeframe}
              />
            </Box>
            <WatcherCountInput
              size="xs"
              count={count}
              onChange={setCount}
              max={effectiveMax}
              isLoadingMax={isLoading}
              tooltip={formatCapitalTooltip()}
            />
          </Flex>

          <DirectionButtons
            value={config?.directionMode ?? 'auto'}
            onChange={handleDirectionModeChange}
            disabled={updateConfig.isPending}
          />

          <Text fontSize="xs" color="fg.muted">
            {effectiveMax === 0
              ? t('tradingProfiles.dynamicSelection.insufficientCapital')
              : t('tradingProfiles.dynamicSelection.quickStartDescription')}
          </Text>
        </Stack>

        <Callout tone="info" compact>
          {t('tradingProfiles.dynamicSelection.infoText')}
        </Callout>
      </Stack>
    </DialogShell>
  );
});

StartWatchersDialog.displayName = 'StartWatchersDialog';
