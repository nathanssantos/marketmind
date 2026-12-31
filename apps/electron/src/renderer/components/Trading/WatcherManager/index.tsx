import { Stack } from '@chakra-ui/react';
import { EmptyState } from '@renderer/components/ui';
import { useBackendAutoTrading, useRotationStatus, useTriggerRotation } from '@renderer/hooks/useBackendAutoTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useDisclosure } from '@renderer/hooks/useDisclosure';
import { useTradingProfiles } from '@renderer/hooks/useTradingProfiles';
import type { ReactElement } from 'react';
import { emergencyStopQuestion } from '@renderer/utils/emergencyStopNotice';
import { useTranslation } from 'react-i18next';
import { AddWatcherDialog } from '../AddWatcherDialog';
import { DynamicSymbolRankings } from '../DynamicSymbolRankings';
import { useQuickStart } from '../useQuickStart';
import { useWatcherReports } from '../useWatcherReports';
import { DynamicSelectionSection } from './DynamicSelectionSection';
import { EmergencyStopSection } from './EmergencyStopSection';
import { useEmergencyStop } from './hooks/useEmergencyStop';
import { useWatcherConfig } from './hooks/useWatcherConfig';
import { TradingConfigSections } from './TradingConfigSections';
import { TradingModeSection } from './TradingModeSection';
import { WatchersList } from './WatchersList';

export const WatcherManager = (): ReactElement => {
  const { t } = useTranslation();
  const { activeWallet } = useActiveWallet();
  const walletId = activeWallet?.id ?? '';

  const {
    watcherStatus,
    isLoadingWatcherStatus,
    stopWatcher,
    stopAllWatchers,
    startWatchersBulk,
    isStoppingWatcher,
    isStoppingAllWatchers,
    isStartingWatchersBulk,
    emergencyStop,
    isEmergencyStopping,
  } = useBackendAutoTrading(walletId);

  const { profiles, getProfileById } = useTradingProfiles();

  const editor = useWatcherConfig(walletId);
  const { config, isSaving, handleConfigUpdate } = editor;

  const emergencyQuestion = useDisclosure();
  const addDialog = useDisclosure();
  const rankingsDialog = useDisclosure();

  const { rotationStatus, isLoadingRotationStatus } = useRotationStatus(walletId);
  const { triggerRotation, isTriggeringRotation } = useTriggerRotation(walletId);
  const { reportStop, reportRotation } = useWatcherReports();
  const quickStart = useQuickStart({ walletId, config, startWatchersBulk });

  const activeWatchers = watcherStatus?.activeWatchers ?? [];
  const persistedWatchers = watcherStatus?.persistedWatchers ?? 0;
  const directionMode = config?.directionMode ?? 'auto';

  const handleEmergencyStop = useEmergencyStop({ walletId, emergencyStop, onFinished: emergencyQuestion.close });

  if (!walletId) {
    return <EmptyState size="sm" title={t('tradingProfiles.noWallet')} />;
  }

  return (
    <Stack gap={5}>
      <EmergencyStopSection
        question={emergencyStopQuestion(t, activeWallet)}
        showConfirm={emergencyQuestion.isOpen}
        onShowConfirm={emergencyQuestion.open}
        onHideConfirm={emergencyQuestion.close}
        onEmergencyStop={() => { void handleEmergencyStop(); }}
        isEmergencyStopping={isEmergencyStopping}
        hasActiveWatchers={activeWatchers.length > 0 || persistedWatchers > 0}
      />

      <TradingModeSection mode={config?.tradingMode ?? 'auto'} onModeChange={(tradingMode) => handleConfigUpdate({ tradingMode })} />

      <WatchersList
        activeWatchers={activeWatchers}
        isRunning={watcherStatus?.active ?? false}
        persistedWatchers={persistedWatchers}
        isLoading={isLoadingWatcherStatus}
        onAddWatcher={addDialog.open}
        onStopWatcher={(symbol, interval, marketType) => { void reportStop(() => stopWatcher(symbol, interval, marketType)); }}
        onStopAll={() => { void reportStop(stopAllWatchers); }}
        isStoppingWatcher={isStoppingWatcher}
        isStoppingAll={isStoppingAllWatchers}
        getProfileById={getProfileById}
        directionMode={directionMode}
        onDirectionModeChange={(mode) => handleConfigUpdate({ directionMode: mode })}
        isPendingConfig={isSaving}
      />

      <DynamicSelectionSection
        quickStart={quickStart}
        isStarting={isStartingWatchersBulk}
        isAutoRotationEnabled={config?.enableAutoRotation ?? true}
        onAutoRotationToggle={(enabled) => handleConfigUpdate({ enableAutoRotation: enabled })}
        rotationStatus={rotationStatus}
        isLoadingRotationStatus={isLoadingRotationStatus}
        onTriggerRotation={() => { void reportRotation(triggerRotation); }}
        isTriggeringRotation={isTriggeringRotation}
        onViewRankings={rankingsDialog.open}
        isPending={isSaving}
      />

      <TradingConfigSections editor={editor} walletId={walletId} walletType={activeWallet?.walletType} />

      <AddWatcherDialog
        isOpen={addDialog.isOpen}
        onClose={addDialog.close}
        walletId={walletId}
        profiles={profiles}
      />

      <DynamicSymbolRankings isOpen={rankingsDialog.isOpen} onClose={rankingsDialog.close} />
    </Stack>
  );
};
