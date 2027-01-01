import { FILTER_DEFAULTS, type WalletType } from '@marketmind/types';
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
import { storedTrailingValue, walletTrailingSettings } from './trailingStopSettings';

interface TradingConfigSectionsProps {
  editor: WatcherConfigEditor;
  walletId: string;
  walletType: WalletType | null | undefined;
}

export const TradingConfigSections = ({ editor, walletId, walletType }: TradingConfigSectionsProps): ReactElement => {
  const { config, isSaving, handleConfigUpdate, handleFilterToggle, handleLeverageChange, handleConfluenceMinScoreChange } = editor;

  const [dragSlEnabled, setDragSlEnabled] = useTradingPref<boolean>('dragSlEnabled', true);
  const [dragTpEnabled, setDragTpEnabled] = useTradingPref<boolean>('dragTpEnabled', true);
  const [slTightenOnly, setSlTightenOnly] = useTradingPref<boolean>('slTightenOnly', false);

  return (
    <>
      <SetupToggleSection />

      <LeverageSettingsSection
        leverage={config?.leverage ?? 1}
        onLeverageChange={handleLeverageChange}
        isPending={isSaving}
      />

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
        onMaxDrawdownEnabledChange={(enabled) => handleConfigUpdate({ maxDrawdownEnabled: enabled })}
        maxDrawdownPercent={Number(config?.maxDrawdownPercent ?? WALLET_RISK_DEFAULTS.maxDrawdownPercent)}
        onMaxDrawdownChange={(value) => handleConfigUpdate({ maxDrawdownPercent: value.toString() })}
        maxRiskPerStopEnabled={config?.maxRiskPerStopEnabled ?? false}
        onMaxRiskPerStopEnabledChange={(enabled) => handleConfigUpdate({ maxRiskPerStopEnabled: enabled })}
        maxRiskPerStopPercent={Number(config?.maxRiskPerStopPercent ?? WALLET_RISK_DEFAULTS.maxRiskPerStopPercent)}
        onMaxRiskPerStopChange={(value) => handleConfigUpdate({ maxRiskPerStopPercent: value.toString() })}
        autoCancelOrphans={config?.autoCancelOrphans ?? false}
        onAutoCancelOrphansChange={(enabled) => handleConfigUpdate({ autoCancelOrphans: enabled })}
      />

      <TrailingStopSection
        settings={walletTrailingSettings(config)}
        onChange={(field, value) => handleConfigUpdate({
          [field === 'indicatorInterval' ? 'trailingStopIndicatorInterval' : field]: storedTrailingValue(value),
        })}
        isPending={isSaving}
        canFollowTradeInterval
      />

      <TpModeSection
        tpCalculationMode={config?.tpCalculationMode ?? 'default'}
        fibonacciTargetLevelLong={config?.fibonacciTargetLevelLong ?? config?.fibonacciTargetLevel ?? WALLET_RISK_DEFAULTS.fibonacciTargetLevelLong}
        fibonacciTargetLevelShort={config?.fibonacciTargetLevelShort ?? config?.fibonacciTargetLevel ?? WALLET_RISK_DEFAULTS.fibonacciTargetLevelShort}
        fibonacciSwingRange={config?.fibonacciSwingRange ?? 'nearest'}
        onTpModeChange={({ value }) => handleConfigUpdate({ tpCalculationMode: value })}
        onFibonacciLevelLongChange={({ value }) => handleConfigUpdate({ fibonacciTargetLevelLong: value })}
        onFibonacciLevelShortChange={({ value }) => handleConfigUpdate({ fibonacciTargetLevelShort: value })}
        onFibonacciSwingRangeChange={({ value }) => handleConfigUpdate({ fibonacciSwingRange: value })}
      />

      <StopModeSection
        initialStopMode={config?.initialStopMode ?? 'fibo_target'}
        onInitialStopModeChange={({ value }) => handleConfigUpdate({ initialStopMode: value })}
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
      />
    </>
  );
};
