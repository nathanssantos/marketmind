import { Stack } from '@chakra-ui/react';
import { EmptyState, Field, FormSection, Select } from '@renderer/components/ui';
import { useBackendAutoTrading, useCapitalLimits, useRotationStatus, useTriggerRotation } from '@renderer/hooks/useBackendAutoTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useTradingProfiles } from '@renderer/hooks/useTradingProfiles';
import type { ReactElement } from 'react';
import { emergencyStopQuestion } from '@renderer/utils/emergencyStopNotice';
import { useTranslation } from 'react-i18next';
import { AddWatcherDialog } from '../AddWatcherDialog';
import { DynamicSymbolRankings } from '../DynamicSymbolRankings';
import { useQuickStartSymbols } from '../useQuickStartSymbols';
import { DynamicSelectionSection } from './DynamicSelectionSection';
import { EmergencyStopSection } from './EmergencyStopSection';
import { useEmergencyStop } from './hooks/useEmergencyStop';
import { useWatcherConfig } from './hooks/useWatcherConfig';
import { useWatcherState } from './hooks/useWatcherState';
import { TradingConfigSections } from './TradingConfigSections';
import { WatchersList } from './WatchersList';

export const WatcherManager = (): ReactElement => {
  const { t } = useTranslation();
  const { activeWallet, isIB } = useActiveWallet();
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
  const { config, isSaving, handleDirectionModeChange, handleAutoRotationToggle, handleTradingModeChange } = editor;

  const {
    quickStartCount,
    setQuickStartCount,
    quickStartTimeframe,
    setQuickStartTimeframe,
    quickStartMarketType,
    setQuickStartMarketType,
    showAddDialog,
    setShowAddDialog,
    showRankingsDialog,
    setShowRankingsDialog,
    showEmergencyConfirm,
    setShowEmergencyConfirm,
  } = useWatcherState();

  const { rotationStatus, isLoadingRotationStatus } = useRotationStatus(walletId);
  const { triggerRotation, isTriggeringRotation } = useTriggerRotation(walletId);
  const { formatCapitalTooltip } = useCapitalLimits(walletId, quickStartMarketType);

  const followsBtcTrend = config?.useBtcCorrelationFilter ?? false;
  const quickStart = useQuickStartSymbols({
    walletId,
    marketType: quickStartMarketType,
    timeframe: quickStartTimeframe,
    count: quickStartCount,
    config,
    followsBtcTrend,
  });

  const handleQuickStart = async (): Promise<void> => {
    if (!walletId || quickStart.symbols.length === 0) return;
    await startWatchersBulk(quickStart.symbols, quickStartTimeframe, undefined, quickStartMarketType, quickStartCount);
  };

  const activeWatchers = watcherStatus?.activeWatchers ?? [];
  const persistedWatchers = watcherStatus?.persistedWatchers ?? 0;
  const directionMode = config?.directionMode ?? 'auto';
  const tradingMode = config?.tradingMode ?? 'auto';

  const handleEmergencyStop = useEmergencyStop({ walletId, emergencyStop, onFinished: () => setShowEmergencyConfirm(false) });

  if (!walletId) {
    return <EmptyState size="sm" title={t('tradingProfiles.noWallet')} />;
  }

  return (
    <Stack gap={5}>
      <EmergencyStopSection
        question={emergencyStopQuestion(t, activeWallet)}
        showConfirm={showEmergencyConfirm}
        onShowConfirm={() => setShowEmergencyConfirm(true)}
        onHideConfirm={() => setShowEmergencyConfirm(false)}
        onEmergencyStop={() => { void handleEmergencyStop(); }}
        isEmergencyStopping={isEmergencyStopping}
        hasActiveWatchers={activeWatchers.length > 0 || persistedWatchers > 0}
      />

      <FormSection
        title={t('trading.mode.title')}
        description={tradingMode === 'auto' ? t('trading.mode.autoDescription') : t('trading.mode.semiAssistedDescription')}
      >
        <Field label={t('trading.mode.label')}>
          <Select
            value={tradingMode}
            options={[
              { value: 'auto', label: t('trading.mode.auto') },
              { value: 'semi_assisted', label: t('trading.mode.semiAssisted') },
            ]}
            onChange={(v) => handleTradingModeChange(v as 'auto' | 'semi_assisted')}
            size="xs"
          />
        </Field>
      </FormSection>

      <WatchersList
        activeWatchers={activeWatchers}
        isRunning={watcherStatus?.active ?? false}
        persistedWatchers={persistedWatchers}
        isLoading={isLoadingWatcherStatus}
        onAddWatcher={() => setShowAddDialog(true)}
        onStopWatcher={(symbol, interval, marketType) => { void stopWatcher(symbol, interval, marketType); }}
        onStopAll={() => { void stopAllWatchers(); }}
        isStoppingWatcher={isStoppingWatcher}
        isStoppingAll={isStoppingAllWatchers}
        getProfileById={getProfileById}
        directionMode={directionMode}
        onDirectionModeChange={handleDirectionModeChange}
        isPendingConfig={isSaving}
      />

      <DynamicSelectionSection
        quickStart={{
          isIB,
          directionMode,
          marketType: quickStartMarketType,
          timeframe: quickStartTimeframe,
          count: quickStartCount,
          effectiveMax: quickStart.effectiveMax,
          filteredSymbolsCount: quickStart.symbols.length,
          isLoadingFiltered: quickStart.isLoading,
          isStarting: isStartingWatchersBulk,
          btcTrendStatus: quickStart.btcTrendStatus,
          skippedTrendCount: quickStart.skippedTrendCount,
          showBtcTrend: followsBtcTrend,
          capitalTooltip: formatCapitalTooltip(),
          onMarketTypeChange: setQuickStartMarketType,
          onTimeframeChange: setQuickStartTimeframe,
          onCountChange: setQuickStartCount,
          onQuickStart: () => { void handleQuickStart(); },
        }}
        isAutoRotationEnabled={config?.enableAutoRotation ?? true}
        onAutoRotationToggle={handleAutoRotationToggle}
        rotationStatus={rotationStatus}
        isLoadingRotationStatus={isLoadingRotationStatus}
        onTriggerRotation={() => { void triggerRotation(); }}
        isTriggeringRotation={isTriggeringRotation}
        onViewRankings={() => setShowRankingsDialog(true)}
        isPending={isSaving}
      />

      <TradingConfigSections editor={editor} walletId={walletId} walletType={activeWallet?.walletType} isIB={isIB} />

      <AddWatcherDialog
        isOpen={showAddDialog}
        onClose={() => setShowAddDialog(false)}
        walletId={walletId}
        profiles={profiles}
      />

      <DynamicSymbolRankings
        isOpen={showRankingsDialog}
        onClose={() => setShowRankingsDialog(false)}
      />
    </Stack>
  );
};
