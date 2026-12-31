import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ACTIVATION_MODE_OPTIONS, TRAILING_DISTANCE_MODE_OPTIONS, TRAILING_KEYS, TRAILING_MODE_OPTIONS } from './profileEditorConstants';
import { OverrideSelect, OverrideSlider, OverrideSwitch } from './ProfileOverrideFields';
import type { ProfileOverrideActions } from './profileOverrides';
import { ProfileSection } from './ProfileSection';

interface ProfileTrailingStopSectionProps {
  actions: ProfileOverrideActions;
}

export const ProfileTrailingStopSection = ({ actions }: ProfileTrailingStopSectionProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <ProfileSection
      title={t('tradingProfiles.sections.trailingStop')}
      description={t('tradingProfiles.sections.trailingStopDescription')}
      activeOverrides={actions.countActive(TRAILING_KEYS)}
    >
      <OverrideSwitch actions={actions} name="trailingStopEnabled" label={t('watcherManager.trailingStop.enabled')} />
      <OverrideSelect
        actions={actions}
        name="trailingStopMode"
        label={t('tradingProfiles.overrides.trailingStopMode')}
        fallback="local"
        options={TRAILING_MODE_OPTIONS}
      />
      <OverrideSlider
        actions={actions}
        name="trailingActivationPercentLong"
        label={t('watcherManager.trailingStop.activationLong')}
        fallback={50}
        min={5}
        max={100}
      />
      <OverrideSlider
        actions={actions}
        name="trailingActivationPercentShort"
        label={t('watcherManager.trailingStop.activationShort')}
        fallback={50}
        min={5}
        max={100}
      />
      <OverrideSlider
        actions={actions}
        name="trailingDistancePercentLong"
        label={t('watcherManager.trailingStop.trailingDistanceLong')}
        fallback={70}
        min={10}
        max={95}
      />
      <OverrideSlider
        actions={actions}
        name="trailingDistancePercentShort"
        label={t('watcherManager.trailingStop.trailingDistanceShort')}
        fallback={70}
        min={10}
        max={95}
      />
      <OverrideSelect
        actions={actions}
        name="trailingDistanceMode"
        label={t('watcherManager.trailingStop.stopOffsetMode')}
        fallback="auto"
        options={TRAILING_DISTANCE_MODE_OPTIONS}
      />
      <OverrideSlider
        actions={actions}
        name="trailingStopOffsetPercent"
        label={t('watcherManager.trailingStop.stopOffsetPercent')}
        fallback={0.3}
        min={0.05}
        max={2}
        decimals={2}
      />
      <OverrideSelect
        actions={actions}
        name="trailingActivationModeLong"
        label={t('watcherManager.trailingStop.activationModeLong')}
        fallback="auto"
        options={ACTIVATION_MODE_OPTIONS}
      />
      <OverrideSelect
        actions={actions}
        name="trailingActivationModeShort"
        label={t('watcherManager.trailingStop.activationModeShort')}
        fallback="auto"
        options={ACTIVATION_MODE_OPTIONS}
      />
      <OverrideSwitch actions={actions} name="useAdaptiveTrailing" label={t('watcherManager.trailingStop.adaptiveMode')} />
    </ProfileSection>
  );
};
