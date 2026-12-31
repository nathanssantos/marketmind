import { Button, Callout, DirectionModeSelector, EmptyState, LoadingSpinner } from '@renderer/components/ui';
import { Flex, Stack } from '@chakra-ui/react';
import { MM } from '@marketmind/tokens';
import { StartWatchersDialog } from '@renderer/components/Trading/StartWatchersDialog';
import { useWatcherReports } from '@renderer/components/Trading/useWatcherReports';
import { useGlobalActionsOptional } from '@renderer/context/GlobalActionsContext';
import { useDisclosure } from '@renderer/hooks';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendAuth } from '@renderer/hooks/useBackendAuth';
import { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import { useSaveAutoTradingConfig } from '@renderer/hooks/useSaveAutoTradingConfig';
import { getAutoTradeSizeLimit } from '@renderer/utils/autoTradeSizeLimit';
import { memo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuOctagonX, LuPlay } from 'react-icons/lu';
import { AutoTradeSizeSlider } from './AutoTradeSizeSlider';
import { SuggestionsSection } from './SuggestionsSection';
import { WatchersHeader } from './WatchersHeader';
import { WatchersTable } from './WatchersTable';

interface WalletWatchersProps {
  walletId: string;
  backend: ReturnType<typeof useBackendAutoTrading>;
  onStartWatchers: () => void;
}

const WalletWatchers = ({ walletId, backend, onStartWatchers }: WalletWatchersProps): ReactElement => {
  const { t } = useTranslation();
  const globalActions = useGlobalActionsOptional();
  const { reportStop } = useWatcherReports();
  const { watcherStatus, isLoadingWatcherStatus, stopAllWatchers, isStoppingAllWatchers, config } = backend;
  const { mutate: saveConfig, isPending: isSavingConfig } = useSaveAutoTradingConfig();
  const activeWatchers = watcherStatus?.activeWatchers ?? [];

  return (
    <>
      <DirectionModeSelector
        value={config?.directionMode ?? 'auto'}
        onChange={(directionMode) => saveConfig({ walletId, directionMode })}
        disabled={isSavingConfig}
        size="2xs"
      />

      <AutoTradeSizeSlider
        storedPercent={config?.positionSizePercent}
        limitPercent={getAutoTradeSizeLimit(config?.maxPositionSize)}
        onSave={(percent) => saveConfig({ walletId, positionSizePercent: percent.toString() })}
      />

      {isLoadingWatcherStatus && <LoadingSpinner />}

      {!isLoadingWatcherStatus && activeWatchers.length === 0 && (
        <EmptyState
          size="sm"
          dashed
          title={t('marketSidebar.watchers.empty')}
          action={{
            label: t('marketSidebar.watchers.startWatchers'),
            onClick: onStartWatchers,
            icon: <LuPlay />,
          }}
        />
      )}

      {!isLoadingWatcherStatus && activeWatchers.length > 0 && (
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
              onClick={() => void reportStop(stopAllWatchers)}
              loading={isStoppingAllWatchers}
              flex={1}
            >
              <LuOctagonX />
              {t('marketSidebar.watchers.stopAll')}
            </Button>
          </Flex>
        </>
      )}
    </>
  );
};

const WatchersTabComponent = () => {
  const { t } = useTranslation();
  const startWatchers = useDisclosure();
  const { currentUser } = useBackendAuth();
  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id;
  const backend = useBackendAutoTrading(walletId ?? '');

  return (
    <Stack gap={MM.spacing.section.gap}>
      <WatchersHeader runningCount={backend.watcherStatus?.watchers ?? 0} onStartWatchers={startWatchers.open} />

      {walletId ? (
        <>
          <WalletWatchers walletId={walletId} backend={backend} onStartWatchers={startWatchers.open} />
          <SuggestionsSection walletId={walletId} userId={currentUser?.id.toString()} />
        </>
      ) : (
        <Callout tone="warning" compact>
          {t('trading.portfolio.noWallet')}
        </Callout>
      )}

      <StartWatchersDialog isOpen={startWatchers.isOpen} onClose={startWatchers.close} />
    </Stack>
  );
};

export const WatchersTab = memo(WatchersTabComponent);
