import { Badge, Button, Callout, DirectionModeSelector, EmptyState, IconButton, LoadingSpinner, Slider, TooltipWrapper, type DirectionMode } from '@renderer/components/ui';
import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import { MM } from '@marketmind/tokens';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { useBackendAuth } from '@renderer/hooks/useBackendAuth';
import { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useDisclosure } from '@renderer/hooks';
import { useSaveAutoTradingConfig } from '@renderer/hooks/useSaveAutoTradingConfig';
import { useUIStore } from '@renderer/store/uiStore';
import { getAutoTradeSizeLimit } from '@renderer/utils/autoTradeSizeLimit';
import { memo, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuOctagonX, LuPlay, LuSlidersHorizontal } from 'react-icons/lu';
import { StartWatchersDialog } from '@renderer/components/Trading/StartWatchersDialog';
import { SuggestionsSection } from './SuggestionsSection';
import { WatchersTable } from './WatchersTable';

const DEFAULT_SIZE_PERCENT = 10;

const WatchersTabComponent = () => {
  const { t } = useTranslation();
  const globalActions = useGlobalActionsOptional();
  const startWatchers = useDisclosure();
  const openTradingProfilesDialog = () => useUIStore.getState().setTradingProfilesDialogOpen(true);

  const { currentUser } = useBackendAuth();
  const { activeWallet } = useActiveWallet();
  const activeWalletId = activeWallet?.id;

  const { watcherStatus, isLoadingWatcherStatus, stopAllWatchers, isStoppingAllWatchers, config } = useBackendAutoTrading(activeWalletId ?? '');
  const saveConfig = useSaveAutoTradingConfig();

  const activeWatchers = watcherStatus?.activeWatchers ?? [];
  const directionMode: DirectionMode = config?.directionMode ?? 'auto';

  const autoTradeSizeLimit = getAutoTradeSizeLimit(config?.maxPositionSize);
  const [autoTradePercent, setAutoTradePercent] = useState(DEFAULT_SIZE_PERCENT);

  useEffect(() => {
    setAutoTradePercent(Math.min(Number(config?.positionSizePercent ?? DEFAULT_SIZE_PERCENT), autoTradeSizeLimit));
  }, [config?.positionSizePercent, autoTradeSizeLimit]);

  const handleDirectionModeChange = (mode: DirectionMode) => {
    if (!activeWalletId) return;
    saveConfig.mutate({ walletId: activeWalletId, directionMode: mode });
  };

  const handleAutoTradePercentSave = (value: number) => {
    if (!activeWalletId) return;
    saveConfig.mutate({ walletId: activeWalletId, positionSizePercent: value.toString() });
  };

  const renderWatchers = (): ReactElement => {
    if (!activeWalletId) {
      return (
        <Callout tone="warning" compact>
          {t('trading.portfolio.noWallet')}
        </Callout>
      );
    }

    if (isLoadingWatcherStatus) return <LoadingSpinner />;

    if (activeWatchers.length === 0) {
      return (
        <EmptyState
          size="sm"
          dashed
          title={t('marketSidebar.watchers.empty')}
          action={{
            label: t('marketSidebar.watchers.startWatchers'),
            onClick: () => startWatchers.open(),
            icon: <LuPlay />,
          }}
        />
      );
    }

    return (
      <>
        <WatchersTable
          watchers={activeWatchers}
          onNavigateToSymbol={globalActions?.navigateToSymbol}
        />

        <Flex gap={2} mt={2}>
          <Button
            size="xs"
            colorPalette="red"
            variant="outline"
            onClick={() => void stopAllWatchers()}
            loading={isStoppingAllWatchers}
            flex={1}
          >
            <LuOctagonX />
            {t('marketSidebar.watchers.stopAll')}
          </Button>
        </Flex>
      </>
    );
  };

  return (
    <Stack gap={MM.spacing.section.gap}>
      <Flex justify="space-between" align="center">
        <Flex align="center" gap={2}>
          <Text fontSize="sm" fontWeight="bold">
            {t('marketSidebar.watchers.title')}
          </Text>
          <Badge colorPalette="blue" size="xs">
            {watcherStatus?.watchers ?? 0}
          </Badge>
        </Flex>
        <Flex gap={1}>
          <TooltipWrapper label={t('tradingProfiles.modalTitle')} showArrow placement="top">
            <IconButton
              size="2xs"
              variant="ghost"
              aria-label={t('tradingProfiles.modalTitle')}
              onClick={openTradingProfilesDialog}
              data-testid="trigger-trading-profiles"
            >
              <LuSlidersHorizontal />
            </IconButton>
          </TooltipWrapper>
          <TooltipWrapper label={t('marketSidebar.watchers.startWatchers')} showArrow placement="top">
            <IconButton
              size="2xs"
              aria-label={t('marketSidebar.watchers.startWatchers')}
              onClick={() => startWatchers.open()}
              colorPalette="green"
              variant="solid"
              data-testid="trigger-start-watchers"
            >
              <LuPlay />
            </IconButton>
          </TooltipWrapper>
        </Flex>
      </Flex>

      {activeWalletId && (
        <DirectionModeSelector value={directionMode} onChange={handleDirectionModeChange} disabled={saveConfig.isPending} size="2xs" />
      )}

      {activeWalletId && (
        <Box>
          <Flex justify="space-between" align="center" mb={2}>
            <Text fontSize="xs" fontWeight="medium">{t('watcherManager.positionSize.sizePercent')}</Text>
            <Text fontSize="xs" color="fg.muted">{autoTradePercent}%</Text>
          </Flex>
          <Slider
            value={[autoTradePercent]}
            onValueChange={(values) => setAutoTradePercent(values[0] ?? autoTradePercent)}
            onValueChangeEnd={(values) => handleAutoTradePercentSave(values[0] ?? autoTradePercent)}
            min={0.3}
            max={autoTradeSizeLimit}
            step={0.1}
          />
        </Box>
      )}

      {renderWatchers()}

      {activeWalletId && <SuggestionsSection walletId={activeWalletId} userId={currentUser?.id.toString()} />}

      <StartWatchersDialog isOpen={startWatchers.isOpen} onClose={startWatchers.close} />
    </Stack>
  );
};

export const WatchersTab = memo(WatchersTabComponent);
