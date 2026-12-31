import { FILTER_DEFAULTS, type TimeInterval, type WalletType } from '@marketmind/types';
import { WALLET_TRAILING_DEFAULTS } from '@renderer/constants/defaults';
import { useTradingPref } from '@renderer/store/preferencesStore';
import { getAutoTradeSizeLimit } from '@renderer/utils/autoTradeSizeLimit';
import type { ReactElement } from 'react';
import { SetupToggleSection } from '../SetupToggleSection';
import { WALLET_RISK_DEFAULTS } from './constants';
import { EntrySettingsSection } from './EntrySettingsSection';
import { FiltersSection } from './FiltersSection';
import type { WatcherConfigEditor } from './hooks/useWatcherConfig';
import { LeverageSettingsSection } from './LeverageSettingsSection';
import { OpportunityCostSection } from './OpportunityCostSection';
import { PositionSizeSection } from './PositionSizeSection';
import { PyramidingSection } from './PyramidingSection';
import { RiskManagementSection } from './RiskManagementSection';
import { StopModeSection } from './StopModeSection';
import { TpModeSection } from './TpModeSection';
import { TrailingStopSection } from './TrailingStopSection';

interface TradingConfigSectionsProps {
  editor: WatcherConfigEditor;
  walletId: string;
  walletType: WalletType | null | undefined;
  isIB: boolean;
}

export const TradingConfigSections = ({ editor, walletId, walletType, isIB }: TradingConfigSectionsProps): ReactElement => {
  const {
    config,
    isSaving,
    handleConfigUpdate,
    handleTpModeChange,
    handleFibonacciLevelLongChange,
    handleFibonacciLevelShortChange,
    handleFibonacciSwingRangeChange,
    handleInitialStopModeChange,
    handleFilterToggle,
    handleLeverageChange,
    handleMaxDrawdownEnabledChange,
    handleMaxDrawdownChange,
    handleMaxRiskPerStopEnabledChange,
    handleMaxRiskPerStopChange,
    handleConfluenceMinScoreChange,
  } = editor;

  const [dragSlEnabled, setDragSlEnabled] = useTradingPref<boolean>('dragSlEnabled', true);
  const [dragTpEnabled, setDragTpEnabled] = useTradingPref<boolean>('dragTpEnabled', true);
  const [slTightenOnly, setSlTightenOnly] = useTradingPref<boolean>('slTightenOnly', false);

  return (
    <>
      <SetupToggleSection />

      {!isIB && (
        <LeverageSettingsSection
          leverage={config?.leverage ?? 1}
          onLeverageChange={handleLeverageChange}
          isPending={isSaving}
        />
      )}

      <PositionSizeSection
        positionSizePercent={Number(config?.positionSizePercent ?? FILTER_DEFAULTS.positionSizePercent)}
        onPositionSizeChange={(value) => handleConfigUpdate({ positionSizePercent: value.toString() })}
        maxPositionSizePercent={getAutoTradeSizeLimit(config?.maxPositionSize)}
        manualPositionSizePercent={Number(config?.manualPositionSizePercent ?? WALLET_RISK_DEFAULTS.manualPositionSizePercent)}
        onManualPositionSizeChange={(value) => handleConfigUpdate({ manualPositionSizePercent: value.toString() })}
        maxGlobalExposurePercent={Number(config?.maxGlobalExposurePercent ?? WALLET_RISK_DEFAULTS.maxGlobalExposurePercent)}
        onMaxGlobalExposureChange={(value) => handleConfigUpdate({ maxGlobalExposurePercent: value.toString() })}
      />

      <RiskManagementSection
        maxDrawdownEnabled={config?.maxDrawdownEnabled ?? false}
        onMaxDrawdownEnabledChange={handleMaxDrawdownEnabledChange}
        maxDrawdownPercent={Number(config?.maxDrawdownPercent ?? WALLET_RISK_DEFAULTS.maxDrawdownPercent)}
        onMaxDrawdownChange={handleMaxDrawdownChange}
        maxRiskPerStopEnabled={config?.maxRiskPerStopEnabled ?? false}
        onMaxRiskPerStopEnabledChange={handleMaxRiskPerStopEnabledChange}
        maxRiskPerStopPercent={Number(config?.maxRiskPerStopPercent ?? WALLET_RISK_DEFAULTS.maxRiskPerStopPercent)}
        onMaxRiskPerStopChange={handleMaxRiskPerStopChange}
        autoCancelOrphans={config?.autoCancelOrphans ?? false}
        onAutoCancelOrphansChange={(enabled) => handleConfigUpdate({ autoCancelOrphans: enabled })}
      />

      <TrailingStopSection
        trailingStopEnabled={config?.trailingStopEnabled ?? true}
        onTrailingStopEnabledChange={(enabled) => handleConfigUpdate({ trailingStopEnabled: enabled })}
        trailingActivationPercentLong={Number(config?.trailingActivationPercentLong ?? WALLET_TRAILING_DEFAULTS.activationLong)}
        onTrailingActivationPercentLongChange={(value) => handleConfigUpdate({ trailingActivationPercentLong: value.toString() })}
        trailingActivationPercentShort={Number(config?.trailingActivationPercentShort ?? WALLET_TRAILING_DEFAULTS.activationShort)}
        onTrailingActivationPercentShortChange={(value) => handleConfigUpdate({ trailingActivationPercentShort: value.toString() })}
        trailingDistancePercentLong={Number(config?.trailingDistancePercentLong ?? WALLET_TRAILING_DEFAULTS.distanceLong)}
        onTrailingDistancePercentLongChange={(value) => handleConfigUpdate({ trailingDistancePercentLong: value.toString() })}
        trailingDistancePercentShort={Number(config?.trailingDistancePercentShort ?? WALLET_TRAILING_DEFAULTS.distanceShort)}
        onTrailingDistancePercentShortChange={(value) => handleConfigUpdate({ trailingDistancePercentShort: value.toString() })}
        useAdaptiveTrailing={config?.useAdaptiveTrailing ?? true}
        onUseAdaptiveTrailingChange={(enabled) => handleConfigUpdate({ useAdaptiveTrailing: enabled })}
        trailingDistanceMode={config?.trailingDistanceMode ?? 'fixed'}
        onTrailingDistanceModeChange={(mode) => handleConfigUpdate({ trailingDistanceMode: mode })}
        trailingStopOffsetPercent={Number(config?.trailingStopOffsetPercent ?? WALLET_TRAILING_DEFAULTS.stopOffset)}
        onTrailingStopOffsetPercentChange={(value) => handleConfigUpdate({ trailingStopOffsetPercent: value.toString() })}
        isPending={isSaving}
        indicatorInterval={(config?.trailingStopIndicatorInterval ?? null) as TimeInterval | null}
        onIndicatorIntervalChange={(interval) => handleConfigUpdate({ trailingStopIndicatorInterval: interval })}
        onFollowTradeInterval={() => handleConfigUpdate({ trailingStopIndicatorInterval: null })}
        activationModeLong={config?.trailingActivationModeLong ?? 'auto'}
        onActivationModeLongChange={(mode) => handleConfigUpdate({ trailingActivationModeLong: mode })}
        activationModeShort={config?.trailingActivationModeShort ?? 'auto'}
        onActivationModeShortChange={(mode) => handleConfigUpdate({ trailingActivationModeShort: mode })}
      />

      <TpModeSection
        tpCalculationMode={config?.tpCalculationMode ?? 'default'}
        fibonacciTargetLevelLong={config?.fibonacciTargetLevelLong ?? config?.fibonacciTargetLevel ?? WALLET_RISK_DEFAULTS.fibonacciTargetLevelLong}
        fibonacciTargetLevelShort={config?.fibonacciTargetLevelShort ?? config?.fibonacciTargetLevel ?? WALLET_RISK_DEFAULTS.fibonacciTargetLevelShort}
        fibonacciSwingRange={config?.fibonacciSwingRange ?? 'nearest'}
        onTpModeChange={handleTpModeChange}
        onFibonacciLevelLongChange={handleFibonacciLevelLongChange}
        onFibonacciLevelShortChange={handleFibonacciLevelShortChange}
        onFibonacciSwingRangeChange={handleFibonacciSwingRangeChange}
        isPending={isSaving}
      />

      <StopModeSection
        initialStopMode={config?.initialStopMode ?? 'fibo_target'}
        onInitialStopModeChange={handleInitialStopModeChange}
        isPending={isSaving}
      />

      <EntrySettingsSection
        maxFibonacciEntryProgressPercentLong={Number(config?.maxFibonacciEntryProgressPercentLong ?? FILTER_DEFAULTS.maxFibonacciEntryProgressPercentLong)}
        onEntryProgressLongChange={(value) => handleConfigUpdate({ maxFibonacciEntryProgressPercentLong: value })}
        maxFibonacciEntryProgressPercentShort={Number(config?.maxFibonacciEntryProgressPercentShort ?? FILTER_DEFAULTS.maxFibonacciEntryProgressPercentShort)}
        onEntryProgressShortChange={(value) => handleConfigUpdate({ maxFibonacciEntryProgressPercentShort: value })}
        minRiskRewardRatioLong={Number(config?.minRiskRewardRatioLong ?? FILTER_DEFAULTS.minRiskRewardRatioLong)}
        onMinRiskRewardLongChange={(value) => handleConfigUpdate({ minRiskRewardRatioLong: value.toString() })}
        minRiskRewardRatioShort={Number(config?.minRiskRewardRatioShort ?? FILTER_DEFAULTS.minRiskRewardRatioShort)}
        onMinRiskRewardShortChange={(value) => handleConfigUpdate({ minRiskRewardRatioShort: value.toString() })}
        dragSlEnabled={dragSlEnabled}
        onDragSlEnabledChange={setDragSlEnabled}
        dragTpEnabled={dragTpEnabled}
        onDragTpEnabledChange={setDragTpEnabled}
        slTightenOnly={slTightenOnly}
        onSlTightenOnlyChange={setSlTightenOnly}
      />

      <FiltersSection
        config={config}
        onFilterToggle={handleFilterToggle}
        isPending={isSaving}
        isIB={isIB}
        confluenceMinScore={config?.confluenceMinScore ?? FILTER_DEFAULTS.confluenceMinScore}
        onConfluenceMinScoreChange={handleConfluenceMinScoreChange}
      />

      <OpportunityCostSection
        config={config}
        walletId={walletId}
        walletType={walletType}
        onConfigUpdate={handleConfigUpdate}
        onFilterToggle={handleFilterToggle}
        isPending={isSaving}
      />

      <PyramidingSection
        config={config}
        walletId={walletId}
        onConfigUpdate={handleConfigUpdate}
        onFilterToggle={handleFilterToggle}
        isPending={isSaving}
        isIB={isIB}
      />
    </>
  );
};
