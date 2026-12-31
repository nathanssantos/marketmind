import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import type { DialogControlProps } from '@marketmind/types';
import { Button, Callout, DialogShell, type DirectionMode } from '@renderer/components/ui';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import { useSaveAutoTradingConfig } from '@renderer/hooks/useSaveAutoTradingConfig';
import { trpc } from '@renderer/utils/trpc';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlay, LuSettings } from 'react-icons/lu';
import { DirectionButtons } from './DirectionButtons';
import { QuickStartControls } from './QuickStartControls';
import { QuickStartHeading } from './QuickStartHeading';
import { useQuickStart } from './useQuickStart';
import { useWatcherReports } from './useWatcherReports';

export const StartWatchersDialog = memo(({ isOpen, onClose }: DialogControlProps) => {
  const { t } = useTranslation();
  const globalActions = useGlobalActionsOptional();
  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id ?? '';

  const { startWatchersBulk, isStartingWatchersBulk } = useBackendAutoTrading(walletId);
  const { data: config } = trpc.autoTrading.getConfig.useQuery({ walletId }, { enabled: !!walletId });
  const updateConfig = useSaveAutoTradingConfig();
  const quickStart = useQuickStart({ walletId, config, startWatchersBulk });
  const { reportStart } = useWatcherReports();

  const saveDirectionMode = (directionMode: DirectionMode): void => updateConfig.mutate({ walletId, directionMode });

  const startAndClose = (): Promise<void> => reportStart(async () => {
    await quickStart.start();
    onClose();
  });

  const openSettings = (): void => {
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
          <Button variant="ghost" onClick={openSettings} size="xs">
            <LuSettings />
            {t('header.settings')}
          </Button>
          <Box flex={1} />
          <Button variant="outline" onClick={onClose} size="xs">
            {t('common.cancel')}
          </Button>
          <Button
            colorPalette="green"
            onClick={() => void startAndClose()}
            loading={isStartingWatchersBulk}
            disabled={!quickStart.canStart}
            size="xs"
          >
            <LuPlay />
            {t('tradingProfiles.dynamicSelection.quickStartButton', { count: quickStart.countToStart })}
          </Button>
        </>
      }
    >
      <Stack gap={3}>
        <QuickStartHeading quickStart={quickStart} fontWeight="semibold" />

        <Stack gap={3}>
          <Flex gap={3} align="center" wrap="wrap">
            <QuickStartControls quickStart={quickStart} size="xs" />
          </Flex>

          <DirectionButtons
            value={quickStart.directionMode}
            onChange={saveDirectionMode}
            disabled={updateConfig.isPending}
          />

          <Text fontSize="xs" color="fg.muted">
            {quickStart.effectiveMax === 0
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
