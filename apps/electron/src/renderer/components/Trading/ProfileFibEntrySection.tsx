import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { FIB_ENTRY_KEYS, FIB_LEVEL_OPTIONS, RR_KEYS, STOP_MODE_OPTIONS, SWING_RANGE_OPTIONS, TP_MODE_OPTIONS } from './profileEditorConstants';
import { NumberOverrideInput, OverrideRow, OverrideSelect, OverrideSlider } from './ProfileOverrideFields';
import type { ProfileOverrideActions } from './profileOverrides';
import { ProfileSection } from './ProfileSection';

interface ProfileFibEntrySectionProps {
  actions: ProfileOverrideActions;
}

interface MinRiskRewardRowProps extends ProfileFibEntrySectionProps {
  name: string;
  label: string;
  fallback: number;
}

const MinRiskRewardRow = ({ actions, name, label, fallback }: MinRiskRewardRowProps): ReactElement => (
  <OverrideRow label={label} isActive={actions.isActive(name)} onToggle={actions.toggleOverride(name, fallback)}>
    <NumberOverrideInput actions={actions} name={name} fallback={fallback} min={0} max={10} step={0.1} />
  </OverrideRow>
);

export const ProfileFibEntrySection = ({ actions }: ProfileFibEntrySectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <>
      <ProfileSection
        title={t('tradingProfiles.sections.fibEntry')}
        description={t('tradingProfiles.sections.fibEntryDescription')}
        activeOverrides={actions.countActive(FIB_ENTRY_KEYS)}
      >
        <OverrideSelect
          actions={actions}
          name="fibonacciTargetLevelLong"
          label={t('tradingProfiles.overrides.fibTargetLevelLong')}
          fallback="auto"
          options={FIB_LEVEL_OPTIONS}
        />
        <OverrideSelect
          actions={actions}
          name="fibonacciTargetLevelShort"
          label={t('tradingProfiles.overrides.fibTargetLevelShort')}
          fallback="auto"
          options={FIB_LEVEL_OPTIONS}
        />
        <OverrideSelect
          actions={actions}
          name="fibonacciSwingRange"
          label={t('tradingProfiles.overrides.fibSwingRange')}
          fallback="nearest"
          options={SWING_RANGE_OPTIONS}
        />
        <OverrideSlider
          actions={actions}
          name="maxFibonacciEntryProgressPercentLong"
          label={t('tradingProfiles.overrides.entryProgressLong')}
          fallback={100}
          min={0}
          max={200}
        />
        <OverrideSlider
          actions={actions}
          name="maxFibonacciEntryProgressPercentShort"
          label={t('tradingProfiles.overrides.entryProgressShort')}
          fallback={100}
          min={0}
          max={200}
        />
        <OverrideSelect
          actions={actions}
          name="initialStopMode"
          label={t('tradingProfiles.overrides.initialStopMode')}
          fallback="fibo_target"
          options={STOP_MODE_OPTIONS}
        />
        <OverrideSelect
          actions={actions}
          name="tpCalculationMode"
          label={t('tradingProfiles.overrides.tpCalculationMode')}
          fallback="default"
          options={TP_MODE_OPTIONS}
        />
      </ProfileSection>

      <ProfileSection
        title={t('tradingProfiles.sections.minRR')}
        description={t('tradingProfiles.sections.minRRDescription')}
        activeOverrides={actions.countActive(RR_KEYS)}
      >
        <MinRiskRewardRow
          actions={actions}
          name="minRiskRewardRatioLong"
          label={t('settings.algorithmicAutoTrading.entrySettings.minRR.longTitle')}
          fallback={1}
        />
        <MinRiskRewardRow
          actions={actions}
          name="minRiskRewardRatioShort"
          label={t('settings.algorithmicAutoTrading.entrySettings.minRR.shortTitle')}
          fallback={0.75}
        />
      </ProfileSection>
    </>
  );
};
